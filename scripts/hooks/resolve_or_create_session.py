#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
[Hook Script] Resolve or Auto-Create Topic Session (PreToolUse) - Python 3.8+

Google Antigravity PreToolUse Hook for send_message
1. 拦截 send_message 工具调用；
2. 防御检查：若 Recipient 是有效已存在 UUID，直接放行；
3. 别名解析：若 Recipient 为专题别名（如 "hook", "session_control", "subagent"），检查 sessions.json；
4. 幂等复用与防重复创建：若 sessions.json 中已存在该专题的活跃未归档会话，通过 overwrite.Recipient 动态复用；
5. 归档检测：若既有会话已标记归档 (archived: true / status: "archived")，视同已删除，允许重新拉起新专题会话；
6. 自动拉起：调用 agentapi new-conversation 拉起顶层独立会话，登记 sessions.json，并 overwrite 替换；
7. 兜底策略：若拉起失败或环境不支持，安全拦截并输出引导错误信息，杜绝宿主崩溃与误拉起。

Input: stdin JSON ({ toolCall: { name, args: { Recipient, Message } }, conversationId, workspacePaths, ... })
Output: stdout JSON ({ decision: "allow" | "deny", reason?: string, overwrite?: { Recipient: string } })
"""

import sys
import os
import re
import json
import subprocess
from datetime import datetime

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stdin.reconfigure(encoding="utf-8")
    except Exception:
        pass

UUID_PATTERN = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
STANDARD_TOPIC_TITLE_RE = re.compile(r"^\[(\d{2}|100)\]-\[([^\[\]]+)\]$")

KNOWN_TOPICS = {
    "hook": {
        "tag": "钩子专题",
        "title": "[01]-[钩子专题]",
        "memory_doc": "docs/memory/hook.md"
    },
    "session_control": {
        "tag": "会话专题",
        "title": "[01]-[会话专题]",
        "memory_doc": "docs/memory/session_control.md"
    },
    "session": {
        "alias_for": "session_control"
    },
    "subagent": {
        "tag": "子代理专题",
        "title": "[01]-[子代理专题]",
        "memory_doc": "docs/memory/subagent.md"
    },
    "dispatch": {
        "tag": "调度专题",
        "title": "[01]-[调度专题]",
        "memory_doc": "docs/memory/dispatch.md"
    },
    "memory": {
        "tag": "记忆专题",
        "title": "[01]-[记忆专题]",
        "memory_doc": "docs/MEMORY.md"
    }
}


def format_sequence(seq):
    try:
        n = int(seq)
    except (TypeError, ValueError):
        return "01"
    if n < 0:
        return "01"
    if n < 100:
        return f"{n:02d}"
    return str(n)


def extract_sequence_number(title):
    if not title or not isinstance(title, str):
        return None
    m = STANDARD_TOPIC_TITLE_RE.match(title.strip())
    if not m or not m.group(2).strip():
        return None
    n = int(m.group(1))
    return n if 0 <= n <= 100 else None


def _get_registry_modules(registry_data):
    if not isinstance(registry_data, dict):
        return {}
    if isinstance(registry_data.get("modules"), dict):
        return registry_data["modules"]
    agy_part = (registry_data.get("vendors") or {}).get("antigravity")
    if isinstance(agy_part, dict) and isinstance(agy_part.get("modules"), dict):
        return agy_part["modules"]
    return {}


def _get_registry_sessions(registry_data):
    if not isinstance(registry_data, dict):
        return []
    if isinstance(registry_data.get("sessions"), list):
        return registry_data["sessions"]
    agy_part = (registry_data.get("vendors") or {}).get("antigravity")
    if isinstance(agy_part, dict) and isinstance(agy_part.get("sessions"), list):
        return agy_part["sessions"]
    return []


def allocate_sequence(topic_key, registry_data=None, options=None):
    options = options or {}
    explicit_raw = options.get("sequence")
    if explicit_raw is not None and str(explicit_raw).strip() != "":
        try:
            explicit = int(explicit_raw)
            if 0 <= explicit <= 100:
                return explicit
        except (TypeError, ValueError):
            pass

    modules = _get_registry_modules(registry_data)
    mod = modules.get(topic_key) if topic_key else None
    if mod and is_session_active(mod):
        sticky_seq = extract_sequence_number(mod.get("title") or mod.get("suggested_topic_name"))
        if sticky_seq is not None and 1 <= sticky_seq <= 100:
            return sticky_seq

    used = set()
    for m in modules.values():
        if not m or not is_session_active(m):
            continue
        seq = extract_sequence_number(m.get("title") or m.get("suggested_topic_name"))
        if seq is not None:
            used.add(seq)
    for s in _get_registry_sessions(registry_data):
        if not s or not is_session_active(s):
            continue
        seq = extract_sequence_number(s.get("title"))
        if seq is not None:
            used.add(seq)

    for n in range(1, 101):
        if n not in used:
            return n
    fallback = 101
    while fallback in used:
        fallback += 1
    return fallback


def _extract_clean_domain_tag(raw_title, topic_key):
    if not raw_title or not isinstance(raw_title, str):
        return topic_key or "专题"
    cleaned = re.sub(r"^(?:专题)?受控记忆(?:文档)?[:：]\s*", "", raw_title, flags=re.IGNORECASE)
    cleaned = re.sub(r"\[\s*(?:专题)?受控记忆(?:文档)?\s*\]", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\[\s*MEMORY\s*\]", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"[#*`]", "", cleaned).strip()
    std_match = re.match(r"^\[(\d{2}|100)\]\s*[-–—]\s*\[([^\[\]]+)\](.*)$", cleaned)
    if std_match and std_match.group(2).strip():
        return std_match.group(2).strip()
    bracket_match = re.match(r"^\[([^\[\]]+)\]\s*(.*)$", cleaned)
    if bracket_match and bracket_match.group(1).strip():
        return bracket_match.group(1).strip()
    if "&" in cleaned:
        return topic_key or "专题"
    return cleaned or topic_key or "专题"


def resolve_topic_title(topic_key, topic_meta=None, registry_data=None, options=None):
    if topic_key == "main":
        return "[00]-[主会话]"
    topic_meta = topic_meta or {}
    seq = allocate_sequence(topic_key, registry_data, options)
    tag = topic_meta.get("tag") or _extract_clean_domain_tag(topic_meta.get("title"), topic_key) or topic_key
    return f"[{format_sequence(seq)}]-[{tag}]"


def _try_sync_agy_conversation_title(session_id, title, options=None):
    options = options or {}
    sync_enabled = bool(
        options.get("sync_titles") is True
        or options.get("syncTitles") is True
        or os.environ.get("TASK_LOOP_SYNC_TITLES") == "1"
    )
    if not sync_enabled or not session_id or not title:
        return False
    svc = options.get("conversation_service") or options.get("agy_conversation_service")
    if svc is None:
        scripts_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        if scripts_dir not in sys.path:
            sys.path.insert(0, scripts_dir)
        for mod_name in ("agy_conversation_service", "providers.agy_conversation_service"):
            try:
                mod = __import__(mod_name, fromlist=["*"])
                if hasattr(mod, "updateConversation") or hasattr(mod, "update_conversation"):
                    svc = mod
                    break
            except Exception:
                pass
    if svc is None:
        return False
    try:
        fn = getattr(svc, "updateConversation", None) or getattr(svc, "update_conversation", None)
        if callable(fn):
            fn(session_id, {"title": title})
            return True
    except Exception:
        return False
    return False


def resolve_workspace_root(workspace_paths):
    if workspace_paths and isinstance(workspace_paths, list) and len(workspace_paths) > 0:
        return workspace_paths[0]
    return os.getcwd()


def find_sessions_registry(ws_root):
    candidates = [
        os.path.join(ws_root, ".agents", "session-memory-workflow", "sessions.json"),
        os.path.join(ws_root, ".agents", "task-loop", "sessions.json"),
        os.path.join(ws_root, ".agents", "sessions.json"),
        os.path.join(os.getcwd(), ".agents", "session-memory-workflow", "sessions.json"),
        os.path.join(os.getcwd(), ".agents", "task-loop", "sessions.json")
    ]
    for c in candidates:
        if os.path.exists(c):
            try:
                with open(c, "r", encoding="utf-8") as f:
                    return {"path": c, "data": json.load(f)}
            except Exception:
                pass
    return None


def is_session_active(session_item):
    if not session_item or not isinstance(session_item, dict):
        return False
    if session_item.get("archived") is True or session_item.get("status") in ["archived", "deleted"]:
        return False
    return True


def find_agent_api_binary():
    env_path = os.environ.get("AGENTAPI_PATH")
    if env_path and os.path.exists(env_path):
        return env_path

    home_dir = os.path.expanduser("~")
    candidates = [
        os.path.join(home_dir, ".gemini", "antigravity", "bin", "agentapi.exe"),
        os.path.join(home_dir, ".gemini", "antigravity", "bin", "agentapi"),
        os.path.join(home_dir, ".antigravity", "bin", "agentapi.exe"),
        os.path.join(home_dir, ".antigravity", "bin", "agentapi")
    ]
    for c in candidates:
        if os.path.exists(c):
            return c

    try:
        cmd = "where.exe agentapi" if sys.platform == "win32" else "which agentapi"
        out = subprocess.check_output(cmd, shell=True, stderr=subprocess.DEVNULL, text=True).strip()
        first_line = out.splitlines()[0] if out else ""
        if first_line and os.path.exists(first_line):
            return first_line
    except Exception:
        pass
    return None


def normalize_topic_key(key):
    if not key or not isinstance(key, str):
        return ""
    cleaned = key.strip().lower()
    cleaned = re.sub(r"^(topic|module):", "", cleaned)
    if cleaned in KNOWN_TOPICS and "alias_for" in KNOWN_TOPICS[cleaned]:
        cleaned = KNOWN_TOPICS[cleaned]["alias_for"]
    return cleaned


def create_topic_session_via_agent_api(agent_api_path, topic_key, topic_meta, registry_data=None, options=None):
    title = resolve_topic_title(topic_key, topic_meta, registry_data, options)
    init_prompt = f"[{topic_key}专题初始化] 你是 task-loop 项目的【{topic_key}专题负责人】(topic: {topic_key})。请阅读 {topic_meta.get('memory_doc', '相关记忆文档')} 并承接任务。"

    last_error = None
    for attempt in range(1, 3):
        try:
            cmd = [agent_api_path, "new-conversation", f"--title={title}", init_prompt]
            out = subprocess.check_output(cmd, stderr=subprocess.STDOUT, text=True, timeout=8).strip()
            if UUID_PATTERN.match(out):
                return {"success": True, "conversationId": out, "title": title}

            try:
                parsed = json.loads(out)
                new_id = parsed.get("conversationId") or parsed.get("conversation_id") or parsed.get("id")
                if new_id:
                    return {"success": True, "conversationId": new_id, "title": title}
            except Exception:
                match = re.search(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", out)
                if match:
                    return {"success": True, "conversationId": match.group(0), "title": title}

            last_error = f"未能从 agentapi 输出中提取有效 UUID: {out}"
        except Exception as e:
            last_error = str(e)

    return {"success": False, "error": last_error or "拉起会话超时或执行异常"}


def process_payload(payload):
    try:
        tool_call = payload.get("toolCall")
        if not tool_call or tool_call.get("name") != "send_message":
            return {"decision": "allow"}

        args = tool_call.get("args") or {}
        recipient = str(args.get("Recipient") or args.get("recipient") or "").strip()

        if not recipient:
            return {"decision": "deny", "reason": "[Session Resolver] send_message 缺少必填参数 Recipient。"}

        ws_root = resolve_workspace_root(payload.get("workspacePaths"))
        registry_obj = find_sessions_registry(ws_root)

        registry_data = registry_obj["data"] if registry_obj else None
        target_registry = (
            registry_data["vendors"]["antigravity"]
            if (isinstance(registry_data, dict) and isinstance((registry_data.get("vendors") or {}).get("antigravity"), dict) and "modules" not in registry_data)
            else registry_data
        )
        modules_map = _get_registry_modules(registry_data)
        sessions_list = _get_registry_sessions(registry_data)

        # 1. 规范 UUID 处理
        if UUID_PATTERN.match(recipient):
            if registry_obj:
                for s in sessions_list:
                    if s.get("session_id") == recipient:
                        if not is_session_active(s):
                            return {
                                "decision": "deny",
                                "reason": f"[Session Resolver] 目标会话 '{recipient}' 已归档 (Archived)。已归档会话不可再接收新消息，请使用专题别名自动拉起新会话。"
                            }
                        break
            return {"decision": "allow"}

        # 2. 专题别名校验
        topic_key = normalize_topic_key(recipient)
        known_meta = KNOWN_TOPICS.get(topic_key)

        is_configured = bool(known_meta)
        if topic_key in modules_map:
            is_configured = True

        if not is_configured:
            return {
                "decision": "deny",
                "reason": f"[Session Resolver] 拦截未知目标 '{recipient}'！未在已知专题清单中注册。为避免误拉起无用会话，请使用合法专题别名 (如 hook, session_control, subagent) 或直接传入有效会话 UUID。"
            }

        # 3. 幂等复用与防重复（排除已归档）
        if topic_key in modules_map:
            mod_entry = modules_map[topic_key]
            existing_id = mod_entry.get("session_id")
            if existing_id and UUID_PATTERN.match(existing_id):
                s_item = next((s for s in sessions_list if s.get("session_id") == existing_id), None)
                if is_session_active(s_item) and is_session_active(mod_entry):
                    return {"decision": "allow", "overwrite": {"Recipient": existing_id}}

        def matches_topic_session(s):
            if not isinstance(s, dict):
                return False
            if s.get("module_key") and str(s.get("module_key")).lower() == topic_key:
                return True
            title_val = s.get("title") or ""
            if topic_key in title_val.lower():
                return True
            if known_meta and known_meta.get("tag") and known_meta["tag"] in title_val:
                return True
            return False

        # 检查 sessions 列表中活跃且匹配的会话
        if registry_obj and isinstance(sessions_list, list):
            for s in sessions_list:
                if is_session_active(s) and matches_topic_session(s):
                    s_id = s.get("session_id")
                    if s_id:
                        if "modules" not in target_registry:
                            target_registry["modules"] = {}
                        target_registry["modules"][topic_key] = {
                            "session_id": s_id,
                            "title": s.get("title"),
                            "memory_doc": (known_meta.get("memory_doc") if known_meta else f"docs/memory/{topic_key}.md")
                        }
                        try:
                            with open(registry_obj["path"], "w", encoding="utf-8") as f:
                                json.dump(registry_obj["data"], f, indent=2, ensure_ascii=False)
                        except Exception:
                            pass
                        return {"decision": "allow", "overwrite": {"Recipient": s_id}}

        # 4. 自动拉起流程
        agent_api_path = find_agent_api_binary()
        if not agent_api_path:
            return {
                "decision": "deny",
                "reason": f"[Session Resolver] 目标专题 '{topic_key}' 尚未初始化（或旧会话已归档），且当前环境未找到 'agentapi' 工具。请先在终端运行初始化脚本或由主会话使用 invoke_subagent 创建临时子代理。"
            }

        topic_meta = known_meta or {"tag": topic_key, "memory_doc": f"docs/memory/{topic_key}.md"}
        create_res = create_topic_session_via_agent_api(agent_api_path, topic_key, topic_meta, registry_data, payload)
        if not create_res.get("success"):
            return {
                "decision": "deny",
                "reason": f"[Session Resolver] 自动拉起专题会话 '{topic_key}' 失败: {create_res.get('error')}。请检查宿主 agentapi 状态。"
            }

        new_session_id = create_res["conversationId"]
        _try_sync_agy_conversation_title(new_session_id, create_res["title"], payload)

        # 更新 sessions.json
        if registry_obj and target_registry is not None:
            if "modules" not in target_registry:
                target_registry["modules"] = {}
            target_registry["modules"][topic_key] = {
                "session_id": new_session_id,
                "title": create_res["title"],
                "memory_doc": topic_meta.get("memory_doc")
            }
            if "sessions" not in target_registry:
                target_registry["sessions"] = []

            for s in target_registry["sessions"]:
                if s.get("session_id") != new_session_id and matches_topic_session(s):
                    s["archived"] = True
                    s["archived_at"] = datetime.utcnow().isoformat() + "Z"

            target_registry["sessions"].append({
                "session_id": new_session_id,
                "vendor": "antigravity",
                "title": create_res["title"],
                "module_key": topic_key,
                "is_main": False,
                "archived": False,
                "created_at": datetime.utcnow().isoformat() + "Z",
                "last_active_at": datetime.utcnow().isoformat() + "Z",
                "memory_docs": [topic_meta.get("memory_doc")]
            })

            try:
                with open(registry_obj["path"], "w", encoding="utf-8") as f:
                    json.dump(registry_obj["data"], f, indent=2, ensure_ascii=False)
            except Exception:
                pass

        return {"decision": "allow", "overwrite": {"Recipient": new_session_id}}
    except Exception:
        return {"decision": "allow"}


def main():
    raw_input = sys.stdin.read().strip()
    payload = {}
    if raw_input:
        try:
            payload = json.loads(raw_input)
        except Exception:
            payload = {}
    else:
        if "--payload" in sys.argv:
            try:
                idx = sys.argv.index("--payload")
                payload = json.loads(sys.argv[idx + 1])
            except Exception:
                payload = {}

    result = process_payload(payload)
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
