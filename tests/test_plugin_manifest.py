import os
import re
import json
import unittest

RELEASE_VERSION = "1.7.0-rc.1"

class TestPluginManifest(unittest.TestCase):
    def setUp(self):
        self.root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))

    def test_plugin_json_exists_and_valid(self):
        plugin_path = os.path.join(self.root_dir, "plugin.json")
        self.assertTrue(os.path.exists(plugin_path), "plugin.json must exist at root")
        with open(plugin_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        self.assertEqual(data.get("name"), "session-memory-workflow")
        self.assertEqual(data.get("version"), RELEASE_VERSION)
        self.assertTrue("capabilities" in data)
        self.assertIn("skills/subagent", data["capabilities"]["skills"])

    def test_release_candidate_versions_and_upgrade_identity(self):
        manifests = {
            ".codex-plugin/plugin.json": "session-memory-workflow",
            ".claude-plugin/plugin.json": "session-memory-workflow",
            ".zcode-plugin/plugin.json": "session-memory-workflow",
            ".codex-plugin/session-memory-workflow/plugin.json": "session-memory-workflow",
        }
        for relative_path, expected_name in manifests.items():
            with open(os.path.join(self.root_dir, relative_path), "r", encoding="utf-8") as f:
                manifest = json.load(f)
            self.assertEqual(manifest.get("name"), expected_name)
            self.assertEqual(manifest.get("version"), RELEASE_VERSION)

        for relative_path in (
            "marketplace.json",
            ".claude-plugin/marketplace.json",
            ".codex-plugin/session-memory-workflow/marketplace.json",
        ):
            with open(os.path.join(self.root_dir, relative_path), "r", encoding="utf-8") as f:
                marketplace = json.load(f)
            self.assertEqual(marketplace["metadata"].get("version"), RELEASE_VERSION)
            self.assertEqual(len(marketplace.get("plugins", [])), 1)
            self.assertEqual(marketplace["plugins"][0].get("source"), "./")

        with open(os.path.join(self.root_dir, "marketplace.json"), "r", encoding="utf-8") as f:
            root_marketplace = json.load(f)
        self.assertEqual(root_marketplace.get("name"), "session-memory-workflow")
        self.assertEqual(root_marketplace["plugins"][0].get("name"), "session-memory-workflow")
        with open(os.path.join(self.root_dir, "skills", "subagent", "agents", "openai.yaml"), "r", encoding="utf-8") as f:
            self.assertIn("allow_implicit_invocation: false", f.read())

    def test_hooks_json_exists_and_valid(self):
        hooks_path = os.path.join(self.root_dir, "hooks.json")
        self.assertTrue(os.path.exists(hooks_path), "hooks.json must exist at root")
        with open(hooks_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        self.assertTrue("session-context-injector" in data)
        self.assertTrue("allowlist-safety-gate" in data)

    def test_codex_user_prompt_hooks_include_intake_and_health(self):
        manifest_path = os.path.join(self.root_dir, ".codex-plugin", "plugin.json")
        self.assertTrue(os.path.exists(manifest_path), ".codex-plugin/plugin.json must exist")
        with open(manifest_path, "r", encoding="utf-8") as f:
            manifest = json.load(f)
        self.assertEqual(manifest.get("hooks"), "./hooks/codex-session-health.json")

        hooks_path = os.path.join(self.root_dir, "hooks", "codex-session-health.json")
        with open(hooks_path, "r", encoding="utf-8") as f:
            hooks = json.load(f)
        self.assertEqual(list(hooks["hooks"]), ["UserPromptSubmit"])
        commands = [hook for group in hooks["hooks"]["UserPromptSubmit"] for hook in group["hooks"]]
        self.assertEqual(len(commands), 1)
        self.assertEqual(commands[0]["command"], 'node "${PLUGIN_ROOT}/scripts/hooks/codex_main_intake.js"')
        with open(os.path.join(self.root_dir, "scripts", "hooks", "codex_main_intake.js"), "r", encoding="utf-8") as f:
            self.assertIn("require('./codex_session_health.js')", f.read())
        for script in ("codex_main_intake.js", "codex_session_health.js"):
            self.assertTrue(os.path.exists(os.path.join(self.root_dir, "scripts", "hooks", script)))

    def test_rules_exist(self):
        rules_path = os.path.join(self.root_dir, "rules", "task-loop-governance.md")
        self.assertTrue(os.path.exists(rules_path), "rules/task-loop-governance.md must exist")

    def test_independent_skills_exist(self):
        expected_skills = [
            "session-memory-workflow",
            "session-control",
            "subagent",
            "init",
            "session-init",
            "new-session",
            "rebuild-session",
            "discuss",
            "explore",
            "bugfix-dev",
            "project-memory",
            "memory-get",
            "memory-put",
            "memory-init",
            "session-gotcha-extractor",
        ]
        with open(os.path.join(self.root_dir, "plugin.json"), "r", encoding="utf-8") as f:
            plugin_data = json.load(f)
        self.assertEqual(
            plugin_data["capabilities"]["skills"],
            [f"skills/{name}" for name in expected_skills],
            "plugin.json capabilities.skills must declare the exact 15 integrated skills",
        )
        for skill_name in expected_skills:
            skill_path = os.path.join(self.root_dir, "skills", skill_name, "SKILL.md")
            self.assertTrue(os.path.exists(skill_path), f"skills/{skill_name}/SKILL.md must exist")
            with open(skill_path, "r", encoding="utf-8") as f:
                content = f.read()
            fm_match = re.match(r"^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)", content)
            self.assertIsNotNone(fm_match, f"skills/{skill_name}/SKILL.md must have valid YAML frontmatter")
            fm = fm_match.group(1)
            self.assertRegex(fm, rf"(?m)^name:\s*['\"]?{re.escape(skill_name)}['\"]?\s*$", f"skills/{skill_name}/SKILL.md name must match directory")
            self.assertRegex(fm, r"(?m)^description:\s*\S+", f"skills/{skill_name}/SKILL.md must declare non-empty description")
        merged_entry = os.path.join(self.root_dir, "skills", "session-memory-workflow", "SKILL.md")
        with open(merged_entry, "r", encoding="utf-8") as f:
            self.assertLessEqual(len(f.read().encode("utf-8")), 2048, "skills/session-memory-workflow/SKILL.md must fit within 2048 UTF-8 bytes")
        self.assertTrue(
            os.path.exists(os.path.join(self.root_dir, "skills", "session-memory-workflow", "references", "dispatch-runtime.md")),
            "skills/session-memory-workflow/references/dispatch-runtime.md must exist",
        )
        for retired_skill in ("hook", "workflow", "task-loop", "create-task"):
            self.assertFalse(
                os.path.exists(os.path.join(self.root_dir, "skills", retired_skill)),
                f"skills/{retired_skill} must NOT exist as an exposed skill",
            )

    def test_zcode_plugin_manifest_exists_and_valid(self):
        manifest_path = os.path.join(self.root_dir, ".zcode-plugin", "plugin.json")
        self.assertTrue(os.path.exists(manifest_path), ".zcode-plugin/plugin.json must exist")
        with open(manifest_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        import re
        self.assertIsNotNone(
            re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,127}", data.get("name", "")),
            ".zcode-plugin name must satisfy the ZCode manifest regex",
        )
        self.assertEqual(data.get("name"), "session-memory-workflow")
        self.assertTrue("skills" in data)

    def test_zcode_hooks_json_exists_and_valid(self):
        hooks_path = os.path.join(self.root_dir, "hooks", "hooks.json")
        self.assertTrue(os.path.exists(hooks_path), "hooks/hooks.json must exist for ZCode")
        with open(hooks_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        self.assertIn("hooks", data, "ZCode hooks.json must use the outer hooks wrapper")
        allowed_events = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PermissionRequest", "PostToolUse", "PostToolUseFailure", "Stop"]
        raw = json.dumps(data)
        for event_name, matchers in data["hooks"].items():
            self.assertIn(event_name, allowed_events, f"unsupported ZCode hook event: {event_name}")
            self.assertTrue(isinstance(matchers, list) and matchers, f"{event_name} must list matcher entries")
            for entry in matchers:
                self.assertTrue(entry.get("hooks"), f"{event_name} matcher must contain hook commands")
                for hook in entry["hooks"]:
                    self.assertIn(hook.get("type"), ("command", "process"))
                    if hook.get("type") == "command":
                        self.assertIsInstance(hook.get("timeout"), (int, float))
                        self.assertLess(hook.get("timeout"), 60)
                    self.assertTrue(
                        "${CLAUDE_PLUGIN_ROOT}" in hook.get("command", "") or "${ZCODE_PLUGIN_ROOT}" in hook.get("command", ""),
                        "plugin hook command must be plugin-root relative",
                    )
        for script in ("inject_session_context_zcode.js", "enforce_allowlist_zcode.js"):
            self.assertIn(script, raw, f"hooks/hooks.json must reference {script}")
            self.assertTrue(
                os.path.exists(os.path.join(self.root_dir, "scripts", "hooks", script)),
                f"scripts/hooks/{script} must exist",
            )

if __name__ == "__main__":
    unittest.main()
