import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / "scripts"
sys.path.insert(0, str(SCRIPTS))

import rebuild_codex_session as rebuild
import task_loop_state as state_store

OLD = "10000000-0000-4000-8000-000000000001"
NEW = "20000000-0000-4000-8000-000000000002"
OTHER = "30000000-0000-4000-8000-000000000003"
OPERATION = "40000000-0000-4000-8000-000000000004"
NEXT_OPERATION = "50000000-0000-4000-8000-000000000005"


def read_json(file_path):
    with open(file_path, "r", encoding="utf-8") as handle:
        return json.load(handle)


def write_json(file_path, value):
    Path(file_path).parent.mkdir(parents=True, exist_ok=True)
    with open(file_path, "w", encoding="utf-8") as handle:
        json.dump(value, handle, ensure_ascii=False)


class CodexSessionRebuildTests(unittest.TestCase):
    def setUp(self):
        self.base = Path(tempfile.mkdtemp(prefix="codex-rebuild-py-"))
        self.fixture_count = 0

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)

    def fixture(self, module_key="topic", missing_worktree=False):
        self.fixture_count += 1
        root = self.base / f"项目 A {self.fixture_count}"
        state_dir = root / ".agents" / "task-loop"
        home = self.base / f"codex home {self.fixture_count}"
        state_dir.mkdir(parents=True)
        (home / "sessions" / "2026" / "11").mkdir(parents=True)
        memory_doc = "docs/MEMORY.md" if module_key == "main" else "docs/memory/topic.md"
        memory_file = root / memory_doc
        memory_file.parent.mkdir(parents=True)
        memory_file.write_text("# Existing memory\nBody\n", encoding="utf-8")
        binding = {
            "session_id": OLD,
            "title": "[Main] project-a" if module_key == "main" else "[Topic] Existing",
            "memory_doc": memory_doc,
            "id_kind": "threadId",
            "vendor": "codex",
            "resumable": True,
            "lifecycle_status": "BOUND",
            "is_main": module_key == "main",
            "tags": ["retained"],
            "custom": {"keep": True},
        }
        codex = {
            "vendor": "codex",
            "main_thread_id": OLD if module_key == "main" else OTHER,
            "modules": {module_key: binding},
            "sessions": [{
                **binding,
                "module_key": module_key,
                "memory_docs": [memory_doc, "docs/extra.md"],
                "row_extra": "keep",
            }],
        }
        sessions = state_dir / "sessions.json"
        topics = state_dir / "topics.json"
        write_json(sessions, {"schema_version": 5, "revision": 4, "vendors": {"codex": codex}})
        write_json(topics, {"schema_version": 5, "revision": 8, "vendors": {"codex": {"topics": []}}})
        transcript = home / "sessions" / "2026" / "11" / "old.jsonl"
        cwd = root
        if missing_worktree:
            (home / "worktrees").mkdir(parents=True)
            cwd = home / "worktrees" / "removed-topic-worktree"
        transcript.write_text(json.dumps({"type": "session_meta", "payload": {
            "id": OLD, "session_id": OLD, "thread_source": "user", "cwd": str(cwd),
        }}) + "\n", encoding="utf-8")
        return {
            "root": root, "home": home, "state_dir": state_dir, "sessions": sessions, "topics": topics,
            "transcript": transcript, "memory_doc": memory_doc,
            "options": {
                "workspace": str(root), "module": module_key, "memoryDoc": memory_doc,
                "oldSessionPath": str(transcript), "codexHome": str(home),
                "expectedOldThreadId": OLD, "newThreadId": NEW, "idKind": "threadId", "operationId": OPERATION,
            },
        }

    def test_topic_and_main_commit_preserve_registration(self):
        for module_key in ("topic", "main"):
            with self.subTest(module_key=module_key):
                fixture = self.fixture(module_key)
                before = fixture["transcript"].read_text(encoding="utf-8")
                ready = rebuild.preflight(fixture["options"])
                self.assertEqual(ready["status"], "ready")
                self.assertFalse(ready["old_worktree_missing"])
                result = rebuild.commit(fixture["options"])
                self.assertEqual(result["status"], "committed")
                state = read_json(fixture["sessions"])["vendors"]["codex"]
                self.assertEqual(state["modules"][module_key]["session_id"], NEW)
                self.assertEqual(state["sessions"][0]["session_id"], NEW)
                self.assertEqual(state["main_thread_id"], NEW if module_key == "main" else OTHER)
                self.assertEqual(state["modules"][module_key]["custom"], {"keep": True})
                self.assertEqual(fixture["transcript"].read_text(encoding="utf-8"), before)
                self.assertEqual(read_json(fixture["state_dir"] / "sessions.codex.json")["modules"], state["modules"])

    def test_same_operation_retries_and_repairs_mirror(self):
        fixture = self.fixture()
        original = state_store.atomic_write_json

        def interrupted(file_path, document):
            if str(file_path).endswith("sessions.codex.json"):
                raise RuntimeError("simulated mirror failure")
            return original(file_path, document)

        state_store.atomic_write_json = interrupted
        try:
            with self.assertRaisesRegex(RuntimeError, "simulated mirror failure"):
                rebuild.commit(fixture["options"])
        finally:
            state_store.atomic_write_json = original
        self.assertEqual(read_json(fixture["sessions"])["vendors"]["codex"]["modules"]["topic"]["session_id"], NEW)
        self.assertEqual(rebuild.commit(fixture["options"])["status"], "already_committed")
        with self.assertRaises(rebuild.RebuildError) as conflict:
            rebuild.commit({**fixture["options"], "operationId": NEXT_OPERATION, "newThreadId": OTHER})
        self.assertEqual(conflict.exception.code, "TL_REBUILD_BINDING_CONFLICT")

    def test_verified_linked_worktree_is_accepted(self):
        fixture = self.fixture()
        admin = fixture["root"] / ".git" / "worktrees" / "linked"
        worktree = self.base / "linked-worktree"
        admin.mkdir(parents=True)
        worktree.mkdir()
        (worktree / ".git").write_text("gitdir: " + str(admin) + "\n", encoding="utf-8")
        (admin / "commondir").write_text("../..\n", encoding="utf-8")
        (admin / "gitdir").write_text(str(worktree / ".git") + "\n", encoding="utf-8")
        payload = read_json(fixture["transcript"])
        payload["payload"]["cwd"] = str(worktree)
        fixture["transcript"].write_text(json.dumps(payload) + "\n", encoding="utf-8")
        self.assertEqual(rebuild.preflight(fixture["options"])["old_thread_id"], OLD)
        self.assertEqual(rebuild.commit({**fixture["options"], "title": "[Topic] Desktop title"})["title"], "[Topic] Desktop title")
        with self.assertRaises(rebuild.RebuildError) as broken:
            (admin / "gitdir").write_text(str(self.base / "wrong-pointer"), encoding="utf-8")
            rebuild.preflight(fixture["options"])
        self.assertEqual(broken.exception.code, "TL_REBUILD_PROJECT")

    def test_missing_worktree_requires_opt_in_and_stays_bounded(self):
        fixture = self.fixture(missing_worktree=True)
        with self.assertRaises(rebuild.RebuildError) as rejected:
            rebuild.preflight(fixture["options"])
        self.assertEqual(rejected.exception.code, "TL_REBUILD_PROJECT")
        allowed = {**fixture["options"], "allow_missing_worktree": True}
        ready = rebuild.preflight(allowed)
        self.assertTrue(ready["old_worktree_missing"])
        removed_worktree = fixture["home"] / "worktrees" / "removed-topic-worktree"
        removed_worktree.mkdir()
        with self.assertRaises(rebuild.RebuildError) as existing:
            rebuild.preflight(allowed)
        self.assertEqual(existing.exception.code, "TL_REBUILD_PROJECT")
        removed_worktree.rmdir()
        self.assertTrue(rebuild.commit(allowed)["old_worktree_missing"])

        outside = self.fixture(missing_worktree=False)
        payload = read_json(outside["transcript"])
        payload["payload"]["cwd"] = str(self.base / "outside-missing")
        outside["transcript"].write_text(json.dumps(payload) + "\n", encoding="utf-8")
        with self.assertRaises(rebuild.RebuildError) as external:
            rebuild.preflight({**outside["options"], "allowMissingWorktree": True})
        self.assertEqual(external.exception.code, "TL_REBUILD_PROJECT")

    def test_missing_worktree_rejects_ancestor_link_escape(self):
        fixture = self.fixture(missing_worktree=True)
        outside = self.base / "outside"
        worktrees = fixture["home"] / "worktrees"
        outside.mkdir()
        linked = worktrees / "linked"
        try:
            if os.name == "nt":
                created = subprocess.run(
                    ["cmd", "/d", "/c", "mklink", "/J", str(linked), str(outside)],
                    capture_output=True,
                    text=True,
                )
                if created.returncode != 0:
                    raise OSError(created.stderr or created.stdout)
            else:
                os.symlink(str(outside), str(linked), target_is_directory=True)
        except OSError as error:
            self.skipTest(f"directory links unavailable: {error}")
        payload = read_json(fixture["transcript"])
        payload["payload"]["cwd"] = str(linked / "deleted")
        fixture["transcript"].write_text(json.dumps(payload) + "\n", encoding="utf-8")
        with self.assertRaises(rebuild.RebuildError) as escaped:
            rebuild.preflight({**fixture["options"], "allow_missing_worktree": True})
        self.assertEqual(escaped.exception.code, "TL_REBUILD_PROJECT")

    def test_existing_invalid_worktree_and_sidecar_lock_are_rejected(self):
        fixture = self.fixture()
        foreign = self.base / "foreign-existing"
        foreign.mkdir()
        payload = read_json(fixture["transcript"])
        payload["payload"]["cwd"] = str(foreign)
        fixture["transcript"].write_text(json.dumps(payload) + "\n", encoding="utf-8")
        with self.assertRaises(rebuild.RebuildError) as invalid:
            rebuild.preflight({**fixture["options"], "allowMissingWorktree": True})
        self.assertEqual(invalid.exception.code, "TL_REBUILD_PROJECT")

        fixture = self.fixture()
        lock = str(fixture["sessions"]) + ".lock"
        write_json(lock, {"pid": 99, "created_at": "2026-11-24T00:00:00Z", "state_file": str(fixture["sessions"])})
        with self.assertRaises(state_store.StateLockedError) as locked:
            rebuild.commit(fixture["options"])
        self.assertEqual(locked.exception.code, "TL_STATE_LOCKED")
        self.assertEqual(locked.exception.lock_path, lock)
        self.assertEqual(locked.exception.lock_owner["pid"], 99)

    def test_cli_uses_structured_error_shape(self):
        fixture = self.fixture()
        command = [sys.executable, "-B", str(SCRIPTS / "rebuild_codex_session.py"), "commit"]
        for key, value in fixture["options"].items():
            names = {
                "memoryDoc": "memory-doc", "oldSessionPath": "old-session-path", "codexHome": "codex-home",
                "expectedOldThreadId": "expected-old-thread-id", "newThreadId": "new-thread-id",
                "idKind": "id-kind", "operationId": "operation-id",
            }
            command.extend(["--" + names.get(key, key), value])
        result = subprocess.run(command, cwd=str(ROOT), capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        response = json.loads(result.stdout)
        self.assertEqual(response["status"], "committed")
        self.assertEqual(response["new_thread_id"], NEW)


if __name__ == "__main__":
    unittest.main()
