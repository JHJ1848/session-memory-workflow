#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Rebuild one registered Codex thread without requiring Node.js."""

import json
import os
import re
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import task_loop_state as state_store


UUID = re.compile(r"^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$", re.IGNORECASE)
MAX_META_BYTES = 256 * 1024


class RebuildError(RuntimeError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def fail(code, message):
    raise RebuildError(code, message)


def option(options, camel, snake=None, default=None):
    for key in (camel, snake):
        if key and key in options:
            return options[key]
    return default


def has_option(options, camel, snake=None):
    return camel in options or (snake is not None and snake in options)


def inside(directory, file_path):
    try:
        relative = os.path.relpath(file_path, directory)
    except ValueError:
        return False
    return relative not in ("", ".", "..") and not relative.startswith(".." + os.sep) and not os.path.isabs(relative)


def same_path(left, right):
    return os.path.normcase(os.path.normpath(left)) == os.path.normcase(os.path.normpath(right))


def strict_inside(directory, file_path):
    try:
        common = os.path.commonpath([os.path.normcase(directory), os.path.normcase(file_path)])
    except ValueError:
        return False
    return same_path(common, directory) and not same_path(directory, file_path)


def read_document(file_path, optional=False):
    if optional and not os.path.exists(file_path):
        return None
    with open(file_path, "r", encoding="utf-8") as handle:
        document = json.load(handle)
    if not isinstance(document, dict):
        fail("TL_REBUILD_INVALID_STATE", f"Expected a JSON object: {file_path}")
    return document


def state_files(root):
    directory = state_store.resolve_state_dir(root)
    return {
        "sessions": os.path.join(directory, "sessions.json"),
        "topics": os.path.join(directory, "topics.json"),
        "sessionMirror": os.path.join(directory, "sessions.codex.json"),
        "topicMirror": os.path.join(directory, "topics.codex.json"),
    }


def nested_thread_evidence(meta):
    return bool(
        meta.get("parent_thread_id") or meta.get("parentThreadId") or
        meta.get("parent_session_id") or meta.get("parentSessionId") or
        meta.get("is_subagent") or meta.get("isSubagent") or
        (meta.get("thread_source") and meta.get("thread_source") not in ("user", "agent_created_thread")) or
        (meta.get("threadSource") and meta.get("threadSource") not in ("user", "agent_created_thread"))
    )


def read_top_level_meta(transcript, session_id):
    with open(transcript, "rb") as handle:
        content = handle.read(MAX_META_BYTES)
    newline = content.find(b"\n")
    if newline < 0:
        return None
    try:
        first_line = json.loads(content[:newline].decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None
    meta = first_line.get("payload") if isinstance(first_line, dict) else None
    if not isinstance(meta, dict) or first_line.get("type") != "session_meta":
        return None
    if not (meta.get("session_id") or meta.get("id")):
        return None
    if ((session_id and meta.get("session_id") and meta.get("session_id") != session_id) or
            (session_id and meta.get("id") and meta.get("id") != session_id) or
            nested_thread_evidence(meta) or
            meta.get("thread_source") not in ("user", "agent_created_thread")):
        return None
    return meta


def shared_worktree_root(root):
    git_file = os.path.join(root, ".git")
    if not os.path.isfile(git_file):
        return None
    with open(git_file, "r", encoding="utf-8") as handle:
        marker = handle.read().strip()
    if not marker.startswith("gitdir: "):
        return None
    admin = os.path.abspath(os.path.join(root, marker[8:].strip()))
    with open(os.path.join(admin, "commondir"), "r", encoding="utf-8") as handle:
        common = os.path.abspath(os.path.join(admin, handle.read().strip()))
    if (os.path.basename(common) != ".git" or not os.path.isdir(common) or
            os.path.basename(os.path.dirname(admin)) != "worktrees" or
            not same_path(os.path.dirname(os.path.dirname(admin)), common)):
        return None
    with open(os.path.join(admin, "gitdir"), "r", encoding="utf-8") as handle:
        back_reference = handle.read().strip()
    if not same_path(os.path.realpath(os.path.join(admin, back_reference)), os.path.realpath(git_file)):
        return None
    return os.path.dirname(common)


def allow_missing_worktree(options):
    value = option(options, "allowMissingWorktree", "allow_missing_worktree", False)
    return value is True or value == "true"


def inspect_target(options):
    workspace = option(options, "workspace")
    if not workspace:
        fail("TL_REBUILD_ARGUMENTS", "workspace is required")
    root = os.path.realpath(workspace)
    files = state_files(root)
    if not os.path.exists(files["sessions"]) or not inside(root, os.path.realpath(files["sessions"])):
        fail("TL_REBUILD_PROJECT", "The selected project needs its own .agents/session-memory-workflow/sessions.json (or legacy .agents/task-loop/sessions.json)")
    for file_path in files.values():
        if os.path.exists(file_path) and (not inside(root, os.path.realpath(file_path)) or not os.path.isfile(file_path)):
            fail("TL_REBUILD_PROJECT", "State files must be regular files in the selected project")

    module_key = option(options, "module")
    memory_doc = option(options, "memoryDoc", "memory_doc")
    if (not memory_doc or os.path.isabs(memory_doc) or "\\" in memory_doc or
            ".." in memory_doc.split("/")):
        fail("TL_REBUILD_MEMORY", "memory-doc must be a project-relative path")
    memory_file = os.path.abspath(os.path.join(root, memory_doc))
    memory_root = os.path.join(root, "docs") if module_key == "main" else os.path.join(root, "docs", "memory")
    if (not inside(memory_root, memory_file) or not os.path.isfile(memory_file) or
            not inside(memory_root, os.path.realpath(memory_file)) or
            (module_key == "main" and memory_doc != "docs/MEMORY.md") or
            (module_key != "main" and os.path.basename(memory_file) != module_key + ".md")):
        fail("TL_REBUILD_MEMORY", "The memory document does not belong to the selected project/module")

    codex_home = option(options, "codexHome", "codex_home") or os.environ.get("CODEX_HOME") or os.path.join(os.path.expanduser("~"), ".codex")
    codex_home = os.path.realpath(codex_home)
    sessions_root = os.path.realpath(os.path.join(codex_home, "sessions"))
    transcript_option = option(options, "oldSessionPath", "old_session_path")
    if not transcript_option or not os.path.exists(transcript_option):
        fail("TL_REBUILD_TRANSCRIPT", "old-session-path must be a physical JSONL file inside Codex sessions")
    transcript = os.path.realpath(transcript_option)
    if not inside(sessions_root, transcript) or os.path.splitext(transcript)[1] != ".jsonl" or not os.path.isfile(transcript):
        fail("TL_REBUILD_TRANSCRIPT", "old-session-path must be a physical JSONL file inside Codex sessions")

    meta = read_top_level_meta(transcript, None)
    if not meta:
        fail("TL_REBUILD_OLD_ID", "Physical session_meta has no formal threadId")
    old_id = meta.get("id") or meta.get("session_id")
    if not isinstance(old_id, str) or not UUID.fullmatch(old_id):
        fail("TL_REBUILD_OLD_ID", "Physical session_meta has no formal threadId")
    meta = read_top_level_meta(transcript, old_id)
    old_cwd = meta.get("cwd") if meta else None
    old_worktree_missing = False
    same_project = False
    if isinstance(old_cwd, str) and os.path.isabs(old_cwd):
        if os.path.exists(old_cwd):
            cwd = os.path.realpath(old_cwd)
            same_project = same_path(root, cwd)
            if not same_project and os.path.isfile(os.path.join(cwd, ".git")):
                try:
                    shared_root = shared_worktree_root(cwd)
                except OSError as error:
                    fail("TL_REBUILD_PROJECT", f"Cannot verify reciprocal worktree pointers: {error}")
                same_project = bool(shared_root and same_path(root, os.path.realpath(shared_root)))
        elif allow_missing_worktree(options) and not os.path.lexists(old_cwd):
            worktrees_root = os.path.join(codex_home, "worktrees")
            lexical_cwd = os.path.abspath(old_cwd)
            physical_cwd = str(Path(old_cwd).resolve(strict=False))
            physical_worktrees = str(Path(worktrees_root).resolve(strict=False))
            same_project = (strict_inside(worktrees_root, lexical_cwd) and
                            strict_inside(physical_worktrees, physical_cwd))
            old_worktree_missing = same_project
    if not meta or not same_project:
        fail("TL_REBUILD_PROJECT", "Physical session_meta is not a top-level thread in the selected project")
    return {
        "root": root,
        "files": files,
        "memory_doc": memory_doc,
        "transcript": transcript,
        "old_id": old_id,
        "old_worktree_missing": old_worktree_missing,
    }


def registered_binding(document, options, target, expected_id):
    vendors = document.get("vendors") if isinstance(document, dict) else None
    if document.get("schema_version") not in (4, 5) or not isinstance(vendors, dict) or not isinstance(vendors.get("codex"), dict):
        fail("TL_REBUILD_LEGACY_STATE", "Rebuild requires an existing v4/v5 Codex vendor partition")
    partition = vendors["codex"]
    modules = partition.get("modules")
    sessions = partition.get("sessions")
    if not isinstance(modules, dict) or not isinstance(sessions, list):
        fail("TL_REBUILD_INVALID_STATE", "Invalid Codex module/session collections")
    module_key = option(options, "module")
    binding = modules.get(module_key)
    if (not isinstance(binding, dict) or binding.get("session_id") != expected_id or binding.get("id_kind") != "threadId" or
            binding.get("resumable") is not True or binding.get("vendor") not in (None, "codex") or
            binding.get("memory_doc") != target["memory_doc"] or not isinstance(binding.get("title"), str) or not binding["title"].strip()):
        fail("TL_REBUILD_BINDING_CONFLICT", "Registered Codex module, memory document or expected threadId has changed")
    rows = [item for item in sessions if isinstance(item, dict) and
            (item.get("module_key") == module_key or item.get("session_id") == expected_id)]
    if (len(rows) != 1 or rows[0].get("module_key") != module_key or rows[0].get("session_id") != expected_id or
            rows[0].get("id_kind") != "threadId" or rows[0].get("resumable") is not True or
            rows[0].get("vendor") not in (None, "codex") or not isinstance(rows[0].get("memory_docs"), list) or
            target["memory_doc"] not in rows[0]["memory_docs"]):
        fail("TL_REBUILD_INVALID_STATE", "The module and sessions registration are inconsistent")
    is_main = module_key == "main"
    if ((is_main and partition.get("main_thread_id") != expected_id) or
            (not is_main and (partition.get("main_thread_id") == expected_id or binding.get("is_main") is True)) or
            any(key != module_key and isinstance(value, dict) and value.get("session_id") == expected_id
                for key, value in modules.items())):
        fail("TL_REBUILD_INVALID_STATE", "The selected thread has inconsistent or ambiguous Main/module registration")
    return partition, binding, rows[0], is_main


def preflight(options):
    target = inspect_target(options)
    document = read_document(target["files"]["sessions"])
    _, binding, _, is_main = registered_binding(document, options, target, target["old_id"])
    return {
        "status": "ready", "vendor": "codex", "workspace": target["root"], "module_key": option(options, "module"),
        "role": "main" if is_main else "topic", "title": binding["title"], "memory_doc": target["memory_doc"],
        "old_thread_id": target["old_id"], "old_session_path": target["transcript"],
        "revision": document.get("revision"), "old_worktree_missing": target["old_worktree_missing"],
    }


def replacement_topic(binding, module_key, is_main):
    return {
        "topic_key": module_key, "name": binding["title"], "session_id": binding["session_id"],
        "vendor": "codex", "resumable": True, "lifecycle_status": state_store.SESSION_STATUS["BOUND"],
        "id_kind": "threadId", "is_main": is_main, "tags": binding.get("tags") or [], "memory_doc": binding["memory_doc"],
    }


def prepare_mirrors(target, partition, module_key, binding, is_main):
    topics = read_document(target["files"]["topics"], optional=True) or {"schema_version": 5, "revision": 0, "vendors": {}}
    if topics.get("schema_version") not in (4, 5) or not isinstance(topics.get("vendors"), dict):
        fail("TL_REBUILD_INVALID_STATE", "topics.json must have v4/v5 vendor partitions")
    topic_partition = topics["vendors"].get("codex")
    if topic_partition is None:
        topic_partition = {"vendor": "codex", "topics": []}
    if not isinstance(topic_partition, dict) or not isinstance(topic_partition.get("topics"), list):
        fail("TL_REBUILD_INVALID_STATE", "Invalid Codex topics list")
    matches = [item for item in topic_partition["topics"] if isinstance(item, dict) and item.get("topic_key") == module_key]
    if len(matches) > 1:
        fail("TL_REBUILD_INVALID_STATE", "Duplicate module in Codex topics")
    next_topic = dict(matches[0] if matches else {})
    next_topic.update(replacement_topic(binding, module_key, is_main))
    next_topics = [next_topic if isinstance(item, dict) and item.get("topic_key") == module_key else item
                   for item in topic_partition["topics"]] if matches else topic_partition["topics"] + [next_topic]
    topics_changed = next_topics != topic_partition["topics"]
    topic_partition["topics"] = next_topics
    if topics_changed:
        topic_partition["updated_at"] = partition.get("updated_at")
    topics["vendors"]["codex"] = topic_partition
    if topics_changed:
        topics["updated_at"] = partition.get("updated_at")
        topics["revision"] = (topics.get("revision") or 0) + 1
    session_mirror = dict(read_document(target["files"]["sessionMirror"], optional=True) or {})
    session_mirror.update(partition)
    session_mirror.update({"schema_version": 3, "vendor": "codex"})
    topic_mirror = dict(read_document(target["files"]["topicMirror"], optional=True) or {})
    topic_mirror.update(topic_partition)
    topic_mirror.update({"schema_version": 3, "vendor": "codex"})
    return topics, session_mirror, topic_mirror


def write_if_changed(file_path, document):
    existing = read_document(file_path, optional=True)
    if existing != document:
        state_store.atomic_write_json(file_path, document)


def commit(options):
    new_thread_id = option(options, "newThreadId", "new_thread_id")
    expected_old_thread_id = option(options, "expectedOldThreadId", "expected_old_thread_id")
    operation_id = option(options, "operationId", "operation_id")
    id_kind = option(options, "idKind", "id_kind")
    if (id_kind != "threadId" or not isinstance(new_thread_id, str) or not UUID.fullmatch(new_thread_id) or
            not isinstance(expected_old_thread_id, str) or not UUID.fullmatch(expected_old_thread_id) or
            not isinstance(operation_id, str) or not UUID.fullmatch(operation_id) or new_thread_id == expected_old_thread_id):
        fail("TL_REBUILD_NEW_ID", "Commit requires distinct formal old/new IDs, id-kind threadId and a UUID operation-id")
    title_supplied = has_option(options, "title")
    title = option(options, "title")
    if title_supplied and (not isinstance(title, str) or not title.strip() or "\r" in title or "\n" in title):
        fail("TL_REBUILD_TITLE", "title must be a non-empty single-line host title")
    target = inspect_target(options)
    if target["old_id"] != expected_old_thread_id:
        fail("TL_REBUILD_OLD_ID", "expected-old-thread-id does not match physical session_meta")
    module_key = option(options, "module")

    def update_sessions():
        def update_topics():
            document = read_document(target["files"]["sessions"])
            current = document.get("vendors", {}).get("codex", {}).get("modules", {}).get(module_key)
            previous = current.get("last_rebuild") if isinstance(current, dict) else None
            retry = (isinstance(current, dict) and current.get("session_id") == new_thread_id and isinstance(previous, dict) and
                     previous.get("operation_id") == operation_id and previous.get("old_thread_id") == target["old_id"] and
                     previous.get("new_thread_id") == new_thread_id)
            partition, binding, row, is_main = registered_binding(
                document, options, target, new_thread_id if retry else target["old_id"]
            )
            if retry and title_supplied and title != previous.get("title"):
                fail("TL_REBUILD_OPERATION_CONFLICT", "Retry title differs from the committed operation")
            if not retry and (partition.get("main_thread_id") == new_thread_id or
                              any(isinstance(item, dict) and item.get("session_id") == new_thread_id for item in partition["modules"].values()) or
                              any(isinstance(item, dict) and item.get("session_id") == new_thread_id for item in partition["sessions"])):
                fail("TL_REBUILD_NEW_ID", "The new threadId is already registered")
            if not retry and isinstance(previous, dict) and previous.get("operation_id") == operation_id:
                fail("TL_REBUILD_OPERATION_CONFLICT", "operation-id was already used for a different replacement")
            if not retry:
                binding["session_id"] = new_thread_id
                if title_supplied:
                    binding["title"] = title
                binding["is_main"] = is_main
                binding["lifecycle_status"] = state_store.SESSION_STATUS["BOUND"]
                binding["last_rebuild"] = {
                    "operation_id": operation_id, "old_thread_id": target["old_id"],
                    "new_thread_id": new_thread_id, "old_session_path": target["transcript"], "title": binding["title"],
                }
                row["session_id"] = new_thread_id
                row["title"] = binding["title"]
                row["is_main"] = is_main
                row["lifecycle_status"] = state_store.SESSION_STATUS["BOUND"]
                if is_main:
                    partition["main_thread_id"] = new_thread_id
                partition["updated_at"] = state_store.now_iso()
                document["updated_at"] = partition["updated_at"]
                document["revision"] = (document.get("revision") or 0) + 1
            topics, session_mirror, topic_mirror = prepare_mirrors(target, partition, module_key, binding, is_main)
            if not retry:
                state_store.atomic_write_json(target["files"]["sessions"], document)
            write_if_changed(target["files"]["topics"], topics)
            write_if_changed(target["files"]["sessionMirror"], session_mirror)
            write_if_changed(target["files"]["topicMirror"], topic_mirror)
            verified = read_document(target["files"]["sessions"])
            registered_binding(verified, options, target, new_thread_id)
            mirror_sessions = read_document(target["files"]["sessionMirror"])
            mirror_topics = read_document(target["files"]["topicMirror"])
            stored_topics = read_document(target["files"]["topics"]).get("vendors", {}).get("codex")
            if (mirror_sessions.get("modules") != partition.get("modules") or
                    mirror_sessions.get("sessions") != partition.get("sessions") or
                    mirror_sessions.get("main_thread_id") != partition.get("main_thread_id") or
                    mirror_topics.get("topics") != topic_mirror.get("topics") or
                    not isinstance(stored_topics, dict) or stored_topics.get("topics") != mirror_topics.get("topics")):
                fail("TL_REBUILD_SYNC_INCOMPLETE", "Binding was committed but mirror verification failed; retry the same operation")
            return {
                "status": "already_committed" if retry else "committed", "vendor": "codex",
                "workspace": target["root"], "module_key": module_key, "role": "main" if is_main else "topic",
                "title": binding["title"], "memory_doc": target["memory_doc"], "old_thread_id": target["old_id"],
                "new_thread_id": new_thread_id, "operation_id": operation_id,
                "binding_verified": True, "mirrors_verified": True, "archive_old_thread_id": target["old_id"],
                "old_worktree_missing": target["old_worktree_missing"],
            }

        return state_store.with_state_lock(target["files"]["topics"], update_topics)

    return state_store.with_state_lock(target["files"]["sessions"], update_sessions)


def main(argv):
    command, *args = argv
    names = {
        "workspace": "workspace", "module": "module", "memory-doc": "memoryDoc",
        "old-session-path": "oldSessionPath", "codex-home": "codexHome",
        "expected-old-thread-id": "expectedOldThreadId", "new-thread-id": "newThreadId",
        "id-kind": "idKind", "operation-id": "operationId", "title": "title",
        "allow-missing-worktree": "allowMissingWorktree",
    }
    options = {}
    index = 0
    while index < len(args):
        flag = args[index] if index < len(args) else None
        key = names.get(flag[2:] if isinstance(flag, str) and flag.startswith("--") else None)
        if not key or index + 1 >= len(args) or key in options:
            fail("TL_REBUILD_ARGUMENTS", "Unknown, duplicate or missing CLI argument")
        options[key] = args[index + 1]
        index += 2
    if (command not in ("preflight", "commit") or
            any(not options.get(key) for key in ("workspace", "module", "memoryDoc", "oldSessionPath")) or
            not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", options["module"])):
        fail("TL_REBUILD_ARGUMENTS", "Use preflight|commit --workspace --module --memory-doc --old-session-path")
    return preflight(options) if command == "preflight" else commit(options)


if __name__ == "__main__":
    try:
        print(json.dumps(main(sys.argv[1:]), ensure_ascii=False, indent=2))
    except Exception as error:
        result = {"status": "error", "code": getattr(error, "code", "TL_REBUILD_FAILED"), "reason": str(error)}
        if getattr(error, "code", None) == "TL_STATE_LOCKED":
            result["lock_path"] = getattr(error, "lock_path", None)
            result["lock_owner"] = getattr(error, "lock_owner", None)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        sys.exit(1)
