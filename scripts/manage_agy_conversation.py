#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Antigravity (AGY) Conversation Manager CLI (Python)

Subcommands:
  list       [--project-id <id> | --workspace <dir> | --all] [--tags a,b] [--include-archived] [--offline]
  get        --id <uuid> [--workspace <dir>] [--offline]
  create     [--title "<title>"] [--prompt "<prompt>"] [--project-id <id>] [--tags a,b] [--model <m>]
  rename     --id <uuid> --title "<title>" [--workspace <dir> --module <key>]
  update     --id <uuid> [--title "..."] [--pinned <bool>] [--starred <bool>] [--archived <bool>] [--tags a,b] [--group-id <id>] [--workspace <dir> --module <key>]
  delete     --id <uuid>
  cross-send (--target-id <uuid> | --target-workspace <dir> --module <key>) --message "<msg>" [--title "<title>"] [--create-if-missing --target-project-id <id>]
"""

import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

_SCRIPT_DIR = Path(__file__).resolve().parent
_PROVIDERS_DIR = _SCRIPT_DIR / "providers"
for _p in (str(_SCRIPT_DIR), str(_PROVIDERS_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import task_loop_state as state_store
import agy_conversation_service as agy_service
from get_agy_project_sessions import normalize_path, scan_agy_sessions

GOTCHA_002_SANITIZED_KEYS = [
    "ANTIGRAVITY_CONVERSATION_ID",
    "ANTIGRAVITY_TRAJECTORY_ID",
    "ANTIGRAVITY_SOURCE_METADATA",
    "ANTIGRAVITY_PROJECT_ID",
]


def _now_iso():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def sanitize_cross_project_env(env=None):
    src = env if env is not None else os.environ
    clean = dict(src)
    for key in GOTCHA_002_SANITIZED_KEYS:
        clean.pop(key, None)
    return clean


def find_agentapi_binary(env=None):
    src = env if env is not None else os.environ
    override = src.get("AGENTAPI_PATH")
    if override is not None:
        return override if override and os.path.exists(override) else None

    home = os.path.expanduser("~")
    candidates = (
        os.path.join(home, ".gemini", "antigravity", "bin", "agentapi.bat"),
        os.path.join(home, ".gemini", "antigravity", "bin", "agentapi.cmd"),
        os.path.join(home, ".gemini", "antigravity", "bin", "agentapi.exe"),
        os.path.join(home, ".gemini", "antigravity", "bin", "agentapi"),
        os.path.join(home, ".antigravity", "bin", "agentapi.bat"),
        os.path.join(home, ".antigravity", "bin", "agentapi.cmd"),
        os.path.join(home, ".antigravity", "bin", "agentapi.exe"),
        os.path.join(home, ".antigravity", "bin", "agentapi"),
    )
    for c in candidates:
        if os.path.exists(c):
            return c

    found = shutil.which("agentapi", path=src.get("PATH"))
    if found and os.path.exists(found):
        return found
    return None


def _quote_win_cmd_arg(arg):
    s = str(arg)
    out = []
    bs = 0
    for ch in s:
        if ch == "\\":
            bs += 1
        elif ch == '"':
            out.append("\\" * (bs * 2 + 1))
            out.append('"')
            bs = 0
        else:
            out.append("\\" * bs)
            out.append(ch)
            bs = 0
    out.append("\\" * (bs * 2))
    return '"' + "".join(out) + '"'


def invoke_agentapi_send_message(bin_path, args, clean_env, cwd):
    ext = os.path.splitext(bin_path)[1].lower()
    if ext in (".js", ".mjs", ".cjs"):
        return subprocess.run(
            [clean_env.get("NODE") or "node", bin_path, *args],
            env=clean_env,
            cwd=cwd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=15,
        )
    if ext == ".py":
        return subprocess.run(
            [sys.executable, bin_path, *args],
            env=clean_env,
            cwd=cwd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=15,
        )
    if sys.platform == "win32" and ext in (".bat", ".cmd"):
        comspec = clean_env.get("ComSpec") or "cmd.exe"
        safe_args = [str(a).replace("\r\n", " ").replace("\n", " ").replace("\r", " ") for a in args]
        inner = " ".join([_quote_win_cmd_arg(bin_path), *[_quote_win_cmd_arg(a) for a in safe_args]])
        cmdline = f'{_quote_win_cmd_arg(comspec)} /d /s /c "{inner}"'
        return subprocess.run(
            cmdline,
            env=clean_env,
            cwd=cwd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=15,
        )
    return subprocess.run(
        [bin_path, *args],
        env=clean_env,
        cwd=cwd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=15,
    )


def load_antigravity_partition(ws_root):
    if not ws_root:
        return None
    resolved = os.path.abspath(ws_root)
    state_dir = state_store.resolve_state_dir(resolved)
    sessions_path = os.path.join(state_dir, "sessions.json")
    part = state_store.get_partition(sessions_path, "antigravity")
    if part:
        return part

    mirror_path = os.path.join(state_dir, "sessions.antigravity.json")
    mirror = state_store.read_json(mirror_path)
    if isinstance(mirror, dict):
        if isinstance(mirror.get("vendors"), dict) and isinstance(mirror["vendors"].get("antigravity"), dict):
            return mirror["vendors"]["antigravity"]
        return mirror
    return None


def build_registry_index(ws_root):
    by_id = {}
    part = load_antigravity_partition(ws_root)
    if not isinstance(part, dict):
        return None, by_id

    main_id = part.get("main_thread_id")
    modules = part.get("modules")
    if isinstance(modules, dict):
        for mod_key, mod in modules.items():
            if isinstance(mod, dict) and mod.get("session_id"):
                sid = mod["session_id"]
                by_id[sid] = {
                    "module_key": mod_key,
                    "title": mod.get("title") or f"[{mod_key}]",
                    "is_main": bool(mod.get("is_main") or sid == main_id or mod_key == "main"),
                    "memory_doc": mod.get("memory_doc"),
                    "tags": mod.get("tags") if isinstance(mod.get("tags"), list) else None,
                }
    sessions = part.get("sessions")
    if isinstance(sessions, list):
        for s in sessions:
            if isinstance(s, dict) and s.get("session_id") and s["session_id"] not in by_id:
                sid = s["session_id"]
                mem_docs = s.get("memory_docs")
                by_id[sid] = {
                    "module_key": s.get("module_key") or "unassigned",
                    "title": s.get("title") or f"Session {sid[:8]}",
                    "is_main": bool(s.get("is_main") or sid == main_id),
                    "memory_doc": mem_docs[0] if isinstance(mem_docs, list) and mem_docs else None,
                    "tags": s.get("tags") if isinstance(s.get("tags"), list) else None,
                }
    return part, by_id


def _merge_tags(annotations_tags, metadata_tags):
    combined = []
    for lst in (annotations_tags, metadata_tags):
        if not isinstance(lst, list):
            continue
        for item in lst:
            s = str(item).strip()
            if s and s not in combined:
                combined.append(s)
    return combined


def normalize_conversation_record(conv, registry_info=None):
    if not isinstance(conv, dict):
        return None
    metadata = conv.get("metadata") if isinstance(conv.get("metadata"), dict) else {}
    annotations = conv.get("annotations") if isinstance(conv.get("annotations"), dict) else {}
    state = conv.get("state") if isinstance(conv.get("state"), dict) else {}

    ann_title = str(annotations.get("title") or "").strip()
    summary = str(state.get("summary") or "").strip()
    sidebar_title = ann_title or summary or (registry_info.get("title") if registry_info else None) or f"Session {conv.get('id', '')}"

    out = {
        "id": conv.get("id"),
        "session_id": conv.get("id"),
        "title": ann_title or sidebar_title,
        "sidebar_title": sidebar_title,
        "summary": state.get("summary") or "",
        "run_state": state.get("runState"),
        "runState": state.get("runState"),
        "project_id": metadata.get("projectId"),
        "projectId": metadata.get("projectId"),
        "environment_id": metadata.get("environmentId"),
        "parent_conversation_id": metadata.get("parentConversationId"),
        "root_conversation_id": metadata.get("rootConversationId"),
        "tags": _merge_tags(annotations.get("tags"), metadata.get("tags")),
        "archived": bool(annotations.get("archived")),
        "pinned": bool(annotations.get("pinned")),
        "starred": bool(annotations.get("starred")),
        "conversation_group_id": annotations.get("conversationGroupId") or "",
        "create_time": metadata.get("createTime"),
        "update_time": state.get("updateTime"),
        "annotations": annotations,
        "metadata": metadata,
        "state": state,
    }
    if registry_info:
        out.update({
            "module_key": registry_info.get("module_key"),
            "is_main": registry_info.get("is_main"),
            "memory_doc": registry_info.get("memory_doc"),
            "registry_title": registry_info.get("title"),
        })
    return out


def _conversation_matches_workspace(conv, ws_root, known_ids, env_project_id):
    if conv.get("id") in known_ids:
        return True
    meta = conv.get("metadata") or {}
    norm_ws = normalize_path(ws_root)
    for key in ("workspace", "workspacePath", "workspace_path", "projectRoot", "project_root", "cwd"):
        if meta.get(key) and normalize_path(meta[key]) == norm_ws:
            return True
    if env_project_id and meta.get("projectId") == env_project_id and norm_ws == normalize_path(os.getcwd()):
        return True
    return False


def list_action(opts=None, deps=None):
    opts = dict(opts or {})
    deps = dict(deps or {})
    service = deps.get("service") or agy_service
    env = opts.get("env") if opts.get("env") is not None else os.environ
    config = service.get_service_config({"env": env})
    ws_root = os.path.abspath(opts["workspace"]) if opts.get("workspace") else None
    _, reg_by_id = build_registry_index(ws_root) if ws_root else (None, {})

    should_use_service = not opts.get("offline") and config.get("available")
    failure_reason = config.get("reason")

    if should_use_service:
        req_params = {}
        if opts.get("project_id"):
            req_params["projectId"] = opts["project_id"]
        elif not opts.get("all") and not ws_root and config.get("project_id"):
            req_params["projectId"] = config["project_id"]
        if opts.get("tags") is not None:
            req_params["tags"] = opts["tags"]
        if isinstance(opts.get("include_archived"), bool):
            req_params["includeArchived"] = opts["include_archived"]
        if opts.get("parent_id") is not None:
            req_params["parentConversationId"] = opts["parent_id"]
        if opts.get("page_size"):
            req_params["pageSize"] = opts["page_size"]
        if opts.get("page_token"):
            req_params["pageToken"] = opts["page_token"]

        res = service.list_conversations(req_params, {"env": env, "timeout_ms": opts.get("timeout_ms")})
        if res.get("ok"):
            conversations = res.get("conversations") or []
            if ws_root and not opts.get("all") and not opts.get("project_id"):
                disk_sessions = scan_agy_sessions(ws_root, opts.get("brain_path"), False, {"offline": True})
                known_ids = set(reg_by_id.keys())
                for ds in disk_sessions:
                    if ds.get("session_id"):
                        known_ids.add(ds["session_id"])
                conversations = [
                    c for c in conversations
                    if _conversation_matches_workspace(c, ws_root, known_ids, config.get("project_id"))
                ]
            normalized = [normalize_conversation_record(c, reg_by_id.get(c.get("id"))) for c in conversations]
            return {
                "ok": True,
                "source": "conversation_service",
                "available": True,
                "total": len(normalized),
                "conversations": normalized,
                "next_page_token": res.get("nextPageToken") or "",
            }
        failure_reason = res.get("reason") or "ListConversations failed"

    target_root = ws_root or os.path.abspath(".")
    disk_list = scan_agy_sessions(target_root, opts.get("brain_path"), True, {"offline": True, "env": env})
    raw_tags = opts.get("tags")
    if isinstance(raw_tags, list):
        req_tags = [str(t).strip() for t in raw_tags if str(t).strip()]
    elif isinstance(raw_tags, str):
        req_tags = [t.strip() for t in raw_tags.split(",") if t.strip()]
    else:
        req_tags = []

    mapped = []
    for item in disk_list:
        sid = item.get("session_id")
        reg_info = reg_by_id.get(sid)
        item_tags = item.get("tags") if isinstance(item.get("tags"), list) else (reg_info.get("tags") if reg_info and reg_info.get("tags") else [])
        entry = {
            "id": sid,
            "session_id": sid,
            "title": (reg_info.get("title") if reg_info else None) or item.get("title"),
            "sidebar_title": item.get("sidebar_title") or (reg_info.get("title") if reg_info else None) or item.get("title"),
            "summary": item.get("title"),
            "run_state": item.get("runState"),
            "runState": item.get("runState"),
            "project_id": item.get("project_id"),
            "projectId": item.get("project_id"),
            "tags": item_tags,
            "archived": False,
            "pinned": False,
            "starred": False,
            "create_time": item.get("created_at"),
            "update_time": item.get("last_active_at"),
            "log_path": item.get("log_path"),
        }
        if reg_info:
            entry.update({
                "module_key": reg_info.get("module_key"),
                "is_main": reg_info.get("is_main"),
                "memory_doc": reg_info.get("memory_doc"),
            })
        mapped.append(entry)

    if req_tags:
        mapped = [c for c in mapped if all(t in (c.get("tags") or []) for t in req_tags)]

    return {
        "ok": True,
        "source": "disk_fallback",
        "available": False,
        "reason": failure_reason or ("Offline mode requested" if opts.get("offline") else "ConversationService unavailable"),
        "total": len(mapped),
        "conversations": mapped,
        "next_page_token": "",
    }


def get_action(opts=None, deps=None):
    opts = dict(opts or {})
    deps = dict(deps or {})
    service = deps.get("service") or agy_service
    env = opts.get("env") if opts.get("env") is not None else os.environ
    config = service.get_service_config({"env": env})
    target_id = str(opts.get("id") or config.get("conversation_id") or "").strip()

    if not target_id:
        return {"ok": False, "code": "INVALID_ARGUMENT", "reason": "conversationId is required (--id <uuid>)"}

    ws_root = os.path.abspath(opts["workspace"]) if opts.get("workspace") else None
    _, reg_by_id = build_registry_index(ws_root) if ws_root else (None, {})
    reg_info = reg_by_id.get(target_id)

    if not opts.get("offline") and config.get("available"):
        res = service.get_conversation(target_id, {"env": env, "timeout_ms": opts.get("timeout_ms")})
        if res.get("ok") and res.get("conversation"):
            return {
                "ok": True,
                "source": "conversation_service",
                "available": True,
                "conversation": normalize_conversation_record(res["conversation"], reg_info),
            }
        if res.get("available"):
            return {
                "ok": False,
                "source": "conversation_service",
                "available": True,
                "status": res.get("status"),
                "code": res.get("code"),
                "reason": res.get("reason"),
            }

    brain_dir = os.path.abspath(opts["brain_path"]) if opts.get("brain_path") else os.path.join(os.path.expanduser("~"), ".gemini", "antigravity", "brain")
    log_file = os.path.join(brain_dir, target_id, ".system_generated", "logs", "transcript.jsonl")
    if not os.path.exists(log_file):
        log_file = os.path.join(brain_dir, target_id, ".system_generated", "logs", "transcript_full.jsonl")
    has_disk = os.path.exists(log_file)
    if not has_disk and not reg_info:
        return {
            "ok": False,
            "source": "disk_fallback",
            "available": False,
            "code": "NOT_FOUND",
            "reason": config.get("reason") or f"Conversation {target_id} not found locally and ConversationService is unavailable",
        }

    first_prompt = None
    last_active_at = None
    if has_disk:
        try:
            mtime = os.path.getmtime(log_file)
            last_active_at = datetime.fromtimestamp(mtime, tz=timezone.utc).isoformat().replace("+00:00", "Z")
            with open(log_file, "r", encoding="utf-8", errors="ignore") as fh:
                for line in fh:
                    if not line.strip():
                        continue
                    try:
                        parsed = json.loads(line)
                        if parsed.get("type") == "USER_INPUT" and parsed.get("content"):
                            import re
                            first_prompt = re.sub(r"<[^>]+>", "", str(parsed["content"])).strip()[:120]
                            break
                    except Exception:
                        pass
        except Exception:
            pass

    title = (reg_info.get("title") if reg_info else None) or first_prompt or f"Session {target_id}"
    conv = {
        "id": target_id,
        "session_id": target_id,
        "title": title,
        "sidebar_title": title,
        "summary": first_prompt or "",
        "run_state": None,
        "runState": None,
        "project_id": None,
        "tags": (reg_info.get("tags") if reg_info and reg_info.get("tags") else []),
        "update_time": last_active_at,
    }
    if reg_info:
        conv.update({
            "module_key": reg_info.get("module_key"),
            "is_main": reg_info.get("is_main"),
            "memory_doc": reg_info.get("memory_doc"),
        })

    return {
        "ok": True,
        "source": "disk_fallback",
        "available": False,
        "reason": config.get("reason") or ("Offline mode requested" if opts.get("offline") else "ConversationService unavailable"),
        "conversation": conv,
    }


def sync_workspace_state_annotations(workspace, conversation_id, module_key, annotations, conversation=None):
    ws_root = os.path.abspath(workspace)
    task_loop_dir = state_store.resolve_state_dir(ws_root)
    os.makedirs(task_loop_dir, exist_ok=True)

    sessions_path = os.path.join(task_loop_dir, "sessions.json")
    sessions_mirror_path = os.path.join(task_loop_dir, "sessions.antigravity.json")
    topics_path = os.path.join(task_loop_dir, "topics.json")
    topics_mirror_path = os.path.join(task_loop_dir, "topics.antigravity.json")

    part = state_store.get_partition(sessions_path, "antigravity")
    if not part:
        mirror = state_store.read_json(sessions_mirror_path)
        if isinstance(mirror, dict):
            if isinstance(mirror.get("vendors"), dict) and isinstance(mirror["vendors"].get("antigravity"), dict):
                part = mirror["vendors"]["antigravity"]
            else:
                part = mirror
    if not isinstance(part, dict):
        part = state_store.empty_partition("antigravity")

    modules = {k: dict(v) for k, v in (part.get("modules") or {}).items() if isinstance(v, dict)}
    sessions = [dict(s) for s in (part.get("sessions") or []) if isinstance(s, dict)]

    resolved_module_key = module_key or None
    if not resolved_module_key:
        for k, mod in modules.items():
            if mod.get("session_id") == conversation_id:
                resolved_module_key = k
                break

    conv_ann = (conversation.get("annotations") if isinstance(conversation, dict) else {}) or {}
    effective_title = annotations.get("title") if "title" in annotations else conv_ann.get("title")
    effective_tags = annotations.get("tags") if "tags" in annotations else conv_ann.get("tags")

    patch = {}
    if effective_title is not None:
        patch["title"] = effective_title
    if effective_tags is not None:
        patch["tags"] = effective_tags
    if "archived" in annotations:
        patch["archived"] = annotations["archived"]
    if "pinned" in annotations:
        patch["pinned"] = annotations["pinned"]
    if "starred" in annotations:
        patch["starred"] = annotations["starred"]
    if "conversationGroupId" in annotations:
        patch["conversation_group_id"] = annotations["conversationGroupId"]

    if resolved_module_key:
        existing_mod = modules.get(resolved_module_key)
        if not existing_mod:
            existing_mod = {
                "session_id": conversation_id,
                "vendor": "antigravity",
                "id_kind": "conversationId",
                "resumable": True,
                "physical_session": True,
                "lifecycle_status": state_store.SESSION_STATUS["BOUND"],
                "is_main": resolved_module_key == "main" or part.get("main_thread_id") == conversation_id,
                "title": effective_title or f"[{resolved_module_key}]",
                "tags": effective_tags if effective_tags is not None else [resolved_module_key, "topic"],
            }
        else:
            existing_mod = dict(existing_mod)
            if not existing_mod.get("session_id"):
                existing_mod["session_id"] = conversation_id
        existing_mod.update(patch)
        if effective_title is not None:
            existing_mod["summary"] = f"专题模块: {effective_title}"
        modules[resolved_module_key] = existing_mod

    matched_idx = next((i for i, s in enumerate(sessions) if s.get("session_id") == conversation_id), -1)
    if matched_idx == -1 and resolved_module_key:
        matched_idx = next((i for i, s in enumerate(sessions) if s.get("module_key") == resolved_module_key), -1)
    if matched_idx != -1:
        sessions[matched_idx].update(patch)
        if effective_title is not None:
            sessions[matched_idx]["summary"] = f"专题模块: {effective_title}"
    elif resolved_module_key:
        mod_entry = modules[resolved_module_key]
        item = {
            "session_id": conversation_id,
            "vendor": "antigravity",
            "id_kind": "conversationId",
            "resumable": True,
            "physical_session": True,
            "lifecycle_status": mod_entry.get("lifecycle_status") or state_store.SESSION_STATUS["BOUND"],
            "title": mod_entry.get("title"),
            "is_main": bool(mod_entry.get("is_main")),
            "module_key": resolved_module_key,
            "summary": mod_entry.get("summary") or f"专题模块: {mod_entry.get('title')}",
            "memory_docs": [mod_entry["memory_doc"]] if mod_entry.get("memory_doc") else [],
        }
        item.update(patch)
        sessions.append(item)

    main_thread_id = part.get("main_thread_id") or (conversation_id if resolved_module_key == "main" else None)
    partition_data = {
        "main_thread_id": main_thread_id,
        "modules": modules,
        "sessions": sessions,
    }
    written_sessions_doc = state_store.write_partition(sessions_path, "antigravity", partition_data, {"kind": "sessions"})
    mirror_doc = {
        "schema_version": 3,
        "vendor": "antigravity",
        "updated_at": _now_iso(),
        "main_thread_id": main_thread_id,
        "modules": modules,
        "sessions": sessions,
    }
    state_store.atomic_write_json(sessions_mirror_path, mirror_doc)

    existing_topics_part = state_store.get_partition(topics_path, "antigravity") or state_store.empty_topics_partition("antigravity")
    topics = [dict(t) for t in (existing_topics_part.get("topics") or []) if isinstance(t, dict)]

    topic_idx = next(
        (i for i, t in enumerate(topics) if (resolved_module_key and t.get("topic_key") == resolved_module_key) or t.get("session_id") == conversation_id),
        -1,
    )
    topic_patch = {}
    if effective_title is not None:
        topic_patch["name"] = effective_title
    if effective_tags is not None:
        topic_patch["tags"] = effective_tags
    if "archived" in annotations:
        topic_patch["archived"] = annotations["archived"]
    if "pinned" in annotations:
        topic_patch["pinned"] = annotations["pinned"]
    if "starred" in annotations:
        topic_patch["starred"] = annotations["starred"]
    if "conversationGroupId" in annotations:
        topic_patch["conversation_group_id"] = annotations["conversationGroupId"]

    if topic_idx != -1:
        topics[topic_idx].update(topic_patch)
    elif resolved_module_key:
        mod_entry = modules[resolved_module_key]
        topic_entry = {
            "topic_key": resolved_module_key,
            "name": mod_entry.get("title"),
            "session_id": conversation_id,
            "vendor": "antigravity",
            "resumable": True,
            "lifecycle_status": mod_entry.get("lifecycle_status") or state_store.SESSION_STATUS["BOUND"],
            "is_main": bool(mod_entry.get("is_main")),
            "id_kind": "conversationId",
            "tags": mod_entry.get("tags") or [resolved_module_key, "topic"],
            "memory_doc": mod_entry.get("memory_doc"),
        }
        topic_entry.update(topic_patch)
        topics.append(topic_entry)

    state_store.write_partition(topics_path, "antigravity", {"topics": topics}, {"kind": "topics"})
    synced_files = [sessions_path, sessions_mirror_path, topics_path]

    if os.path.exists(topics_mirror_path):
        state_store.atomic_write_json(topics_mirror_path, {
            "schema_version": 3,
            "vendor": "antigravity",
            "updated_at": _now_iso(),
            "topics": topics,
        })
        synced_files.append(topics_mirror_path)

    return {
        "module_key": resolved_module_key,
        "revision": written_sessions_doc.get("revision"),
        "synced_files": [f.replace("\\", "/") for f in synced_files],
    }


def create_action(opts=None, deps=None):
    opts = dict(opts or {})
    deps = dict(deps or {})
    service = deps.get("service") or agy_service
    env = opts.get("env") if opts.get("env") is not None else os.environ
    res = service.create_conversation({
        "title": opts.get("title"),
        "prompt": opts.get("prompt"),
        "projectId": opts.get("project_id"),
        "environmentId": opts.get("environment_id"),
        "tags": opts.get("tags"),
        "model": opts.get("model"),
    }, {"env": env, "timeout_ms": opts.get("timeout_ms")})
    if not res.get("ok"):
        return res
    return {
        "ok": True,
        "source": "conversation_service",
        "available": True,
        "conversation_id": res.get("conversation_id"),
        "conversation": normalize_conversation_record(res.get("conversation")),
    }


def update_action(opts=None, require_title=False, deps=None):
    opts = dict(opts or {})
    deps = dict(deps or {})
    service = deps.get("service") or agy_service
    env = opts.get("env") if opts.get("env") is not None else os.environ
    config = service.get_service_config({"env": env})
    target_id = str(opts.get("id") or config.get("conversation_id") or "").strip()

    if not target_id:
        return {"ok": False, "code": "INVALID_ARGUMENT", "reason": "conversationId is required (--id <uuid>)"}
    if require_title and not str(opts.get("title") or "").strip():
        return {"ok": False, "code": "INVALID_ARGUMENT", "reason": "--title is required for rename"}

    annotations = {}
    if opts.get("title") is not None:
        annotations["title"] = str(opts["title"])
    if isinstance(opts.get("archived"), bool):
        annotations["archived"] = opts["archived"]
    if isinstance(opts.get("pinned"), bool):
        annotations["pinned"] = opts["pinned"]
    if isinstance(opts.get("starred"), bool):
        annotations["starred"] = opts["starred"]
    if opts.get("tags") is not None:
        raw_tags = opts["tags"]
        annotations["tags"] = (
            [str(t).strip() for t in raw_tags if str(t).strip()]
            if isinstance(raw_tags, list)
            else [t.strip() for t in str(raw_tags).split(",") if t.strip()]
        )
    if opts.get("group_id") is not None:
        annotations["conversationGroupId"] = str(opts["group_id"])

    if not annotations:
        return {
            "ok": False,
            "code": "INVALID_ARGUMENT",
            "reason": "At least one annotation (--title, --pinned, --starred, --archived, --tags, --group-id) is required",
        }

    res = service.update_conversation(target_id, annotations, {"env": env, "timeout_ms": opts.get("timeout_ms")})
    if not res.get("ok"):
        return res

    sync_result = None
    if opts.get("workspace"):
        sync_result = sync_workspace_state_annotations(
            opts["workspace"],
            target_id,
            opts.get("module"),
            annotations,
            res.get("conversation"),
        )

    out = {
        "ok": True,
        "source": "conversation_service",
        "available": True,
        "conversation_id": target_id,
        "annotations": annotations,
        "conversation": normalize_conversation_record(res.get("conversation")),
    }
    if sync_result is not None:
        out["workspace_sync"] = sync_result
    return out


def delete_action(opts=None, deps=None):
    opts = dict(opts or {})
    deps = dict(deps or {})
    service = deps.get("service") or agy_service
    env = opts.get("env") if opts.get("env") is not None else os.environ
    target_id = str(opts.get("id") or "").strip()
    if not target_id:
        return {"ok": False, "code": "INVALID_ARGUMENT", "reason": "--id <uuid> is required for delete"}
    return service.delete_conversation(target_id, {"env": env, "timeout_ms": opts.get("timeout_ms")})


def _extract_returned_conversation_id(receipt):
    if not isinstance(receipt, dict):
        return None
    resp = receipt.get("response") if isinstance(receipt.get("response"), dict) else {}
    for container in (
        resp.get("sendMessage"),
        resp.get("newConversation"),
        receipt.get("sendMessage"),
        receipt,
    ):
        if isinstance(container, dict):
            val = container.get("conversationId") or container.get("recipientId") or container.get("id")
            if val:
                return val
    return None


def cross_send_action(opts=None, deps=None):
    opts = dict(opts or {})
    deps = dict(deps or {})
    service = deps.get("service") or agy_service
    env = opts.get("env") if opts.get("env") is not None else os.environ
    message = "" if opts.get("message") is None else str(opts["message"])
    if not message.strip():
        return {"ok": False, "code": "INVALID_ARGUMENT", "reason": "--message is required for cross-send"}

    target_workspace = os.path.abspath(opts["target_workspace"]) if opts.get("target_workspace") else None
    module_key = opts.get("module")
    target_id = str(opts.get("target_id") or "").strip()

    if not target_id and target_workspace:
        if not module_key:
            return {"ok": False, "code": "INVALID_ARGUMENT", "reason": "--module <key> is required when using --target-workspace"}
        part = load_antigravity_partition(target_workspace)
        if isinstance(part, dict):
            mod = (part.get("modules") or {}).get(module_key)
            if isinstance(mod, dict) and mod.get("session_id"):
                target_id = str(mod["session_id"]).strip()
            elif module_key == "main" and part.get("main_thread_id"):
                target_id = str(part["main_thread_id"]).strip()
    elif not target_id and not target_workspace:
        return {"ok": False, "code": "INVALID_ARGUMENT", "reason": "Either --target-id or (--target-workspace + --module) is required"}

    if not target_id:
        if opts.get("create_if_missing"):
            if not opts.get("target_project_id"):
                return {
                    "ok": False,
                    "code": "INVALID_ARGUMENT",
                    "reason": "--target-project-id is required when --create-if-missing is set",
                }
            create_title = opts.get("title") or (f"[{module_key}] Cross-project session" if module_key else "Cross-project session")
            create_res = service.create_conversation({
                "projectId": opts["target_project_id"],
                "environmentId": opts.get("environment_id"),
                "title": create_title,
                "prompt": message,
                "model": opts.get("model"),
                "tags": opts.get("tags"),
            }, {"env": env, "timeout_ms": opts.get("timeout_ms")})
            if not create_res.get("ok"):
                return {"ok": False, "action": "create_if_missing_failed", **create_res}
            return {
                "ok": True,
                "action": "created",
                "created": True,
                "transport": "conversation_service",
                "target_id": create_res.get("conversation_id"),
                "target_project_id": opts["target_project_id"],
                "target_workspace": target_workspace,
                "module_key": module_key,
                "title": create_title,
                "sanitized_env_keys": list(GOTCHA_002_SANITIZED_KEYS),
                "conversation": normalize_conversation_record(create_res.get("conversation")),
                "receipt": create_res.get("data"),
            }
        return {
            "ok": False,
            "code": "TARGET_NOT_FOUND",
            "reason": f'Target session_id not found in {target_workspace} for module "{module_key}"' if target_workspace else "Target session_id is missing",
        }

    bin_path = opts.get("agentapi_path") or find_agentapi_binary(env)
    if not bin_path:
        return {"ok": False, "code": "TL_PROVIDER_CLI_MISSING", "reason": "agentapi binary not found"}

    clean_env = sanitize_cross_project_env(env)
    args = ["send-message"]
    if opts.get("title"):
        args.append(f"--title={opts['title']}")
    args.extend([target_id, message])

    cwd = target_workspace if (target_workspace and os.path.exists(target_workspace)) else os.getcwd()
    invoker = deps.get("invoke_agentapi") or invoke_agentapi_send_message
    try:
        res = invoker(bin_path, args, clean_env, cwd)
    except Exception as err:
        return {
            "ok": False,
            "code": "AGENTAPI_EXEC_ERROR",
            "reason": str(err),
            "target_id": target_id,
            "sanitized_env_keys": list(GOTCHA_002_SANITIZED_KEYS),
        }

    if res.returncode != 0:
        err_text = (res.stderr or "").strip() or (res.stdout or "").strip() or f"exit code {res.returncode}"
        return {
            "ok": False,
            "code": "AGENTAPI_FAILED",
            "status": res.returncode,
            "reason": err_text,
            "target_id": target_id,
            "sanitized_env_keys": list(GOTCHA_002_SANITIZED_KEYS),
        }

    raw_out = (res.stdout or "").strip()
    parsed_receipt = None
    if raw_out:
        try:
            parsed_receipt = json.loads(raw_out)
        except Exception:
            parsed_receipt = raw_out

    returned_id = _extract_returned_conversation_id(parsed_receipt)
    if returned_id and returned_id != target_id:
        return {
            "ok": False,
            "code": "CONVERSATION_ID_MISMATCH",
            "reason": f"GOTCHA-002 verification failed: returned conversationId ({returned_id}) !== target_id ({target_id})",
            "target_id": target_id,
            "returned_conversation_id": returned_id,
            "sanitized_env_keys": list(GOTCHA_002_SANITIZED_KEYS),
            "receipt": parsed_receipt,
        }

    return {
        "ok": True,
        "action": "sent",
        "created": False,
        "transport": "agentapi",
        "target_id": target_id,
        "returned_conversation_id": returned_id or target_id,
        "target_workspace": target_workspace,
        "module_key": module_key,
        "title": opts.get("title"),
        "sanitized_env_keys": list(GOTCHA_002_SANITIZED_KEYS),
        "receipt": parsed_receipt,
    }


def _parse_bool(val):
    if val is None:
        return True
    s = str(val).strip().lower()
    if s in ("true", "1", "yes"):
        return True
    if s in ("false", "0", "no"):
        return False
    return True


def parse_cli_args(argv):
    args = list(argv or [])
    opts = {}
    command = None
    i = 0
    while i < len(args):
        tok = args[i]
        if command is None and not tok.startswith("-"):
            command = tok
            i += 1
            continue
        if tok in ("-h", "--help"):
            opts["help"] = True
            i += 1
            continue

        if "=" in tok and tok.startswith("-"):
            flag, inline_val = tok.split("=", 1)
        else:
            flag, inline_val = tok, None

        def next_val():
            nonlocal i
            if inline_val is not None:
                return inline_val
            if i + 1 < len(args):
                i += 1
                return args[i]
            return None

        if flag == "--id":
            opts["id"] = next_val()
        elif flag == "--project-id":
            opts["project_id"] = next_val()
        elif flag == "--target-project-id":
            opts["target_project_id"] = next_val()
        elif flag == "--environment-id":
            opts["environment_id"] = next_val()
        elif flag in ("--workspace", "--root"):
            opts["workspace"] = next_val()
        elif flag == "--target-workspace":
            opts["target_workspace"] = next_val()
        elif flag == "--target-id":
            opts["target_id"] = next_val()
        elif flag == "--module":
            opts["module"] = next_val()
        elif flag == "--title":
            opts["title"] = next_val()
        elif flag == "--prompt":
            opts["prompt"] = next_val()
        elif flag == "--message":
            opts["message"] = next_val()
        elif flag == "--model":
            opts["model"] = next_val()
        elif flag == "--tags":
            opts["tags"] = next_val()
        elif flag == "--parent-id":
            opts["parent_id"] = next_val()
        elif flag == "--page-size":
            val = next_val()
            opts["page_size"] = int(val) if val else None
        elif flag == "--page-token":
            opts["page_token"] = next_val()
        elif flag in ("--group-id", "--conversation-group-id"):
            opts["group_id"] = next_val()
        elif flag == "--brain-path":
            opts["brain_path"] = next_val()
        elif flag == "--all":
            opts["all"] = True
        elif flag == "--include-archived":
            opts["include_archived"] = True
        elif flag == "--offline":
            opts["offline"] = True
        elif flag == "--create-if-missing":
            opts["create_if_missing"] = True
        elif flag == "--pin":
            opts["pinned"] = True
        elif flag == "--unpin":
            opts["pinned"] = False
        elif flag == "--pinned":
            if inline_val is not None:
                opts["pinned"] = _parse_bool(inline_val)
            elif i + 1 < len(args) and not args[i + 1].startswith("-"):
                i += 1
                opts["pinned"] = _parse_bool(args[i])
            else:
                opts["pinned"] = True
        elif flag == "--star":
            opts["starred"] = True
        elif flag == "--unstar":
            opts["starred"] = False
        elif flag == "--starred":
            if inline_val is not None:
                opts["starred"] = _parse_bool(inline_val)
            elif i + 1 < len(args) and not args[i + 1].startswith("-"):
                i += 1
                opts["starred"] = _parse_bool(args[i])
            else:
                opts["starred"] = True
        elif flag == "--archive":
            opts["archived"] = True
        elif flag == "--unarchive":
            opts["archived"] = False
        elif flag == "--archived":
            if inline_val is not None:
                opts["archived"] = _parse_bool(inline_val)
            elif i + 1 < len(args) and not args[i + 1].startswith("-"):
                i += 1
                opts["archived"] = _parse_bool(args[i])
            else:
                opts["archived"] = True
        elif flag == "--json":
            opts["json"] = True
        elif not tok.startswith("-") and command == "get" and "id" not in opts:
            opts["id"] = tok
        i += 1

    return command, opts


def print_help():
    print("\n".join([
        "Usage: python scripts/manage_agy_conversation.py <command> [options]",
        "",
        "Commands:",
        "  list        List conversations via ConversationService (or fallback to disk scan)",
        "  get         Get conversation details, annotations, and state.runState",
        "  create      Create a new conversation via CreateConversation",
        "  rename      Rename sidebar title via UpdateConversation (and sync workspace state)",
        "  update      Update annotations (title/pinned/starred/archived/tags/group-id)",
        "  delete      Permanently delete a conversation via DeleteConversation",
        "  cross-send  Send cross-project message via sanitized agentapi (or create-if-missing)",
    ]))


def main():
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8")
        except Exception:
            pass
    command, opts = parse_cli_args(sys.argv[1:])
    if opts.get("help") or not command:
        print_help()
        sys.exit(0 if opts.get("help") else 1)

    if command == "list":
        result = list_action(opts)
    elif command == "get":
        result = get_action(opts)
    elif command == "create":
        result = create_action(opts)
    elif command == "rename":
        result = update_action(opts, require_title=True)
    elif command == "update":
        result = update_action(opts, require_title=False)
    elif command == "delete":
        result = delete_action(opts)
    elif command == "cross-send":
        result = cross_send_action(opts)
    else:
        result = {"ok": False, "code": "UNKNOWN_COMMAND", "reason": f"Unknown command: {command}"}

    print(json.dumps(result, ensure_ascii=False, indent=2))
    sys.exit(0 if result and result.get("ok") else 1)


if __name__ == "__main__":
    main()
