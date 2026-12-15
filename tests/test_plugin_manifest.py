import os
import re
import json
import unittest

RELEASE_VERSION = "1.9.0"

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

    def test_no_lifecycle_components(self):
        for path in ("hooks.json", "hooks", "scripts/hooks", "templates/prompt_templates.json"):
            self.assertFalse(os.path.exists(os.path.join(self.root_dir, path)), path)
        for path in ("plugin.json", ".claude-plugin/plugin.json", ".codex-plugin/plugin.json", ".zcode-plugin/plugin.json"):
            with open(os.path.join(self.root_dir, path), encoding="utf-8") as stream:
                data = json.load(stream)
            self.assertNotIn("hooks", data)
            self.assertNotIn("hooks", data.get("capabilities", {}))

    def test_rules_exist(self):
        rules_path = os.path.join(self.root_dir, "rules", "task-loop-governance.md")
        self.assertTrue(os.path.exists(rules_path), "rules/task-loop-governance.md must exist")

    def test_independent_skills_exist(self):
        expected_skills = [
            "session-memory-workflow",
            "session-control",
            "session-init",
            "new-session",
            "rebuild-session",
            "memory-get",
            "memory-put",
            "memory-init",
        ]
        with open(os.path.join(self.root_dir, "plugin.json"), "r", encoding="utf-8") as f:
            plugin_data = json.load(f)
        self.assertEqual(
            plugin_data["capabilities"]["skills"],
            [f"skills/{name}" for name in expected_skills],
            "plugin.json capabilities.skills must declare the exact 8 integrated skills",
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

if __name__ == "__main__":
    unittest.main()
