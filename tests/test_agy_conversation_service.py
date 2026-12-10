#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Test suite for agy_conversation_service.py, manage_agy_conversation.py,
and online/offline behavior of get_agy_project_sessions.py.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))
sys.path.insert(0, str(REPO_ROOT / "scripts"))
sys.path.insert(0, str(REPO_ROOT / "scripts" / "providers"))

import agy_conversation_service as agy_service
import manage_agy_conversation as manager
from get_agy_project_sessions import scan_agy_sessions


class _MockState:
    def __init__(self):
        self.requests = []
        self.created_seq = 0
        self.store = {
            "11111111-1111-4111-8111-111111111111": {
                "id": "11111111-1111-4111-8111-111111111111",
                "metadata": {
                    "createTime": "2026-12-01T00:00:00Z",
                    "projectId": "proj-alpha",
                    "tags": ["topic", "session_control"],
                },
                "annotations": {
                    "title": "[Session] Live Sidebar Title",
                    "tags": ["pinned-tag"],
                    "archived": False,
                    "pinned": True,
                    "starred": False,
                    "conversationGroupId": "grp-1",
                },
                "state": {
                    "summary": "Fallback summary",
                    "runState": "RUN_STATE_RUNNING",
                    "updateTime": "2026-12-07T10:00:00Z",
                },
            }
        }


def _make_handler(state: _MockState):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            return

        def _send_json(self, code, obj):
            data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_POST(self):
            length = int(self.headers.get("Content-Length") or "0")
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            body = json.loads(raw) if raw.strip() else {}
            state.requests.append({
                "method": "POST",
                "url": self.path,
                "headers": {k.lower(): v for k, v in self.headers.items()},
                "body": body,
            })

            if self.headers.get("x-antigravity-csrf-token") != "test-csrf-token":
                return self._send_json(403, {"code": "permission_denied", "message": "Invalid CSRF token"})
            if self.headers.get("connect-protocol-version") != "1":
                return self._send_json(400, {"code": "invalid_argument", "message": "Missing Connect-Protocol-Version"})

            if self.path == "/product.v1.ConversationService/CreateConversation":
                state.created_seq += 1
                new_id = f"99999999-9999-4999-8999-00000000000{state.created_seq}"
                conv = {
                    "id": new_id,
                    "metadata": {
                        "createTime": "2026-12-07T12:00:00Z",
                        "projectId": body.get("projectId") or "",
                        "environmentId": body.get("environmentId") or "",
                        "tags": body.get("tags") or [],
                    },
                    "annotations": {
                        "title": body.get("title") or "",
                        "tags": [],
                        "archived": False,
                        "pinned": False,
                        "starred": False,
                        "conversationGroupId": "",
                    },
                    "state": {
                        "summary": (body.get("prompt") or [{}])[0].get("text") or "Empty conversation",
                        "runState": "RUN_STATE_IDLE",
                        "updateTime": "2026-12-07T12:00:00Z",
                    },
                }
                state.store[new_id] = conv
                return self._send_json(200, {"conversation": conv})

            if self.path == "/product.v1.ConversationService/ListConversations":
                items = list(state.store.values())
                if not body.get("includeArchived"):
                    items = [c for c in items if not (c.get("annotations") or {}).get("archived")]
                if body.get("projectId"):
                    items = [c for c in items if (c.get("metadata") or {}).get("projectId") == body["projectId"]]
                if "parentConversationId" in body:
                    items = [
                        c for c in items
                        if (c.get("metadata") or {}).get("parentConversationId", "") == body["parentConversationId"]
                    ]
                if body.get("tags"):
                    req_tags = set(body["tags"])
                    items = [
                        c for c in items
                        if req_tags.issubset(
                            set((c.get("metadata") or {}).get("tags", []) + (c.get("annotations") or {}).get("tags", []))
                        )
                    ]
                if body.get("pageSize") and len(items) > int(body["pageSize"]):
                    items = items[: int(body["pageSize"])]
                return self._send_json(200, {"conversations": items, "nextPageToken": ""})

            if self.path == "/product.v1.ConversationService/GetConversation":
                conv = state.store.get(body.get("conversationId"))
                if not conv:
                    return self._send_json(404, {"code": "not_found", "message": "Not found"})
                return self._send_json(200, conv)

            if self.path == "/product.v1.ConversationService/UpdateConversation":
                conv = state.store.get(body.get("conversationId"))
                if not conv:
                    return self._send_json(404, {"code": "not_found", "message": "Not found"})
                ann = body.get("annotations") or {}
                for k in ("title", "archived", "pinned", "starred", "tags", "conversationGroupId"):
                    if k in ann:
                        conv["annotations"][k] = ann[k]
                conv["state"]["updateTime"] = "2026-12-07T12:05:00Z"
                return self._send_json(200, conv)

            if self.path == "/product.v1.ConversationService/DeleteConversation":
                cid = body.get("conversationId")
                if cid not in state.store:
                    return self._send_json(404, {"code": "not_found", "message": "Not found"})
                del state.store[cid]
                return self._send_json(200, {})

            return self._send_json(404, {"code": "unimplemented", "message": self.path})

    return Handler


class TestAgyConversationService(unittest.TestCase):
    def setUp(self):
        self.mock_state = _MockState()
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _make_handler(self.mock_state))
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.temp_dir = tempfile.mkdtemp(prefix="agy-conv-svc-py-")
        self.base_env = {
            **os.environ,
            "ANTIGRAVITY_LS_ADDRESS": f"127.0.0.1:{self.port}",
            "ANTIGRAVITY_CSRF_TOKEN": "test-csrf-token",
            "ANTIGRAVITY_PROJECT_ID": "proj-alpha",
            "ANTIGRAVITY_CONVERSATION_ID": "11111111-1111-4111-8111-111111111111",
        }

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        shutil.rmtree(self.temp_dir, ignore_errors=True)

    def test_missing_env_safe_degradation(self):
        res1 = agy_service.list_conversations({}, {"env": {}})
        self.assertFalse(res1["available"])
        self.assertFalse(res1["ok"])
        self.assertIn("ANTIGRAVITY_LS_ADDRESS", res1["reason"])

        res2 = agy_service.get_conversation(
            "11111111-1111-4111-8111-111111111111",
            {"env": {"ANTIGRAVITY_LS_ADDRESS": f"127.0.0.1:{self.port}"}},
        )
        self.assertFalse(res2["available"])
        self.assertFalse(res2["ok"])
        self.assertIn("ANTIGRAVITY_CSRF_TOKEN", res2["reason"])

    def test_five_official_rpc_methods(self):
        http_env = {**self.base_env, "ANTIGRAVITY_LS_ADDRESS": f"http://127.0.0.1:{self.port}"}
        created = agy_service.create_conversation(
            {
                "title": "Py Created",
                "prompt": "Run python triage",
                "environmentId": "env-default",
                "tags": ["automation", "py"],
                "model": "flash",
            },
            {"env": http_env},
        )
        self.assertTrue(created["ok"])
        self.assertTrue(created["available"])
        cid = created["conversation_id"]
        req = self.mock_state.requests[-1]
        self.assertEqual(req["headers"]["content-type"], "application/json")
        self.assertEqual(req["headers"]["connect-protocol-version"], "1")
        self.assertEqual(req["headers"]["x-antigravity-csrf-token"], "test-csrf-token")
        self.assertEqual(req["body"]["prompt"], [{"text": "Run python triage"}])
        self.assertEqual(req["body"]["projectId"], "proj-alpha")

        listed = agy_service.list_conversations(
            {"pageSize": 10, "projectId": "proj-alpha", "parentConversationId": "", "tags": "automation", "includeArchived": False},
            {"env": self.base_env},
        )
        self.assertTrue(listed["ok"])
        self.assertEqual(len(listed["conversations"]), 1)
        self.assertEqual(listed["conversations"][0]["id"], cid)

        got = agy_service.get_conversation(None, {"env": self.base_env})
        self.assertTrue(got["ok"])
        self.assertEqual(got["conversation"]["annotations"]["title"], "[Session] Live Sidebar Title")
        self.assertEqual(got["conversation"]["state"]["runState"], "RUN_STATE_RUNNING")

        updated = agy_service.update_conversation(
            cid,
            {"title": "Py Renamed", "pinned": True, "starred": True, "archived": False, "tags": ["updated"], "conversationGroupId": ""},
            {"env": self.base_env},
        )
        self.assertTrue(updated["ok"])
        self.assertEqual(updated["conversation"]["annotations"]["title"], "Py Renamed")
        self.assertTrue(updated["conversation"]["annotations"]["pinned"])

        deleted = agy_service.delete_conversation(cid, {"env": self.base_env})
        self.assertTrue(deleted["ok"])
        self.assertTrue(deleted["deleted"])

        missing = agy_service.get_conversation(cid, {"env": self.base_env})
        self.assertTrue(missing["available"])
        self.assertFalse(missing["ok"])
        self.assertEqual(missing["status"], 404)

    def test_rename_sync_and_cross_send_and_scanner(self):
        ws_dir = os.path.join(self.temp_dir, "workspace-py")
        tl_dir = os.path.join(ws_dir, ".agents", "task-loop")
        os.makedirs(tl_dir, exist_ok=True)
        conv_id = "11111111-1111-4111-8111-111111111111"

        with open(os.path.join(tl_dir, "sessions.json"), "w", encoding="utf-8") as fh:
            json.dump({
                "schema_version": 5,
                "revision": 1,
                "vendors": {
                    "antigravity": {
                        "vendor": "antigravity",
                        "main_thread_id": conv_id,
                        "modules": {
                            "session_control": {
                                "session_id": conv_id,
                                "vendor": "antigravity",
                                "title": "[Old] Session Control",
                                "tags": ["session_control"],
                                "memory_doc": "docs/memory/session_control.md",
                                "resumable": True,
                                "is_main": False,
                            }
                        },
                        "sessions": [{
                            "session_id": conv_id,
                            "vendor": "antigravity",
                            "module_key": "session_control",
                            "title": "[Old] Session Control",
                            "resumable": True,
                            "is_main": False,
                            "memory_docs": ["docs/memory/session_control.md"],
                        }],
                    },
                    "codex": {"vendor": "codex", "main_thread_id": "thr_keep_py", "modules": {}, "sessions": []},
                },
            }, fh, indent=2)

        with open(os.path.join(tl_dir, "topics.json"), "w", encoding="utf-8") as fh:
            json.dump({
                "schema_version": 5,
                "revision": 1,
                "vendors": {
                    "antigravity": {
                        "vendor": "antigravity",
                        "topics": [{
                            "topic_key": "session_control",
                            "name": "[Old] Session Control",
                            "session_id": conv_id,
                            "vendor": "antigravity",
                            "resumable": True,
                            "tags": ["session_control"],
                            "memory_doc": "docs/memory/session_control.md",
                        }],
                    }
                },
            }, fh, indent=2)

        rename_res = manager.update_action(
            {
                "id": conv_id,
                "title": "[Session] Py Renamed Topic",
                "pinned": True,
                "tags": ["session_control", "live-py"],
                "workspace": ws_dir,
                "module": "session_control",
                "env": self.base_env,
            },
            require_title=True,
        )
        self.assertTrue(rename_res["ok"])

        with open(os.path.join(tl_dir, "sessions.json"), "r", encoding="utf-8") as fh:
            synced_sessions = json.load(fh)
        with open(os.path.join(tl_dir, "sessions.antigravity.json"), "r", encoding="utf-8") as fh:
            synced_mirror = json.load(fh)
        with open(os.path.join(tl_dir, "topics.json"), "r", encoding="utf-8") as fh:
            synced_topics = json.load(fh)

        self.assertEqual(synced_sessions["vendors"]["antigravity"]["modules"]["session_control"]["title"], "[Session] Py Renamed Topic")
        self.assertEqual(synced_sessions["vendors"]["codex"]["main_thread_id"], "thr_keep_py")
        self.assertEqual(synced_mirror["modules"]["session_control"]["title"], "[Session] Py Renamed Topic")
        self.assertEqual(synced_topics["vendors"]["antigravity"]["topics"][0]["name"], "[Session] Py Renamed Topic")

        # Cross-send with GOTCHA-002 sanitization
        target_ws = os.path.join(self.temp_dir, "target-ws-py")
        target_tl = os.path.join(target_ws, ".agents", "task-loop")
        os.makedirs(target_tl, exist_ok=True)
        target_id = "22222222-2222-4222-8222-222222222222"
        with open(os.path.join(target_tl, "sessions.json"), "w", encoding="utf-8") as fh:
            json.dump({
                "schema_version": 5,
                "revision": 1,
                "vendors": {
                    "antigravity": {
                        "vendor": "antigravity",
                        "main_thread_id": target_id,
                        "modules": {"api": {"session_id": target_id, "title": "[API]", "resumable": True}},
                        "sessions": [],
                    }
                },
            }, fh, indent=2)

        mock_py = os.path.join(self.temp_dir, "mock_agentapi.py")
        capture_file = os.path.join(self.temp_dir, "capture_py.json")
        with open(mock_py, "w", encoding="utf-8") as fh:
            fh.write("\n".join([
                "import json, os, sys",
                f"capture_file = {json.dumps(capture_file)}",
                "with open(capture_file, 'w', encoding='utf-8') as f:",
                "    json.dump({",
                "        'argv': sys.argv[1:],",
                "        'cwd': os.getcwd(),",
                "        'leaked': {",
                "            'ANTIGRAVITY_CONVERSATION_ID': os.environ.get('ANTIGRAVITY_CONVERSATION_ID'),",
                "            'ANTIGRAVITY_TRAJECTORY_ID': os.environ.get('ANTIGRAVITY_TRAJECTORY_ID'),",
                "            'ANTIGRAVITY_SOURCE_METADATA': os.environ.get('ANTIGRAVITY_SOURCE_METADATA'),",
                "            'ANTIGRAVITY_PROJECT_ID': os.environ.get('ANTIGRAVITY_PROJECT_ID'),",
                "        }",
                "    }, f)",
                "print(json.dumps({'response': {'sendMessage': {'conversationId': sys.argv[-2]}}}))",
            ]))

        mock_bin = mock_py
        if sys.platform == "win32":
            mock_bat = os.path.join(self.temp_dir, "mock_agentapi.bat")
            with open(mock_bat, "w", encoding="utf-8") as fh:
                fh.write(f'@echo off\r\n"{sys.executable}" "{mock_py}" %*\r\n')
            mock_bin = mock_bat

        polluted_env = {
            **self.base_env,
            "ANTIGRAVITY_TRAJECTORY_ID": "traj-parent-999",
            "ANTIGRAVITY_SOURCE_METADATA": '{"parent":"yes"}',
            "AGENTAPI_PATH": mock_bin,
        }

        cross_res = manager.cross_send_action({
            "target_workspace": target_ws,
            "module": "api",
            "message": "Sync API schema now",
            "title": "Py Cross Ping",
            "env": polluted_env,
        })
        self.assertTrue(cross_res["ok"])
        self.assertEqual(cross_res["target_id"], target_id)
        with open(capture_file, "r", encoding="utf-8") as fh:
            captured = json.load(fh)
        self.assertEqual(captured["argv"], ["send-message", "--title=Py Cross Ping", target_id, "Sync API schema now"])
        self.assertEqual(os.path.abspath(captured["cwd"]), os.path.abspath(target_ws))
        for k in manager.GOTCHA_002_SANITIZED_KEYS:
            self.assertIsNone(captured["leaked"][k])

        create_missing_res = manager.cross_send_action({
            "target_workspace": target_ws,
            "module": "missing_mod",
            "message": "Bootstrap cross module",
            "title": "[MissingMod] Bootstrap",
            "create_if_missing": True,
            "target_project_id": "proj-beta",
            "env": polluted_env,
        })
        self.assertTrue(create_missing_res["ok"])
        self.assertTrue(create_missing_res["created"])
        self.assertEqual(create_missing_res["target_project_id"], "proj-beta")

        # Scanner online enrichment via fake HOME/USERPROFILE + custom_brain_path=None
        fake_home = os.path.join(self.temp_dir, "fake-home")
        brain_log_dir = os.path.join(fake_home, ".gemini", "antigravity", "brain", conv_id, ".system_generated", "logs")
        os.makedirs(brain_log_dir, exist_ok=True)
        now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        with open(os.path.join(brain_log_dir, "transcript.jsonl"), "w", encoding="utf-8") as fh:
            fh.write(json.dumps({"type": "USER_INPUT", "content": f"Work in {ws_dir.replace(chr(92), '/')}", "created_at": now_iso}) + "\n")

        online_env = {**self.base_env, "HOME": fake_home, "USERPROFILE": fake_home}
        proc = subprocess.run(
            [sys.executable, str(REPO_ROOT / "scripts" / "providers" / "get_agy_project_sessions.py"), ws_dir, "--inspect"],
            env=online_env,
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        scanned = json.loads(proc.stdout)
        self.assertEqual(len(scanned), 1)
        self.assertEqual(scanned[0]["runState"], "RUN_STATE_RUNNING")
        self.assertEqual(scanned[0]["sidebar_title"], "[Session] Py Renamed Topic")
        self.assertEqual(scanned[0]["project_id"], "proj-alpha")
        self.assertIn("live-py", scanned[0]["tags"])

        # Offline custom_brain_path must NOT hit ConversationService
        req_count = len(self.mock_state.requests)
        offline_scanned = scan_agy_sessions(
            ws_dir,
            custom_brain_path=os.path.join(fake_home, ".gemini", "antigravity", "brain"),
            inspect_activity=True,
            options={"env": online_env},
        )
        self.assertEqual(len(offline_scanned), 1)
        self.assertNotIn("runState", offline_scanned[0])
        self.assertEqual(len(self.mock_state.requests), req_count)

        # CLI list offline fallback check
        list_offline = manager.list_action({
            "workspace": ws_dir,
            "offline": True,
            "brain_path": os.path.join(fake_home, ".gemini", "antigravity", "brain"),
            "env": online_env,
        })
        self.assertTrue(list_offline["ok"])
        self.assertEqual(list_offline["source"], "disk_fallback")
        self.assertEqual(list_offline["total"], 1)

        # Real CLI subprocess invocation of manage_agy_conversation.py + GOTCHA-002 mismatch guard
        cli_rename = subprocess.run(
            [
                sys.executable,
                str(REPO_ROOT / "scripts" / "manage_agy_conversation.py"),
                "rename",
                "--id", conv_id,
                "--title", "[Session] Py CLI Renamed",
                "--workspace", ws_dir,
                "--module", "session_control",
            ],
            env=online_env,
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        self.assertEqual(cli_rename.returncode, 0, cli_rename.stderr)
        cli_rename_json = json.loads(cli_rename.stdout)
        self.assertTrue(cli_rename_json["ok"])
        self.assertEqual(cli_rename_json["conversation"]["sidebar_title"], "[Session] Py CLI Renamed")

        cli_cross = subprocess.run(
            [
                sys.executable,
                str(REPO_ROOT / "scripts" / "manage_agy_conversation.py"),
                "cross-send",
                "--target-id", target_id,
                "--message", "Py CLI cross-send",
                "--title", "Py CLI Ping",
            ],
            env=polluted_env,
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        self.assertEqual(cli_cross.returncode, 0, cli_cross.stderr)
        cli_cross_json = json.loads(cli_cross.stdout)
        self.assertTrue(cli_cross_json["ok"])
        self.assertEqual(cli_cross_json["returned_conversation_id"], target_id)

        mismatch_py = os.path.join(self.temp_dir, "mock_mismatch.py")
        with open(mismatch_py, "w", encoding="utf-8") as fh:
            fh.write("import json; print(json.dumps({'response': {'sendMessage': {'conversationId': 'wrong-id-999'}}}))\n")
        mismatch_res = manager.cross_send_action({
            "target_id": target_id,
            "message": "Should fail mismatch",
            "agentapi_path": mismatch_py,
            "env": polluted_env,
        })
        self.assertFalse(mismatch_res["ok"])
        self.assertEqual(mismatch_res["code"], "CONVERSATION_ID_MISMATCH")


if __name__ == "__main__":
    unittest.main()
