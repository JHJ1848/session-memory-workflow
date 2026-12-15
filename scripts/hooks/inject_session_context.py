#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
[Hook Script] Inject Session Context (PreInvocation)

Google Antigravity PreInvocation Hook (默认静默优化)
1. 从 stdin (或环境变量) 获取当前会话 ID (conversationId) 并执行跨厂商身份隔离校验
2. AGY 协议下普通主会话/空闲专题/未注册会话默认静默 ({ injectSteps: [] })，保护 KV Cache
3. 仅在确有活动派单 (todo.json / dispatch/*.json / TASK_LOOP_ALLOWLIST) 时注入一次短差量，
   不含身份 ID 与通用教程，保留收尾脱敏差异与禁自动写记忆提示
4. ZCode / Claude / Codex 宿主分支保持原有协议与行为不变

Input: stdin JSON ({ conversationId, workspacePaths, modelName, invocationNum, ... })
Output: stdout JSON ({ injectSteps: [] | [{ ephemeralMessage: "..." }] })
"""

import hashlib
import os
import sys
import json
import re
import tempfile
import time

try:
    from . import host_vendor
except ImportError:
    import host_vendor, inject_session_context

UUID_SESSION_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
TERMINAL_TASK_STATUSES = {"done", "completed", "cancelled", "canceled", "closed", "archived"}
ACTIVE_DISPATCH_STATUSES = {"in_progress", "dispatched", "working", "revising", "rejected", "awaiting_approval"}
READ_ONLY_TASK_TYPES = {"explore", "read_only", "readonly", "read-only"}
AGY_DISPATCH_ONCE_TTL_SEC = 24 * 60 * 60

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stdin.reconfigure(encoding="utf-8")
    except Exception:
        pass


VENDOR_ALIASES = {
    "agy": "antigravity",
    "antigravity": "antigravity",
    "zcode": "zcode",
    "z-code": "zcode",
    "codex": "codex",
    "claude": "claude",
    "claude-code": "claude",
    "claudecode": "claude",
}


def normalize_vendor(name):
    if not name:
        return None
    key = str(name).strip().lower()
    if key in VENDOR_ALIASES:
        return VENDOR_ALIASES[key]
    return key if re.fullmatch(r"[a-z][a-z0-9_-]{0,31}", key) else None


def normalize_path(p):
    if not p:
        return ""
    return p.replace("\\", "/")


def resolve_workspace_root(workspace_paths):
    if workspace_paths and isinstance(workspace_paths, list) and len(workspace_paths) > 0:
        return workspace_paths[0]
    return os.getcwd()


def find_sessions_registry(ws_root, target_vendor=None):
    candidates = []
    vendor = normalize_vendor(target_vendor)
    if ws_root:
        for dir_name in ("session-memory-workflow", "task-loop"):
            if vendor:
                candidates.append(os.path.join(ws_root, ".agents", dir_name, f"sessions.{vendor}.json"))
            candidates.append(os.path.join(ws_root, ".agents", dir_name, "sessions.json"))
        candidates.append(os.path.join(ws_root, ".agents", "sessions.json"))
    elif os.getcwd():
        for dir_name in ("session-memory-workflow", "task-loop"):
            if vendor:
                candidates.append(os.path.join(os.getcwd(), ".agents", dir_name, f"sessions.{vendor}.json"))
            candidates.append(os.path.join(os.getcwd(), ".agents", dir_name, "sessions.json"))
        candidates.append(os.path.join(os.getcwd(), ".agents", "sessions.json"))
    for c in candidates:
        if os.path.exists(c):
            try:
                with open(c, "r", encoding="utf-8") as f:
                    return json.load(f)
            except Exception:
                pass
    return None


def find_prompt_templates(ws_root):
    roots = [ws_root]
    if os.getcwd() and os.getcwd() != ws_root:
        roots.append(os.getcwd())
    for root in roots:
        tpl_path = os.path.join(root, "templates", "prompt_templates.json")
        if os.path.exists(tpl_path):
            try:
                with open(tpl_path, "r", encoding="utf-8") as f:
                    return json.load(f)
            except Exception:
                pass
    return None


def find_active_todo(ws_root, conversation_id):
    todo_candidates = [
        os.path.join(ws_root, ".agents", "session-memory-workflow", "todo.json"),
        os.path.join(ws_root, ".agents", "task-loop", "todo.json"),
    ]
    todo_path = next((p for p in todo_candidates if os.path.exists(p)), None)
    if todo_path:
        try:
            with open(todo_path, "r", encoding="utf-8") as f:
                data = json.load(f)
                items = data.get("items", [])
                for item in items:
                    if not isinstance(item, dict):
                        continue
                    st = item.get("status") if "status" in item else item.get("state")
                    if item.get("assignee_thread_id") == conversation_id and st in ("in_progress", "dispatched"):
                        return item
        except Exception:
            pass
    return None


def parse_env_allowlist(env=None):
    if env is None or (not isinstance(env, dict) and not hasattr(env, "get")):
        return None
    raw = env.get("TASK_LOOP_ALLOWLIST")
    if not isinstance(raw, str) or not raw.strip():
        return None
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            cleaned = [item.strip() for item in parsed if isinstance(item, str) and item.strip()]
            return cleaned if cleaned else None
    except Exception:
        pass
    parts = [part.strip() for part in raw.split(",") if part.strip()]
    return parts if parts else None


def _sanitize_allowlist(items):
    if not isinstance(items, list):
        return []
    seen = set()
    result = []
    for item in items:
        if not isinstance(item, str):
            continue
        trimmed = item.strip()
        if not trimmed or trimmed in seen:
            continue
        seen.add(trimmed)
        result.append(trimmed)
    return result


def find_active_dispatch(ws_root, conversation_id, env=None):
    """只读检索当前会话的活动派单 (todo.json -> dispatch/*.json -> TASK_LOOP_ALLOWLIST)。"""
    if not conversation_id:
        return None

    closed_task_ids = set()
    matched_todo = None

    if ws_root:
        todo_candidates = [
            os.path.join(ws_root, ".agents", "session-memory-workflow", "todo.json"),
            os.path.join(ws_root, ".agents", "task-loop", "todo.json"),
        ]
        todo_path = next((p for p in todo_candidates if os.path.exists(p)), None)
        if todo_path:
            try:
                with open(todo_path, "r", encoding="utf-8") as f:
                    todo_data = json.load(f)
                items = todo_data.get("items") if isinstance(todo_data, dict) else None
                if isinstance(items, list):
                    for item in items:
                        if not isinstance(item, dict):
                            continue
                        raw_st = item.get("status") if "status" in item else item.get("state")
                        st = str(raw_st or "").strip().lower()
                        if item.get("id") and st in TERMINAL_TASK_STATUSES:
                            closed_task_ids.add(str(item["id"]))
                    for item in items:
                        if not isinstance(item, dict):
                            continue
                        if item.get("assignee_thread_id") != conversation_id:
                            continue
                        raw_st = item.get("status") if "status" in item else item.get("state")
                        st = str(raw_st or "").strip().lower()
                        if st in ACTIVE_DISPATCH_STATUSES:
                            matched_todo = item
                            break
            except Exception:
                pass

    matched_packets = []
    if ws_root:
        dispatch_candidates = [
            os.path.join(ws_root, ".agents", "session-memory-workflow", "dispatch"),
            os.path.join(ws_root, ".agents", "task-loop", "dispatch"),
        ]
        dispatch_dir = next((p for p in dispatch_candidates if os.path.isdir(p)), None)
        if dispatch_dir:
            try:
                files = sorted(f for f in os.listdir(dispatch_dir) if f.endswith(".json"))
                packets = []
                for fname in files:
                    try:
                        with open(os.path.join(dispatch_dir, fname), "r", encoding="utf-8") as f:
                            pkt = json.load(f)
                        if isinstance(pkt, dict):
                            packets.append((fname, pkt))
                    except Exception:
                        pass
                packets.sort(
                    key=lambda pair: (str(pair[1].get("created_at") or ""), pair[0]),
                    reverse=True,
                )
                for _, pkt in packets:
                    if pkt.get("target_thread_id") != conversation_id:
                        continue
                    raw_pkt_st = pkt.get("status") if "status" in pkt else pkt.get("state")
                    pkt_status = str(raw_pkt_st or "").strip().lower()
                    if pkt_status in TERMINAL_TASK_STATUSES:
                        continue
                    pkt_task_id = pkt.get("task_id")
                    if pkt_task_id and str(pkt_task_id) in closed_task_ids:
                        continue
                    matched_packets.append(pkt)
            except Exception:
                pass

    if matched_todo is not None:
        todo_id = str(matched_todo["id"]) if matched_todo.get("id") else None
        companion_pkt = None
        if todo_id:
            companion_pkt = next((p for p in matched_packets if p.get("task_id") and str(p["task_id"]) == todo_id), None)
        if not todo_id and matched_packets:
            companion_pkt = matched_packets[0]
        goal = matched_todo.get("agent_goal") if isinstance(matched_todo.get("agent_goal"), dict) else {}
        todo_allow = _sanitize_allowlist(
            matched_todo.get("allowlist")
            if isinstance(matched_todo.get("allowlist"), list) and len(matched_todo["allowlist"]) > 0
            else goal.get("allowlist")
        )
        pkt_allow = _sanitize_allowlist(companion_pkt.get("allowlist")) if companion_pkt else []
        raw_st = matched_todo.get("status") if "status" in matched_todo else matched_todo.get("state")
        st = str(raw_st or "in_progress").strip().lower() or "in_progress"
        pkt_auth = companion_pkt.get("authorization") if (companion_pkt and isinstance(companion_pkt.get("authorization"), dict)) else {}
        resolved_id = todo_id
        if not resolved_id and companion_pkt:
            raw_id = companion_pkt.get("task_id") or companion_pkt.get("run_id")
            resolved_id = str(raw_id) if raw_id else None
        resolved_run_id = (
            str(matched_todo["run_id"]) if matched_todo.get("run_id")
            else (str(companion_pkt["run_id"]) if (companion_pkt and companion_pkt.get("run_id")) else None)
        )
        raw_title = (
            matched_todo.get("title")
            or goal.get("objective")
            or matched_todo.get("objective")
            or (companion_pkt.get("title") if companion_pkt else None)
            or (companion_pkt.get("objective") if companion_pkt else None)
            or ""
        )
        return {
            "id": resolved_id,
            "run_id": resolved_run_id,
            "title": str(raw_title).strip(),
            "status": st,
            "allowlist": todo_allow if todo_allow else pkt_allow,
            "task_type": (
                matched_todo.get("task_type")
                or goal.get("change_intent")
                or (companion_pkt.get("task_type") if companion_pkt else None)
                or pkt_auth.get("change_intent")
                or None
            ),
            "created_at": matched_todo.get("created_at") or (companion_pkt.get("created_at") if companion_pkt else None),
            "updated_at": matched_todo.get("updated_at") or (companion_pkt.get("updated_at") if companion_pkt else None),
            "source": "todo",
        }

    if matched_packets:
        pkt = matched_packets[0]
        raw_pkt_st = pkt.get("status") if "status" in pkt else pkt.get("state")
        pkt_status = str(raw_pkt_st or "").strip().lower() or "dispatched"
        pkt_auth = pkt.get("authorization") if isinstance(pkt.get("authorization"), dict) else {}
        resolved_id = str(pkt["task_id"]) if pkt.get("task_id") else (str(pkt["run_id"]) if pkt.get("run_id") else None)
        return {
            "id": resolved_id,
            "run_id": str(pkt["run_id"]) if pkt.get("run_id") else None,
            "title": str(pkt.get("title") or pkt.get("objective") or "").strip(),
            "status": pkt_status,
            "allowlist": _sanitize_allowlist(pkt.get("allowlist")),
            "task_type": pkt.get("task_type") or pkt_auth.get("change_intent") or None,
            "created_at": pkt.get("created_at") or None,
            "updated_at": pkt.get("updated_at") or None,
            "source": "dispatch",
        }

    env_allowlist = parse_env_allowlist(env)
    if env_allowlist:
        return {
            "id": "env-allowlist",
            "run_id": None,
            "title": "",
            "status": "dispatched",
            "allowlist": _sanitize_allowlist(env_allowlist),
            "task_type": None,
            "created_at": None,
            "updated_at": None,
            "source": "env",
        }

    return None


def _normalize_path_for_fingerprint(p):
    if not p:
        return ""
    resolved = normalize_path(os.path.abspath(p))
    if sys.platform == "win32" or re.match(r"^[a-zA-Z]:/", resolved):
        resolved = resolved.lower()
    while len(resolved) > 1 and resolved.endswith("/") and not re.match(r"^[a-zA-Z]:/$", resolved):
        resolved = resolved[:-1]
    return resolved


def compute_dispatch_fingerprint(ws_root, conversation_id, active_dispatch):
    dispatch = active_dispatch if isinstance(active_dispatch, dict) else {}
    sorted_allowlist = sorted(_sanitize_allowlist(dispatch.get("allowlist")))
    payload_tuple = [
        _normalize_path_for_fingerprint(ws_root),
        str(conversation_id or ""),
        str(dispatch.get("id") or ""),
        str(dispatch.get("run_id") or ""),
        str(dispatch.get("status") or ""),
        str(dispatch.get("title") or ""),
        str(dispatch.get("task_type") or ""),
        str(dispatch.get("created_at") or ""),
        sorted_allowlist,
    ]
    serialized = json.dumps(payload_tuple, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(serialized.encode("utf-8")).hexdigest()[:32]


def claim_agy_dispatch_once(fingerprint, env=None, invocation_num=None):
    """同一活动派单指纹仅放行一次注入；状态文件仅落盘于临时目录（绝不写入工作区）。"""
    raw_custom_dir = env.get("SMW_HOOK_STATE_DIR") if (env is not None and hasattr(env, "get")) else None
    custom_dir = raw_custom_dir.strip() if isinstance(raw_custom_dir, str) and raw_custom_dir.strip() else None
    state_dir = custom_dir or tempfile.gettempdir()
    lock_path = os.path.join(state_dir, f".smw-agy-dispatch-once-{fingerprint}.lock")
    now = time.time()

    try:
        if custom_dir and not os.path.exists(custom_dir):
            os.makedirs(custom_dir, exist_ok=True)
        fd = os.open(lock_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(str(int(now * 1000)))
        return True
    except FileExistsError:
        try:
            content = ""
            try:
                with open(lock_path, "r", encoding="utf-8") as f:
                    content = f.read().strip()
            except Exception:
                pass
            if content.isdigit():
                ts_sec = int(content) / 1000.0
                if 0 <= (now - ts_sec) < AGY_DISPATCH_ONCE_TTL_SEC:
                    return False
            mtime = os.path.getmtime(lock_path)
            if 0 <= (now - mtime) < AGY_DISPATCH_ONCE_TTL_SEC:
                return False
            try:
                os.remove(lock_path)
            except Exception:
                pass
            fd2 = os.open(lock_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            with os.fdopen(fd2, "w", encoding="utf-8") as f:
                f.write(str(int(now * 1000)))
            return True
        except Exception:
            return False
    except Exception:
        if invocation_num is None or isinstance(invocation_num, bool):
            return False
        if isinstance(invocation_num, str) and not invocation_num.strip():
            return False
        try:
            return int(invocation_num) in (0, 1)
        except Exception:
            return False


def generate_agy_dispatch_delta(dispatch):
    if str(dispatch.get("task_type") or "").strip().lower() in READ_ONLY_TASK_TYPES:
        return "只读取证，收尾仅报脱敏差异。"
    return "限白名单，回报验收证据。记忆有差异时脱敏提示，确认后归档。"


def match_in_vendor_data(conversation_id, data):
    if not data or not isinstance(data, dict):
        return {
            "session_id": conversation_id,
            "is_main": False,
            "is_unregistered": True,
            "title": "未注册会话 (Unregistered Session)",
            "module_key": "unknown",
            "created_at": None,
            "last_active_at": None,
            "summary": None,
            "memory_docs": []
        }

    main_thread_id = data.get("main_thread_id")
    is_main = (main_thread_id == conversation_id)

    session_item = None
    sessions = data.get("sessions", [])
    if isinstance(sessions, list):
        for s in sessions:
            if s.get("session_id") == conversation_id:
                session_item = s
                break

    module_key = None
    mem_docs = []
    modules = data.get("modules", {})
    if isinstance(modules, dict):
        for k, v in modules.items():
            if isinstance(v, dict) and v.get("session_id") == conversation_id:
                module_key = k
                if v.get("memory_doc"):
                    mem_docs.append(v["memory_doc"])
                elif isinstance(v.get("memory_docs"), list):
                    mem_docs.extend(v["memory_docs"])
                break

    is_registered = bool(is_main or session_item or module_key)

    if not is_registered:
        return {
            "session_id": conversation_id,
            "is_main": False,
            "is_unregistered": True,
            "title": "未注册会话 (Unregistered Session)",
            "module_key": "unknown",
            "created_at": None,
            "last_active_at": None,
            "summary": None,
            "memory_docs": []
        }

    if session_item and isinstance(session_item.get("memory_docs"), list) and len(session_item["memory_docs"]) > 0:
        mem_docs = session_item["memory_docs"]

    final_is_main = session_item.get("is_main") if (session_item and "is_main" in session_item) else is_main
    if final_is_main and not mem_docs:
        mem_docs = ["docs/MEMORY.md"]

    title = "专题会话"
    if session_item and session_item.get("title"):
        title = session_item["title"]
    elif is_main:
        title = "[主会话] 任务编排 & 治理中枢"

    return {
        "session_id": conversation_id,
        "is_main": final_is_main,
        "is_unregistered": False,
        "title": title,
        "module_key": module_key or ("main" if is_main else "unknown"),
        "created_at": session_item.get("created_at") if session_item else None,
        "last_active_at": session_item.get("last_active_at") if session_item else None,
        "summary": (session_item.get("summary") if session_item else None) or (f"专题模块: {module_key}" if module_key else None),
        "memory_docs": mem_docs or []
    }


def detect_vendor_from_session_id(session_id: str, fallback_vendor: str = None) -> str:
    # Session ID shapes are shared or vendor-specific aliases owned by an explicit adapter.
    # The generic AGY hook must never infer ZCode from sess_* or CLAUDE_SESSION_ID.
    return normalize_vendor(fallback_vendor)


def is_registered_for_vendor(session_data, conversation_id, vendor):
    normalized = normalize_vendor(vendor)
    if not session_data or not conversation_id or not normalized:
        return False
    vendors = session_data.get("vendors") if isinstance(session_data, dict) else None
    if isinstance(vendors, dict):
        vendor_data = vendors.get(normalized)
        return bool(vendor_data and not match_in_vendor_data(conversation_id, vendor_data).get("is_unregistered"))
    return normalized == "antigravity" and not match_in_vendor_data(conversation_id, session_data).get("is_unregistered")


def resolve_target_vendor(payload, conversation_id, declared_vendor=None):
    if declared_vendor:
        return normalize_vendor(declared_vendor)
    if payload.get("vendor"):
        return normalize_vendor(payload["vendor"])
    if os.environ.get("CODEX_THREAD_ID") and (not conversation_id or os.environ.get("CODEX_THREAD_ID") == conversation_id):
        return "codex"
    if os.environ.get("CODEX_SESSION_ID") and (not conversation_id or os.environ.get("CODEX_SESSION_ID") == conversation_id):
        return "codex"
    if os.environ.get("ZCODE_SESSION_ID") and (not conversation_id or os.environ.get("ZCODE_SESSION_ID") == conversation_id):
        return "zcode"
    if os.environ.get("ANTIGRAVITY_CONVERSATION_ID") and (not conversation_id or os.environ.get("ANTIGRAVITY_CONVERSATION_ID") == conversation_id):
        return "antigravity"
    if isinstance(conversation_id, str) and conversation_id.lower().startswith("sess_"):
        return None
    if isinstance(payload, dict) and (
        payload.get("hookEventName") == "PreInvocation"
        or (payload.get("conversationId") and isinstance(payload.get("workspacePaths"), list))
    ):
        return "antigravity"
    return "antigravity" if isinstance(conversation_id, str) and not re.fullmatch(
        r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
        conversation_id,
        re.IGNORECASE,
    ) else None


def check_and_acquire_dedupe_lock(conversation_id: str) -> bool:
    import tempfile
    import time
    dedupe_lock = os.path.join(tempfile.gettempdir(), f".task-loop-hook-{conversation_id or 'default'}.lock")
    now = time.time()

    try:
        fd = os.open(dedupe_lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(str(int(now * 1000)))
        return True
    except FileExistsError:
        try:
            content = ""
            try:
                with open(dedupe_lock, "r", encoding="utf-8") as f:
                    content = f.read().strip()
            except Exception:
                pass

            if content.isdigit():
                ts_ms = int(content)
                age_sec = (now * 1000 - ts_ms) / 1000.0
                if 0 <= age_sec < 2.0:
                    return False

            mtime = os.path.getmtime(dedupe_lock)
            if 0 <= (now - mtime) < 2.0:
                return False

            try:
                os.remove(dedupe_lock)
            except Exception:
                pass

            fd2 = os.open(dedupe_lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            with os.fdopen(fd2, "w", encoding="utf-8") as f:
                f.write(str(int(now * 1000)))
            return True
        except Exception:
            return False
    except Exception:
        return False


def get_session_details(conversation_id, session_data, target_vendor=None):
    if not session_data:
        return {
            "session_id": conversation_id,
            "is_main": False,
            "is_unregistered": True,
            "title": "未注册会话 (Unregistered Session)",
            "module_key": "unknown",
            "created_at": None,
            "last_active_at": None,
            "summary": None,
            "memory_docs": []
        }

    effective_vendor = normalize_vendor(target_vendor) or detect_vendor_from_session_id(conversation_id)

    if effective_vendor == "codex":
        return {
            "session_id": conversation_id,
            "is_main": False,
            "is_unregistered": True,
            "title": "Codex vendor unsupported",
            "module_key": "unknown",
            "created_at": None,
            "last_active_at": None,
            "summary": None,
            "memory_docs": []
        }

    # 1. 如果包含 vendors 分区 (Schema v4 / v3)
    if isinstance(session_data.get("vendors"), dict):
        vendor_data = session_data["vendors"].get(effective_vendor) if effective_vendor else None
        if vendor_data:
            v_details = match_in_vendor_data(conversation_id, vendor_data)
            if not v_details["is_unregistered"]:
                return v_details

        return match_in_vendor_data(conversation_id, vendor_data)

    # 2. 顶层单厂商匹配 (Schema v2 或当前 vendor 顶层数据)
    return match_in_vendor_data(conversation_id, session_data)


def extract_main_thread_id(session_data, target_vendor=None):
    if not session_data or not isinstance(session_data, dict):
        return None
    if isinstance(session_data.get("vendors"), dict):
        effective_vendor = normalize_vendor(target_vendor)
        vendor_data = session_data["vendors"].get(effective_vendor) if effective_vendor else None
        return vendor_data.get("main_thread_id") if isinstance(vendor_data, dict) else None
    return session_data.get("main_thread_id") or None


def render_rule_lines(rule_list, fallback, main_thread_id):
    if isinstance(rule_list, list) and len(rule_list) > 0:
        return [str(line).replace("{main_thread_id}", main_thread_id or "") for line in rule_list]
    return [fallback]


def get_plugin_topic_rules(details, templates, main_thread_id=None):
    plugin_rules = (templates.get("plugin_rules") if templates else None) or (templates.get("rules") if templates else None) or {}
    lines = []

    if details.get("is_unregistered"):
        if main_thread_id:
            lines.extend(render_rule_lines(
                plugin_rules.get("unregistered_with_main"),
                f"按需登记专题。",
                main_thread_id
            ))
        else:
            lines.extend(render_rule_lines(
                plugin_rules.get("unregistered_no_main"),
                "按需登记专题。",
                ""
            ))
    elif details.get("is_main"):
        lines.extend(render_rule_lines(
            plugin_rules.get("main_session"),
            "按授权范围验收。",
            main_thread_id or ""
        ))
    else:
        target_main_id = main_thread_id or "<main_thread_id>"
        if target_main_id != details.get("session_id"):
            mod_key = details.get("module_key")
            mod_rules = plugin_rules.get(mod_key) if (mod_key and mod_key != "unknown") else None
            topic_rules = mod_rules if (isinstance(mod_rules, list) and len(mod_rules) > 0) else (plugin_rules.get("topic_session") or plugin_rules.get("generic_topic"))
            lines.extend(render_rule_lines(
                topic_rules,
                f"限派单范围，收尾回报证据和脱敏差异，确认后归档。",
                target_main_id
            ))

    # 检查是否手动开启 Hook 提示词 dump 调试开关 (默认 false)
    is_hook_dump_enabled = (os.environ.get("ENABLE_HOOK_PROMPT_DUMP") == "true") or \
                           (templates and templates.get("enable_footer_hook_dump") is True)
    if is_hook_dump_enabled:
        lines.append("- [Plugin: task-loop | 尾部声明约束]: 在回复结尾除列出【引用规则与记忆文档】外，还须列出当轮【触发的 Hook 提示词】清单 (仅限 [Plugin: task-loop | 开头的实际 Hook 注入项，每项超 50 字截断并加 '...' 省略)。")

    return lines


def extract_session_id(payload, env=None):
    if env is None:
        env = os.environ
    return (
        payload.get("conversationId")
        or payload.get("conversation_id")
        or payload.get("sessionId")
        or payload.get("session_id")
        or env.get("ANTIGRAVITY_CONVERSATION_ID")
        or env.get("CLAUDE_CODE_SESSION_ID")
        or env.get("CLAUDE_SESSION_ID")
        or env.get("ZCODE_SESSION_ID")
        or None
    )


def resolve_workspace(payload, env=None):
    if env is None:
        env = os.environ
    workspace_paths = payload.get("workspacePaths")
    if isinstance(workspace_paths, list) and len(workspace_paths) > 0:
        return workspace_paths[0]
    cwd = payload.get("cwd")
    if isinstance(cwd, str) and cwd:
        return cwd
    return env.get("ZCODE_PROJECT_DIR") or env.get("CLAUDE_PROJECT_DIR") or os.getcwd()


def extract_event_name(payload):
    raw = payload.get("hook_event_name") or payload.get("hookEventName") or ""
    if raw in ("SessionStart", "UserPromptSubmit"):
        return raw
    return "UserPromptSubmit"


def compute_lifecycle_state(details, active_todo):
    if active_todo:
        status = active_todo.get("status") or "in_progress"
        if status in ("in_progress", "dispatched"):
            return {
                "label": "[⚡ 工作中 (WORKING)]",
                "code": "WORKING",
                "desc": f"当前指派任务 [{active_todo.get('id', 'Task')}]: {active_todo.get('title', '')}"
            }
        elif status == "rejected":
            return {
                "label": "[⚠️ 质检打回重修中 (REVISING)]",
                "code": "REVISING",
                "desc": f"任务 [{active_todo.get('id', 'Task')}] 被驳回重修，请重点审查驳回清单中的逻辑破坏项"
            }
        elif status == "awaiting_approval":
            return {
                "label": "[⏳ 等待审批中 (AWAITING_APPROVAL)]",
                "code": "AWAITING_APPROVAL",
                "desc": "当前正在等待主会话白名单或方案审批"
            }
        else:
            return {
                "label": f"[⚡ 任务中 ({status.upper()})]",
                "code": status.upper(),
                "desc": f"当前任务 [{active_todo.get('id', 'Task')}]"
            }

    if details.get("is_main"):
        return {
            "label": "[🧭 协同编排中 (ORCHESTRATING)]",
            "code": "ORCHESTRATING",
            "desc": "作为主会话协同中枢，可按任务需求就地直改、编排 /run-workflow / /swarm / invoke_subagent，或派单至长期专题会话"
        }

    if not details.get("is_unregistered"):
        return {
            "label": "[🟢 空闲待命 (IDLE)]",
            "code": "IDLE",
            "desc": "当前无进行中阻塞任务，既可等待主会话派单，也可按用户明确指令直接协助本领域任务"
        }

    return {
        "label": "[⚪ 未注册 (UNREGISTERED)]",
        "code": "UNREGISTERED",
        "desc": "未绑定至专题状态机，可作为临时或独立工作会话自由执行任务"
    }


def compute_fleet_overview(session_data, ws_root, target_vendor=None):
    if not session_data or not isinstance(session_data, dict):
        return None
    effective_vendor = normalize_vendor(target_vendor)
    modules = None
    if isinstance(session_data.get("vendors"), dict) and effective_vendor and effective_vendor in session_data["vendors"]:
        modules = session_data["vendors"][effective_vendor].get("modules")
    elif isinstance(session_data.get("modules"), dict):
        modules = session_data["modules"]

    active_todos = []
    todo_path = None
    if ws_root:
        for dir_name in ("session-memory-workflow", "task-loop"):
            candidate = os.path.join(ws_root, ".agents", dir_name, "todo.json")
            if os.path.exists(candidate):
                todo_path = candidate
                break
    if todo_path and os.path.exists(todo_path):
        try:
            with open(todo_path, "r", encoding="utf-8") as f:
                todo_data = json.load(f)
            if isinstance(todo_data.get("items"), list):
                for item in todo_data["items"]:
                    if not isinstance(item, dict):
                        continue
                    st = item.get("status") if "status" in item else item.get("state")
                    if st in ("in_progress", "dispatched"):
                        active_todos.append(item)
        except Exception:
            pass

    parts = []
    covered_mem_docs = set()

    if modules and isinstance(modules, dict):
        for mod_key, mod_val in modules.items():
            if not mod_val or not isinstance(mod_val, dict):
                continue
            sess_id = mod_val.get("session_id")
            matched_todo = next((t for t in active_todos if t.get("assignee_thread_id") == sess_id or t.get("assignee") == mod_key), None)
            mem_docs = []
            if isinstance(mod_val.get("memory_doc"), str) and mod_val["memory_doc"].strip():
                mem_docs.append(normalize_path(mod_val["memory_doc"].strip()))
            elif isinstance(mod_val.get("memory_docs"), list):
                for d in mod_val["memory_docs"]:
                    if isinstance(d, str) and d.strip():
                        mem_docs.append(normalize_path(d.strip()))
            if not mem_docs and ws_root and os.path.exists(os.path.join(ws_root, "docs", "memory", f"{mod_key}.md")):
                mem_docs.append(f"docs/memory/{mod_key}.md")
            for d in mem_docs:
                covered_mem_docs.add(d)
            mem_tag = f" ({', '.join(mem_docs)})" if mem_docs else ""
            if matched_todo:
                parts.append(f"{mod_key} [⚡ WORKING: {matched_todo.get('id', 'Task')}]{mem_tag}")
            else:
                parts.append(f"{mod_key} [🟢 IDLE]{mem_tag}")

    if ws_root:
        memory_dir = os.path.join(ws_root, "docs", "memory")
        if os.path.isdir(memory_dir):
            try:
                extra_docs = [
                    f"docs/memory/{f}"
                    for f in sorted(os.listdir(memory_dir))
                    if f.endswith(".md") and f"docs/memory/{f}" not in covered_mem_docs
                ]
                if extra_docs:
                    parts.append(f"记忆文档: {', '.join(extra_docs)}")
            except Exception:
                pass

    return " | ".join(parts) if parts else None


def generate_injection_message(conversation_id, session_data, active_todo, templates=None, vendor=None, dynamic_context=None):
    # 为最大化大模型 KV Cache 前缀命中率，仅注入静态且稳定的最小必要会话身份卡片，禁止写入 Turn #N / 时间戳 / 动态集群统计等每轮易变字段。
    details = get_session_details(conversation_id, session_data, vendor)
    header_namespace = (templates.get("header_namespace") if templates else None) or (templates.get("plugin_namespace") if templates else None) or "[Plugin: session-memory-workflow | 会话上下文感知]"

    parts = [header_namespace, f"- 会话 ID: {details['session_id']}"]

    if details.get("is_unregistered"):
        parts.append("- 身份: 未注册会话 (Unregistered)")
    elif details.get("is_main"):
        parts.append(f"- 身份: 主会话 (Main Thread) | 专题: {details['title']}")
    else:
        mod_tag = f" | 模块: {details['module_key']}" if (details.get("module_key") and details["module_key"] != "unknown") else ""
        parts.append(f"- 身份: 专题会话 (Topic Session){mod_tag} | 专题: {details['title']}")

    if details.get("memory_docs") and len(details["memory_docs"]) > 0:
        parts.append(f"- 关联记忆: {', '.join(details['memory_docs'])}")

    if active_todo:
        allowlist = active_todo.get("allowlist") or []
        allow_str = f" | Allowlist: [{', '.join(allowlist)}]" if len(allowlist) > 0 else ""
        parts.append(f"- 活跃任务 [{active_todo.get('id', 'Task')}]: {active_todo.get('title', '')}{allow_str}")

    main_thread_id = extract_main_thread_id(session_data, vendor)
    parts.extend(get_plugin_topic_rules(details, templates, main_thread_id))

    return "\n".join(parts)


def process_payload(payload, env=None, argv=None):
    try:
        if env is None:
            env = os.environ
        if argv is None:
            argv = sys.argv
        if not isinstance(payload, dict):
            payload = {}

        conversation_id = extract_session_id(payload, env)
        ws_root = resolve_workspace(payload, env)
        declared_vendor = host_vendor.resolve_vendor(payload, env, argv)

        is_agy_envelope = bool(
            declared_vendor == "antigravity"
            or payload.get("hookEventName") == "PreInvocation"
            or (payload.get("conversationId") and isinstance(payload.get("workspacePaths"), list))
        )
        is_zcode_protocol = bool(
            payload.get("requested_vendor") == "zcode"
            or declared_vendor in ("zcode", "claude")
            or payload.get("hook_event_name")
            or payload.get("requested_event")
            or ("--event" in argv)
            or env.get("CLAUDE_SESSION_ID")
            or env.get("CLAUDE_CODE_SESSION_ID")
            or env.get("ZCODE_SESSION_ID")
            or env.get("ZCODE_PROJECT_DIR")
            or env.get("CLAUDE_PROJECT_DIR")
            or (conversation_id and conversation_id.startswith("sess_"))
            or (
                declared_vendor != "antigravity"
                and not is_agy_envelope
                and (
                    payload.get("hookEventName")
                    or (payload.get("cwd") and not isinstance(payload.get("workspacePaths"), list))
                )
            )
        )

        if is_zcode_protocol:
            if not conversation_id:
                return {}
            if not declared_vendor and not conversation_id.startswith("sess_") and UUID_SESSION_ID.match(conversation_id):
                return {}
            vendor = declared_vendor or "zcode"

            should_dedupe = not payload.get("isTest") and not payload.get("skipDedupe")
            if should_dedupe and not check_and_acquire_dedupe_lock(conversation_id):
                return {}

            event_name = extract_event_name(payload)
            if payload.get("requested_event") == "SessionStart" or ("SessionStart" in argv):
                event_name = "SessionStart"

            session_data = find_sessions_registry(ws_root, vendor)
            templates = find_prompt_templates(ws_root)
            active_todo = find_active_todo(ws_root, conversation_id)

            z_inv_num = payload.get("invocationNum")
            if z_inv_num is None:
                z_inv_num = payload.get("invocation_num")
            if z_inv_num is None:
                z_inv_num = payload.get("turn")
            dynamic_context = {
                "wsRoot": ws_root,
                "invocationNum": z_inv_num
            }

            additional_context = generate_injection_message(conversation_id, session_data, active_todo, templates, vendor, dynamic_context)

            return {
                "hookSpecificOutput": {
                    "hookEventName": event_name,
                    "additionalContext": additional_context
                },
                "suppressOutput": True
            }

        # 默认 AGY 协议
        target_vendor = resolve_target_vendor(payload, conversation_id, declared_vendor)
        if target_vendor == "codex":
            return {
                "supported": False,
                "vendor": "codex",
                "hook": "PreInvocation",
                "status": "unsupported",
                "reasonCode": "CODEX_AUTOMATIC_HOOK_UNSUPPORTED",
                "reason": "Codex automatic PreInvocation hook is unsupported; no context injection was performed."
            }

        if not conversation_id and "ANTIGRAVITY_CONVERSATION_ID" in env:
            conversation_id = env["ANTIGRAVITY_CONVERSATION_ID"]

        session_data = find_sessions_registry(ws_root, target_vendor or ("antigravity" if is_agy_envelope else None))
        if not target_vendor and conversation_id and is_registered_for_vendor(session_data, conversation_id, "antigravity"):
            target_vendor = "antigravity"
        # 跨厂商身份隔离：会话已注册在其他宿主分区且未在 antigravity 注册时，即使携带 --vendor antigravity 也静默跳过
        # 若当前命中的是单厂商镜像 sessions.antigravity.json，补充只读核对统一 sessions.json 防止跨宿主漏判
        cross_vendor_data = (
            session_data
            if (isinstance(session_data, dict) and isinstance(session_data.get("vendors"), dict))
            else (find_sessions_registry(ws_root, None) or session_data)
        )
        if (
            target_vendor == "antigravity"
            and conversation_id
            and (
                is_registered_for_vendor(cross_vendor_data, conversation_id, "codex")
                or is_registered_for_vendor(cross_vendor_data, conversation_id, "zcode")
                or is_registered_for_vendor(cross_vendor_data, conversation_id, "claude")
            )
            and not is_registered_for_vendor(session_data, conversation_id, "antigravity")
            and not is_registered_for_vendor(cross_vendor_data, conversation_id, "antigravity")
        ):
            target_vendor = None

        if not conversation_id or target_vendor != "antigravity":
            return {"injectSteps": []}
        if not session_data:
            return {"injectSteps": []}

        # AGY PreInvocation 默认静默：仅在当前会话确有活动派单时注入一次短差量，普通主/专题/未注册会话直接静默
        active_dispatch = find_active_dispatch(ws_root, conversation_id, env)
        if not active_dispatch:
            return {"injectSteps": []}

        invocation_num = (
            payload.get("invocationNum")
            if payload.get("invocationNum") is not None
            else payload.get("invocation_num")
        )
        should_dedupe = not payload.get("isTest") and not payload.get("skipDedupe")
        if should_dedupe:
            fingerprint = compute_dispatch_fingerprint(ws_root, conversation_id, active_dispatch)
            if not claim_agy_dispatch_once(fingerprint, env, invocation_num):
                return {"injectSteps": []}

        ephemeral_text = generate_agy_dispatch_delta(active_dispatch)

        return {
            "injectSteps": [
                {
                    "ephemeralMessage": ephemeral_text
                }
            ]
        }
    except Exception:
        return {"injectSteps": []}


def main():
    raw_input = ""
    try:
        raw_input = sys.stdin.read()
    except Exception:
        raw_input = ""

    payload = {}
    if raw_input.strip():
        try:
            payload = json.loads(raw_input)
        except Exception:
            payload = {}
    else:
        if "--payload" in sys.argv:
            try:
                idx = sys.argv.index("--payload")
                if idx + 1 < len(sys.argv):
                    payload = json.loads(sys.argv[idx + 1])
            except Exception:
                payload = {}

    if "--event" in sys.argv:
        try:
            idx = sys.argv.index("--event")
            if idx + 1 < len(sys.argv) and sys.argv[idx + 1] == "SessionStart":
                payload["hook_event_name"] = "SessionStart"
        except Exception:
            pass

    result = process_payload(payload, os.environ, sys.argv)
    if not result:
        return
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()

