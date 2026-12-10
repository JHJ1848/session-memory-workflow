#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Unit Tests for Antigravity Hooks (Python 3.8+)
Covers:
1. PreInvocation: inject_session_context.py (session_id, is_main, title, module_key, timestamps, memory_docs, todo)
2. PreToolUse: enforce_allowlist.py (read-only tools, allowed write, directory write, denied write)
"""

import os
import sys
import json
import tempfile
import shutil
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "scripts", "hooks")))
from inject_session_context import process_payload as process_inject_payload, get_session_details
from enforce_allowlist import process_payload as process_allowlist_payload


class TestAntigravityHooks(unittest.TestCase):

    def setUp(self):
        self.temp_dir = tempfile.mkdtemp(prefix="test_hooks_py_")
        self.agent_dir = os.path.join(self.temp_dir, ".agents", "task-loop")
        os.makedirs(self.agent_dir, exist_ok=True)

        sessions_data = {
            "schema_version": 1,
            "main_thread_id": "main-thread-uuid-1234",
            "sessions": [
                {
                    "session_id": "main-thread-uuid-1234",
                    "title": "[主会话] 任务编排 & 治理中枢",
                    "is_main": True,
                    "created_at": "2026-08-21T08:54:04Z",
                    "last_active_at": "2026-08-25T02:02:46Z"
                },
                {
                    "session_id": "hook-topic-uuid-5678",
                    "title": "[钩子专题] Hooks体系 & 状态拦截",
                    "summary": "Google Antigravity 钩子体系与事件拦截",
                    "memory_docs": ["docs/memory/hook.md"],
                    "is_main": False,
                    "created_at": "2026-08-25T05:48:23Z",
                    "last_active_at": "2026-08-25T05:48:23Z"
                },
                {
                    "session_id": "idle-topic-uuid-7777",
                    "title": "[空闲专题] 无阻塞任务专题",
                    "summary": "空闲专题协同测试",
                    "memory_docs": ["docs/memory/idle.md"],
                    "is_main": False,
                    "created_at": "2026-08-25T05:48:23Z",
                    "last_active_at": "2026-08-25T05:48:23Z"
                }
            ],
            "modules": {
                "hook": {
                    "session_id": "hook-topic-uuid-5678",
                    "title": "[钩子专题] Hooks体系 & 状态拦截",
                    "memory_docs": ["docs/memory/hook.md"]
                },
                "idle_mod": {
                    "session_id": "idle-topic-uuid-7777",
                    "title": "[空闲专题] 无阻塞任务专题",
                    "memory_docs": ["docs/memory/idle.md"]
                }
            }
        }
        with open(os.path.join(self.agent_dir, "sessions.json"), "w", encoding="utf-8") as f:
            json.dump(sessions_data, f, indent=2)

        todo_data = {
            "items": [
                {
                    "id": "TASK-HOOK-01",
                    "title": "开发并验证 Hooks 体系",
                    "assignee_thread_id": "hook-topic-uuid-5678",
                    "status": "in_progress",
                    "allowlist": ["docs/memory/hook.md", "scripts/hooks/", "contracts/rules.json"]
                }
            ]
        }
        with open(os.path.join(self.agent_dir, "todo.json"), "w", encoding="utf-8") as f:
            json.dump(todo_data, f, indent=2)

    def tearDown(self):
        shutil.rmtree(self.temp_dir, ignore_errors=True)

    def test_pre_invocation_main_session(self):
        payload = {
            "vendor": "antigravity",
            "conversationId": "main-thread-uuid-1234",
            "workspacePaths": [self.temp_dir],
            "invocationNum": 1,
            "isTest": True
        }
        res = process_inject_payload(payload)
        self.assertIn("injectSteps", res)
        self.assertEqual(len(res["injectSteps"]), 1)
        msg = res["injectSteps"][0]["ephemeralMessage"]
        self.assertIn("身份: 主会话 (Main Thread) | 专题: [主会话] 任务编排 & 治理中枢", msg)
        self.assertIn("关联记忆: docs/MEMORY.md", msg)
        self.assertIn("session-memory-workflow", msg)
        self.assertIn("/run-workflow", msg)
        self.assertIn("/swarm", msg)
        self.assertNotIn("Turn #", msg)
        self.assertNotIn("专题集群态势:", msg)
        self.assertNotIn("严禁主会话自身直接编辑模块业务代码", msg)
        self.assertLessEqual(len(msg), 350)

        payload_t15 = dict(payload, invocationNum=15)
        res_t15 = process_inject_payload(payload_t15)
        self.assertEqual(res_t15["injectSteps"][0]["ephemeralMessage"], msg)

    def test_pre_invocation_topic_session(self):
        payload = {
            "vendor": "antigravity",
            "conversationId": "hook-topic-uuid-5678",
            "workspacePaths": [self.temp_dir],
            "invocationNum": 2,
            "isTest": True
        }
        res = process_inject_payload(payload)
        self.assertEqual(len(res["injectSteps"]), 1)
        msg = res["injectSteps"][0]["ephemeralMessage"]
        self.assertIn("会话 ID: hook-topic-uuid-5678", msg)
        self.assertIn("身份: 专题会话 (Topic Session) | 模块: hook | 专题: [钩子专题] Hooks体系 & 状态拦截", msg)
        self.assertIn("关联记忆: docs/memory/hook.md", msg)
        self.assertIn("活跃任务 [TASK-HOOK-01]:", msg)
        self.assertIn("Allowlist:", msg)
        self.assertIn("send_message(recipient=", msg)
        self.assertNotIn("Turn #", msg)
        self.assertLessEqual(len(msg), 420)

        idle_res = process_inject_payload({
            "vendor": "antigravity",
            "conversationId": "idle-topic-uuid-7777",
            "workspacePaths": [self.temp_dir],
            "invocationNum": 1,
            "isTest": True
        })
        self.assertEqual(len(idle_res["injectSteps"]), 1)
        idle_msg = idle_res["injectSteps"][0]["ephemeralMessage"]
        self.assertIn("身份: 专题会话 (Topic Session)", idle_msg)
        self.assertIn("无阻塞派单时可直接协助本领域", idle_msg)
        self.assertIn("send_message(recipient=", idle_msg)
        self.assertNotIn("严禁擅自修改业务代码", idle_msg)

    def test_pre_invocation_unknown_session(self):
        payload = {
            "vendor": "antigravity",
            "conversationId": "unknown-uuid-9999",
            "workspacePaths": [self.temp_dir],
            "invocationNum": 1,
            "isTest": True
        }
        details = get_session_details("unknown-uuid-9999", None)
        self.assertTrue(details.get("is_unregistered"))
        self.assertEqual(details.get("title"), "未注册会话 (Unregistered Session)")

        res = process_inject_payload(payload)
        self.assertEqual(len(res["injectSteps"]), 1)
        msg = res["injectSteps"][0]["ephemeralMessage"]
        self.assertIn("unknown-uuid-9999", msg)
        self.assertIn("身份: 未注册会话 (Unregistered)", msg)
        self.assertIn("main-thread-uuid-1234", msg)
        self.assertIn("/swarm", msg)
        self.assertIn("/run-workflow", msg)
        self.assertIn("/session-init", msg)
        self.assertIn("session-memory-workflow", msg)
        self.assertNotIn("Turn #", msg)
        self.assertNotIn("严禁执行 /init", msg)
        self.assertNotIn("[Plugin: task-loop | 专题会话约束规则]", msg)

        empty_ws = tempfile.mkdtemp(prefix="test_hooks_empty_")
        try:
            empty_res = process_inject_payload({
                "vendor": "antigravity",
                "conversationId": "any-uuid-0000",
                "workspacePaths": [empty_ws],
                "isTest": True
            })
            self.assertEqual(empty_res.get("injectSteps"), [])
        finally:
            shutil.rmtree(empty_ws, ignore_errors=True)

    def test_pre_tool_use_read_tool(self):
        payload = {
            "vendor": "antigravity",
            "conversationId": "hook-topic-uuid-5678",
            "workspacePaths": [self.temp_dir],
            "toolCall": {
                "name": "view_file",
                "args": {
                    "AbsolutePath": os.path.join(self.temp_dir, "secret.env")
                }
            }
        }
        res = process_allowlist_payload(payload)
        self.assertEqual(res["decision"], "allow")

    def test_pre_tool_use_write_allowed(self):
        payload = {
            "vendor": "antigravity",
            "conversationId": "hook-topic-uuid-5678",
            "workspacePaths": [self.temp_dir],
            "toolCall": {
                "name": "replace_file_content",
                "args": {
                    "TargetFile": os.path.join(self.temp_dir, "docs", "memory", "hook.md"),
                    "Instruction": "update"
                }
            }
        }
        res = process_allowlist_payload(payload)
        self.assertEqual(res["decision"], "allow")

    def test_pre_tool_use_write_dir_allowed(self):
        payload = {
            "vendor": "antigravity",
            "conversationId": "hook-topic-uuid-5678",
            "workspacePaths": [self.temp_dir],
            "toolCall": {
                "name": "write_to_file",
                "args": {
                    "TargetFile": os.path.join(self.temp_dir, "scripts", "hooks", "test.py"),
                    "CodeContent": "# test"
                }
            }
        }
        res = process_allowlist_payload(payload)
        self.assertEqual(res["decision"], "allow")

    def test_pre_tool_use_write_denied(self):
        payload = {
            "vendor": "antigravity",
            "conversationId": "hook-topic-uuid-5678",
            "workspacePaths": [self.temp_dir],
            "toolCall": {
                "name": "write_to_file",
                "args": {
                    "TargetFile": os.path.join(self.temp_dir, "src", "auth", "dangerous.py"),
                    "CodeContent": "# dangerous"
                }
            }
        }
        res = process_allowlist_payload(payload)
        self.assertEqual(res["decision"], "deny")
        self.assertIn("不在当前任务白名单", res["reason"])

    def test_pre_tool_use_prefix_collision(self):
        # 1. Directory prefix collision: 'scripts/hooks-evil/hack.py' vs 'scripts/hooks/'
        payload1 = {
            "vendor": "antigravity",
            "conversationId": "hook-topic-uuid-5678",
            "workspacePaths": [self.temp_dir],
            "toolCall": {
                "name": "write_to_file",
                "args": {
                    "TargetFile": os.path.join(self.temp_dir, "scripts", "hooks-evil", "hack.py"),
                    "CodeContent": "# hack"
                }
            }
        }
        res1 = process_allowlist_payload(payload1)
        self.assertEqual(res1["decision"], "deny")

        # 2. File prefix collision: 'contracts/rules.json.bak' vs 'contracts/rules.json'
        payload2 = {
            "vendor": "antigravity",
            "conversationId": "hook-topic-uuid-5678",
            "workspacePaths": [self.temp_dir],
            "toolCall": {
                "name": "write_to_file",
                "args": {
                    "TargetFile": os.path.join(self.temp_dir, "contracts", "rules.json.bak"),
                    "CodeContent": "# backup"
                }
            }
        }
        res2 = process_allowlist_payload(payload2)
        self.assertEqual(res2["decision"], "deny")

    def test_pre_tool_use_path_traversal(self):
        # Traversal hopping out of allowlist
        payload_bad = {
            "vendor": "antigravity",
            "conversationId": "hook-topic-uuid-5678",
            "workspacePaths": [self.temp_dir],
            "toolCall": {
                "name": "write_to_file",
                "args": {
                    "TargetFile": os.path.join(self.temp_dir, "scripts", "hooks", "..", "..", "src", "secret.py"),
                    "CodeContent": "# secret"
                }
            }
        }
        res_bad = process_allowlist_payload(payload_bad)
        self.assertEqual(res_bad["decision"], "deny")

        # Safe traversal inside allowlist
        payload_good = {
            "vendor": "antigravity",
            "conversationId": "hook-topic-uuid-5678",
            "workspacePaths": [self.temp_dir],
            "toolCall": {
                "name": "write_to_file",
                "args": {
                    "TargetFile": os.path.join(self.temp_dir, "scripts", "hooks", "sub", "..", "normalized.py"),
                    "CodeContent": "# safe"
                }
            }
        }
        res_good = process_allowlist_payload(payload_good)
        self.assertEqual(res_good["decision"], "allow")

    def test_pre_tool_use_mixed_slashes_and_case(self):
        if sys.platform == "win32":
            mixed_target = self.temp_dir.upper() + "/scripts\\hooks/mixed\\case.py"
        else:
            mixed_target = self.temp_dir + "/scripts//hooks///mixed/case.py"
        payload = {
            "vendor": "antigravity",
            "conversationId": "hook-topic-uuid-5678",
            "workspacePaths": [self.temp_dir],
            "toolCall": {
                "name": "write_to_file",
                "args": {
                    "TargetFile": mixed_target,
                    "CodeContent": "# mixed"
                }
            }
        }
        res = process_allowlist_payload(payload)
        self.assertEqual(res["decision"], "allow")

    def test_pre_tool_use_unc_path(self):
        unc_good = "\\\\?\\" + os.path.join(self.temp_dir, "scripts", "hooks", "unc.py")
        payload_good = {
            "vendor": "antigravity",
            "conversationId": "hook-topic-uuid-5678",
            "workspacePaths": [self.temp_dir],
            "toolCall": {
                "name": "write_to_file",
                "args": {
                    "TargetFile": unc_good,
                    "CodeContent": "# unc"
                }
            }
        }
        self.assertEqual(process_allowlist_payload(payload_good)["decision"], "allow")

        unc_bad = "\\\\?\\" + os.path.join(self.temp_dir, "src", "unc_bad.py")
        payload_bad = {
            "vendor": "antigravity",
            "conversationId": "hook-topic-uuid-5678",
            "workspacePaths": [self.temp_dir],
            "toolCall": {
                "name": "write_to_file",
                "args": {
                    "TargetFile": unc_bad,
                    "CodeContent": "# evil"
                }
            }
        }
        self.assertEqual(process_allowlist_payload(payload_bad)["decision"], "deny")

    def test_pre_tool_use_symlink_escape(self):
        src_dir = os.path.join(self.temp_dir, "src")
        os.makedirs(src_dir, exist_ok=True)
        hooks_dir = os.path.join(self.temp_dir, "scripts", "hooks")
        os.makedirs(hooks_dir, exist_ok=True)

        link_path = os.path.join(hooks_dir, "escape_link")
        link_created = False
        try:
            if sys.platform == "win32":
                import _winapi
                _winapi.CreateJunction(src_dir, link_path)
            else:
                os.symlink(src_dir, link_path)
            link_created = True
        except Exception:
            pass

        if link_created:
            payload = {
                "vendor": "antigravity",
                "conversationId": "hook-topic-uuid-5678",
                "workspacePaths": [self.temp_dir],
                "toolCall": {
                    "name": "write_to_file",
                    "args": {
                        "TargetFile": os.path.join(link_path, "evil.py"),
                        "CodeContent": "# escape"
                    }
                }
            }
            res = process_allowlist_payload(payload)
            self.assertEqual(res["decision"], "deny")
            self.assertIn("不在当前任务白名单", res["reason"])

    def test_vendor_aliases_contract(self):
        import enforce_allowlist
        aliases = enforce_allowlist.VENDOR_ALIASES
        self.assertEqual(aliases.get("agy"), "antigravity")
        self.assertEqual(aliases.get("z-code"), "zcode")
        self.assertEqual(aliases.get("claude-code"), "claude")
        self.assertEqual(aliases.get("claudecode"), "claude")

    def test_agy2_real_uuid_and_native_tools(self):
        real_unreg_uuid = "11111111-2222-4333-8444-555555555555"
        real_topic_uuid = "22222222-3333-4444-8555-666666666666"
        sessions_path = os.path.join(self.agent_dir, "sessions.json")
        with open(sessions_path, "r", encoding="utf-8") as f:
            s_data = json.load(f)
        s_data["sessions"].append({
            "session_id": real_topic_uuid,
            "title": "[钩子专题] AGY 2.0",
            "module_key": "hook",
            "memory_docs": ["docs/memory/hook.md"],
            "is_main": False,
        })
        with open(sessions_path, "w", encoding="utf-8") as f:
            json.dump(s_data, f, indent=2)

        todo_path = os.path.join(self.agent_dir, "todo.json")
        with open(todo_path, "r", encoding="utf-8") as f:
            t_data = json.load(f)
        t_data["items"].append({
            "id": "TASK-AGY2-01",
            "title": "验证 AGY 2.0 Hook",
            "assignee_thread_id": real_topic_uuid,
            "status": "in_progress",
            "allowlist": ["docs/memory/hook.md", "scripts/hooks/"],
        })
        with open(todo_path, "w", encoding="utf-8") as f:
            json.dump(t_data, f, indent=2)

        inj_res = process_inject_payload({
            "conversationId": real_topic_uuid,
            "workspacePaths": [self.temp_dir],
            "cwd": self.temp_dir,
            "hookEventName": "PreInvocation",
            "invocationNum": 1,
            "isTest": True,
        }, env={}, argv=["inject_session_context.py"])
        self.assertIn("injectSteps", inj_res)
        self.assertEqual(len(inj_res["injectSteps"]), 1)
        self.assertIn(real_topic_uuid, inj_res["injectSteps"][0]["ephemeralMessage"])

        unreg_res = process_inject_payload({
            "conversationId": real_unreg_uuid,
            "workspacePaths": [self.temp_dir],
            "cwd": self.temp_dir,
            "hookEventName": "PreInvocation",
            "invocationNum": 1,
            "isTest": True,
        }, env={}, argv=["inject_session_context.py", "--vendor", "antigravity"])
        self.assertEqual(len(unreg_res["injectSteps"]), 1)
        self.assertIn("未注册会话", unreg_res["injectSteps"][0]["ephemeralMessage"])

        write_deny = process_allowlist_payload({
            "conversationId": real_topic_uuid,
            "workspacePaths": [self.temp_dir],
            "cwd": self.temp_dir,
            "hookEventName": "PreToolUse",
            "toolCall": {
                "name": "write_file",
                "args": {"Path": os.path.join(self.temp_dir, "src", "forbidden.py"), "Content": "# x"},
            },
        }, env={}, argv=["enforce_allowlist.py", "--vendor", "antigravity"])
        self.assertEqual(write_deny["decision"], "deny")
        self.assertNotIn("hookSpecificOutput", write_deny)

        edit_allow = process_allowlist_payload({
            "conversationId": real_topic_uuid,
            "workspacePaths": [self.temp_dir],
            "cwd": self.temp_dir,
            "hookEventName": "PreToolUse",
            "toolCall": {
                "name": "edit_file",
                "args": {"Path": os.path.join(self.temp_dir, "scripts", "hooks", "ok.py")},
            },
        }, env={}, argv=["enforce_allowlist.py"])
        self.assertEqual(edit_allow["decision"], "allow")

        batch_deny = process_allowlist_payload({
            "conversationId": real_topic_uuid,
            "workspacePaths": [self.temp_dir],
            "cwd": self.temp_dir,
            "hookEventName": "PreToolUse",
            "toolCall": {
                "name": "mcp_agy-fast_fast_apply_edits",
                "args": {
                    "cwd": self.temp_dir,
                    "edits": [
                        {"path": "scripts/hooks/ok.py"},
                        {"path": "src/sneaky_out_of_allowlist.py"},
                    ],
                },
            },
        }, env={}, argv=["enforce_allowlist.py", "--vendor", "antigravity"])
        self.assertEqual(batch_deny["decision"], "deny")
        self.assertIn("sneaky_out_of_allowlist.py", batch_deny["reason"])

        batch_allow = process_allowlist_payload({
            "conversationId": real_topic_uuid,
            "workspacePaths": [self.temp_dir],
            "cwd": self.temp_dir,
            "hookEventName": "PreToolUse",
            "toolCall": {
                "name": "mcp_agy-fast_fast_apply_edits",
                "args": {
                    "cwd": self.temp_dir,
                    "edits": [
                        {"path": "scripts/hooks/ok.py"},
                        {"path": "docs/memory/hook.md"},
                    ],
                },
            },
        }, env={}, argv=["enforce_allowlist.py", "--vendor", "antigravity"])
        self.assertEqual(batch_allow["decision"], "allow")

    def test_coexistence_and_active_task_scoped_gate(self):
        # 1. Main session direct business code edit -> allow in default mode; deny under TASK_LOOP_STRICT_GATE=1
        main_payload = {
            "conversationId": "main-thread-uuid-1234",
            "workspacePaths": [self.temp_dir],
            "cwd": self.temp_dir,
            "hookEventName": "PreToolUse",
            "toolCall": {
                "name": "write_file",
                "args": {"Path": os.path.join(self.temp_dir, "src", "main_direct.py"), "Content": "# ok"},
            },
        }
        self.assertEqual(
            process_allowlist_payload(main_payload, env={"TASK_LOOP_ALLOWLIST": ""}, argv=["enforce_allowlist.py", "--vendor", "antigravity"])["decision"],
            "allow",
        )
        self.assertEqual(
            process_allowlist_payload(main_payload, env={"TASK_LOOP_ALLOWLIST": "", "TASK_LOOP_STRICT_GATE": "1"}, argv=["enforce_allowlist.py", "--vendor", "antigravity"])["decision"],
            "deny",
        )

        # 2. Unregistered /swarm, /run-workflow, invoke_subagent worker -> allow in default mode; deny under strict mode
        swarm_uuid = "33333333-4444-4555-8666-777777777777"
        for tool_call in [
            {"name": "write_file", "args": {"Path": os.path.join(self.temp_dir, "src", "swarm_worker.py"), "Content": "# s"}},
            {"name": "edit_file", "args": {"Path": os.path.join(self.temp_dir, "src", "workflow_step.py")}},
            {"name": "mcp_agy-fast_fast_apply_edits", "args": {"cwd": self.temp_dir, "edits": [{"path": "src/subagent.py"}]}},
        ]:
            worker_payload = {
                "conversationId": swarm_uuid,
                "workspacePaths": [self.temp_dir],
                "cwd": self.temp_dir,
                "hookEventName": "PreToolUse",
                "toolCall": tool_call,
            }
            self.assertEqual(
                process_allowlist_payload(worker_payload, env={"TASK_LOOP_ALLOWLIST": ""}, argv=["enforce_allowlist.py"])["decision"],
                "allow",
            )
            self.assertEqual(
                process_allowlist_payload(worker_payload, env={"TASK_LOOP_ALLOWLIST": "", "TASK_LOOP_STRICT_GATE": "1"}, argv=["enforce_allowlist.py"])["decision"],
                "deny",
            )

        # 3. Idle topic without active task -> allow in default mode; deny under strict mode
        idle_payload = {
            "conversationId": "idle-topic-uuid-7777",
            "workspacePaths": [self.temp_dir],
            "cwd": self.temp_dir,
            "hookEventName": "PreToolUse",
            "toolCall": {"name": "write_file", "args": {"Path": os.path.join(self.temp_dir, "src", "idle_ok.py"), "Content": "# ok"}},
        }
        self.assertEqual(
            process_allowlist_payload(idle_payload, env={"TASK_LOOP_ALLOWLIST": ""}, argv=["enforce_allowlist.py", "--vendor", "antigravity"])["decision"],
            "allow",
        )
        self.assertEqual(
            process_allowlist_payload(idle_payload, env={"TASK_LOOP_ALLOWLIST": "", "TASK_LOOP_STRICT_GATE": "1"}, argv=["enforce_allowlist.py", "--vendor", "antigravity"])["decision"],
            "deny",
        )

        # 4. Active task claimed via dispatch/*.json -> enforces allowlist strictly
        dispatch_dir = os.path.join(self.agent_dir, "dispatch")
        os.makedirs(dispatch_dir, exist_ok=True)
        with open(os.path.join(dispatch_dir, "run-dispatch-01.json"), "w", encoding="utf-8") as f:
            json.dump({
                "task_id": "TASK-DISPATCH-01",
                "target_thread_id": "idle-topic-uuid-7777",
                "allowlist": ["scripts/dispatch_only/"],
                "created_at": "2026-12-07T00:00:00Z",
            }, f, indent=2)

        self.assertEqual(
            process_allowlist_payload({
                "conversationId": "idle-topic-uuid-7777",
                "workspacePaths": [self.temp_dir],
                "cwd": self.temp_dir,
                "hookEventName": "PreToolUse",
                "toolCall": {"name": "write_file", "args": {"Path": os.path.join(self.temp_dir, "scripts", "dispatch_only", "ok.py"), "Content": "# ok"}},
            }, env={"TASK_LOOP_ALLOWLIST": ""}, argv=["enforce_allowlist.py", "--vendor", "antigravity"])["decision"],
            "allow",
        )
        dispatch_deny = process_allowlist_payload({
            "conversationId": "idle-topic-uuid-7777",
            "workspacePaths": [self.temp_dir],
            "cwd": self.temp_dir,
            "hookEventName": "PreToolUse",
            "toolCall": {"name": "edit_file", "args": {"Path": os.path.join(self.temp_dir, "src", "out_of_dispatch.py")}},
        }, env={"TASK_LOOP_ALLOWLIST": ""}, argv=["enforce_allowlist.py", "--vendor", "antigravity"])
        self.assertEqual(dispatch_deny["decision"], "deny")
        self.assertIn("ALLOWLIST_EXPANSION_REQUEST", dispatch_deny["reason"])

        # 5. Active task via TASK_LOOP_ALLOWLIST on unregistered worker -> enforces allowlist strictly
        env_allow = process_allowlist_payload({
            "conversationId": swarm_uuid,
            "workspacePaths": [self.temp_dir],
            "cwd": self.temp_dir,
            "hookEventName": "PreToolUse",
            "toolCall": {"name": "write_file", "args": {"Path": os.path.join(self.temp_dir, "scripts", "hooks", "worker_ok.py"), "Content": "# ok"}},
        }, env={"TASK_LOOP_ALLOWLIST": '["scripts/hooks/"]'}, argv=["enforce_allowlist.py", "--vendor", "antigravity"])
        self.assertEqual(env_allow["decision"], "allow")

        env_deny = process_allowlist_payload({
            "conversationId": swarm_uuid,
            "workspacePaths": [self.temp_dir],
            "cwd": self.temp_dir,
            "hookEventName": "PreToolUse",
            "toolCall": {"name": "mcp_agy-fast_fast_apply_edits", "args": {"cwd": self.temp_dir, "edits": [{"path": "src/worker_oob.py"}]}},
        }, env={"TASK_LOOP_ALLOWLIST": '["scripts/hooks/"]'}, argv=["enforce_allowlist.py", "--vendor", "antigravity"])
        self.assertEqual(env_deny["decision"], "deny")
        self.assertIn("ALLOWLIST_EXPANSION_REQUEST", env_deny["reason"])


if __name__ == "__main__":
    unittest.main()
