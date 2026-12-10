#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Antigravity (AGY) Project Session Provider
Scans ~/.gemini/antigravity/brain for sessions matching the specified project root,
extracting recent activities, touched files, and candidate functional tags.
"""

import sys
import os
import json
import re
from pathlib import Path
from datetime import datetime, timezone

try:
    from . import agy_conversation_service as agy_service
except ImportError:
    _providers_dir = str(Path(__file__).resolve().parent)
    if _providers_dir not in sys.path:
        sys.path.insert(0, _providers_dir)
    import agy_conversation_service as agy_service


def normalize_path(path_str: str) -> str:
    if not path_str:
        return ""
    return str(Path(path_str).resolve()).replace("\\", "/").rstrip("/").lower()


def _merge_tags(annotations_tags, metadata_tags):
    merged = []
    for lst in (annotations_tags, metadata_tags):
        if not isinstance(lst, list):
            continue
        for item in lst:
            val = str(item).strip()
            if val and val not in merged:
                merged.append(val)
    return merged


def _build_service_metadata(conv: dict) -> dict:
    metadata = conv.get("metadata") if isinstance(conv.get("metadata"), dict) else {}
    annotations = conv.get("annotations") if isinstance(conv.get("annotations"), dict) else {}
    state = conv.get("state") if isinstance(conv.get("state"), dict) else {}
    ann_title = str(annotations.get("title") or "").strip()
    summary = str(state.get("summary") or "").strip()
    return {
        "runState": state.get("runState"),
        "sidebar_title": ann_title or summary or None,
        "annotations_title": ann_title or None,
        "project_id": metadata.get("projectId"),
        "tags": _merge_tags(annotations.get("tags"), metadata.get("tags")),
        "archived": bool(annotations.get("archived")),
        "create_time": metadata.get("createTime") or "",
        "update_time": state.get("updateTime") or "",
    }


def _conversation_matches_root(conv: dict, project_root: str, expected_project_id: str = None) -> bool:
    metadata = conv.get("metadata") if isinstance(conv.get("metadata"), dict) else {}
    for key in ("workspace", "workspacePath", "workspace_path", "projectRoot", "project_root", "cwd"):
        if metadata.get(key) and normalize_path(metadata[key]) == project_root:
            return True
    if expected_project_id and metadata.get("projectId") == expected_project_id:
        return True
    return False


def _enrich_with_conversation_service(sessions: list, project_root_str: str, project_root: str, options: dict = None) -> list:
    opts = options if isinstance(options, dict) else {}
    env = opts.get("env") if opts.get("env") is not None else os.environ
    service = opts.get("service_client") or opts.get("serviceClient") or agy_service
    config = service.get_service_config({"env": env})
    if not config.get("available"):
        return sessions

    conv_by_id = {}
    try:
        list_params = {
            "includeArchived": bool(opts.get("include_archived") or opts.get("includeArchived")),
            "pageSize": 100,
        }
        if opts.get("project_id") or opts.get("projectId"):
            list_params["projectId"] = opts.get("project_id") or opts.get("projectId")
        list_res = service.list_conversations(list_params, {"env": env, "timeout_ms": opts.get("timeout_ms") or 2000})
        if list_res and list_res.get("ok") and isinstance(list_res.get("conversations"), list):
            for conv in list_res["conversations"]:
                if isinstance(conv, dict) and conv.get("id"):
                    conv_by_id[conv["id"]] = conv
    except Exception:
        return sessions

    for session_data in sessions:
        sid = session_data.get("session_id")
        conv = conv_by_id.get(sid)
        if not conv and len(sessions) <= 20 and opts.get("fetch_missing_details", True) is not False:
            try:
                get_res = service.get_conversation(sid, {"env": env, "timeout_ms": opts.get("timeout_ms") or 1500})
                if get_res and get_res.get("ok") and isinstance(get_res.get("conversation"), dict):
                    conv = get_res["conversation"]
            except Exception:
                pass
        if not conv:
            continue

        svc_meta = _build_service_metadata(conv)
        session_data["runState"] = svc_meta["runState"]
        session_data["sidebar_title"] = svc_meta["sidebar_title"] or session_data["title"]
        session_data["project_id"] = svc_meta["project_id"]
        session_data["tags"] = svc_meta["tags"]
        if svc_meta["annotations_title"]:
            session_data["title"] = svc_meta["annotations_title"]
        if svc_meta["archived"]:
            session_data["is_active"] = False
        elif svc_meta["runState"] == "RUN_STATE_RUNNING":
            session_data["is_active"] = True

    is_cwd = normalize_path(project_root_str) == normalize_path(os.getcwd())
    expected_project_id = opts.get("project_id") or opts.get("projectId") or (config.get("project_id") if is_cwd else None)
    existing_ids = {s.get("session_id") for s in sessions}
    agents_md = Path(project_root_str) / "AGENTS.md"
    rule_files = [str(agents_md.resolve()).replace("\\", "/")] if agents_md.is_file() else []

    for conv in conv_by_id.values():
        cid = conv.get("id")
        if not cid or cid in existing_ids:
            continue
        if not _conversation_matches_root(conv, project_root, expected_project_id):
            continue
        svc_meta = _build_service_metadata(conv)
        title = svc_meta["sidebar_title"] or f"Session {cid}"
        sessions.append({
            "vendor": "antigravity",
            "session_id": cid,
            "title": title,
            "sidebar_title": title,
            "runState": svc_meta["runState"],
            "project_id": svc_meta["project_id"],
            "tags": svc_meta["tags"],
            "project_root": project_root,
            "is_active": not svc_meta["archived"],
            "created_at": svc_meta["create_time"],
            "last_active_at": svc_meta["update_time"] or svc_meta["create_time"],
            "log_path": None,
            "rule_files": rule_files,
        })

    sessions.sort(key=lambda s: s.get("last_active_at") or "", reverse=True)
    return sessions


def scan_agy_sessions(project_root_str: str = ".", custom_brain_path: str = None, inspect_activity: bool = True, options: dict = None) -> list:
    opts = options if isinstance(options, dict) else {}
    is_offline = bool(custom_brain_path or opts.get("offline"))
    project_root = normalize_path(project_root_str)
    raw_norm = str(project_root_str).replace("\\", "/").rstrip("/").lower()
    match_targets = [project_root, project_root.replace(":", "%3a")]
    if raw_norm and raw_norm != project_root:
        match_targets.extend([raw_norm, raw_norm.replace(":", "%3a")])

    if custom_brain_path:
        brain_dir = Path(custom_brain_path)
    else:
        brain_dir = Path.home() / ".gemini" / "antigravity" / "brain"

    sessions = []
    if brain_dir.is_dir():
        for entry in brain_dir.iterdir():
            if not entry.is_dir():
                continue
            conv_id = entry.name

            # Check transcript log
            log_file = entry / ".system_generated" / "logs" / "transcript.jsonl"
            if not log_file.is_file():
                log_file = entry / ".system_generated" / "logs" / "transcript_full.jsonl"
                if not log_file.is_file():
                    continue

            try:
                stat = log_file.stat()
                last_modified = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat()
                created = datetime.fromtimestamp(stat.st_ctime, tz=timezone.utc).isoformat()
            except Exception:
                last_modified = ""
                created = ""

            is_match = False
            title = f"Session {conv_id}"
            user_prompts = []
            touched_files = set()

            try:
                with open(log_file, "r", encoding="utf-8", errors="ignore") as f:
                    for line_str in f:
                        try:
                            record = json.loads(line_str)
                        except Exception:
                            sys.stderr.write(f"[agy-provider] schema mismatch in {conv_id}: malformed json line: {line_str[:80]}\n")
                            continue

                        if not isinstance(record, dict):
                            sys.stderr.write(f"[agy-provider] schema mismatch in {conv_id}: line record is not a dict\n")
                            continue

                        line_lower = line_str.lower()
                        if not is_match and any(t in line_lower for t in match_targets):
                            is_match = True

                        # Extract user input prompts
                        if record.get("type") == "USER_INPUT" and record.get("content"):
                            raw_content = str(record["content"])
                            clean_content = re.sub(r'<[^>]+>', '', raw_content)
                            clean_content = clean_content.replace("\\n", " ").replace('\\"', '"').strip()
                            if clean_content and clean_content not in user_prompts:
                                user_prompts.append(clean_content[:150])

                        # Extract touched files from tool calls if inspect_activity enabled
                        if inspect_activity:
                            file_matches = re.findall(r'"(?:AbsolutePath|TargetFile|SearchPath)"\s*:\s*"([^"]+)"', line_str)
                            for fm in file_matches:
                                clean_fm = fm.replace('\\\\', '/').replace('\\', '/')
                                norm_fm = normalize_path(fm)
                                if norm_fm.startswith(project_root):
                                    rel_path = norm_fm[len(project_root):].lstrip('/')
                                    if rel_path:
                                        touched_files.add(rel_path)
                                elif clean_fm.lower().startswith(project_root):
                                    rel_path = clean_fm[len(project_root):].lstrip('/')
                                    if rel_path:
                                        touched_files.add(rel_path)
                                elif raw_norm and clean_fm.lower().startswith(raw_norm):
                                    rel_path = clean_fm[len(raw_norm):].lstrip('/')
                                    if rel_path:
                                        touched_files.add(rel_path)
                                elif not clean_fm.startswith(('http://', 'https://')):
                                    touched_files.add(clean_fm.split('/')[-1])
            except Exception as e:
                sys.stderr.write(f"[agy-provider] schema mismatch in {conv_id}: unreadable file {log_file}: {e}\n")

            if is_match:
                if user_prompts:
                    title = user_prompts[0]
                    if len(title) > 60:
                        title = title[:57] + "..."

                agents_md = Path(project_root_str) / "AGENTS.md"
                rule_files = [str(agents_md.resolve()).replace("\\", "/")] if agents_md.is_file() else []

                session_data = {
                    "vendor": "antigravity",
                    "session_id": conv_id,
                    "title": title,
                    "project_root": project_root,
                    "is_active": True,
                    "created_at": created,
                    "last_active_at": last_modified,
                    "log_path": str(log_file.resolve()).replace("\\", "/"),
                    "rule_files": rule_files
                }

                if inspect_activity:
                    session_data["recent_prompts"] = user_prompts[-5:] if len(user_prompts) > 5 else user_prompts
                    session_data["recent_touched_files"] = sorted(list(touched_files))[:15]

                sessions.append(session_data)

    # Sort by last_active_at descending
    sessions.sort(key=lambda s: s["last_active_at"], reverse=True)

    if not is_offline:
        return _enrich_with_conversation_service(sessions, project_root_str, project_root, opts)
    return sessions


def main():
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8")
        except Exception:
            pass
    args = sys.argv[1:]
    project_root = "."
    inspect = False
    offline = False
    project_id = None
    i = 0
    while i < len(args):
        tok = args[i]
        if tok in ("--inspect", "-i"):
            inspect = True
        elif tok == "--offline":
            offline = True
        elif tok == "--project-id" and i + 1 < len(args):
            i += 1
            project_id = args[i]
        elif not tok.startswith("-") and project_root == ".":
            project_root = tok
        i += 1
    sessions = scan_agy_sessions(
        project_root,
        inspect_activity=inspect,
        options={"offline": offline, "project_id": project_id},
    )
    print(json.dumps(sessions, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
