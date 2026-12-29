import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]


class PublicPluginTest(unittest.TestCase):
    def test_public_archive_is_standalone(self):
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / "public.zip"
            subprocess.run([sys.executable, ROOT / "scripts/export_public_plugin.py", archive],
                           check=True, capture_output=True)
            with ZipFile(archive) as package:
                names = package.namelist()
                self.assertIsNone(package.testzip())
                self.assertFalse(any("hook" in name.lower() for name in names))
                self.assertEqual([n for n in names if n.endswith("plugin.json")], [".codex-plugin/plugin.json"])
                manifest = json.loads(package.read(".codex-plugin/plugin.json"))
                self.assertTrue({"hooks", "apps", "mcpServers", "extensions"}.isdisjoint(manifest))
                full = json.loads((ROOT / ".codex-plugin/plugin.json").read_text(encoding="utf-8"))
                self.assertNotIn("hooks", full)
                for key in ("name", "version", "author"):
                    self.assertEqual(manifest[key], full[key])
                for key in ("logo", "composerIcon"):
                    icon = manifest["interface"][key].removeprefix("./")
                    self.assertEqual(package.read(icon), (ROOT / icon).read_bytes())
                package.extractall(tmp)
            skill = Path(tmp) / "skills" / manifest["name"]
            for doc in skill.rglob("*.md"):
                body = doc.read_text(encoding="utf-8")
                for target in re.findall(r"\]\(([^)]+)\)", body):
                    self.assertTrue((doc.parent / target).is_file(), target)
                self.assertNotRegex(body, r"<PLUGIN_ROOT>|session-gotcha-extractor|session-init")
            workspace = Path(tmp) / "workspace"
            workspace.mkdir()

            def run(script, *args):
                return subprocess.check_output(["node", skill / "scripts" / script, *args], encoding="utf-8")

            cli = "project-memory.js"
            root = ["--project-root", workspace]
            self.assertEqual(json.loads(run(cli, "inspect", *root))["status"], "inspected")
            self.assertFalse(list(workspace.iterdir()))
            self.assertEqual(json.loads(run(cli, "init", *root, "--product", "本地测试项目。"))["status"], "initialized")
            self.assertEqual(json.loads(run(cli, "product", *root))["summary"], "本地测试项目。")
            self.assertNotIn("enabled", json.loads(run("activity.js", "report", "--workspace", workspace, "--json")))
            self.assertIn("--top-k", run("longmemeval.js", "--help"))
            miss = json.loads(run(cli, "get", *root, "--query", "火星旅游签证怎么办理"))
            self.assertEqual(miss["status"], "retrieved")
            self.assertEqual(miss["outcome"], "no_match")
            self.assertEqual(miss["documents"], [])
            run(cli, "path", *root, "--task", "check", "--node", "first",
                "--summary", "核对现场验收结论", "--status", "待确认")
            self.assertIn("核对现场验收结论", run("project_panel.js", workspace))
