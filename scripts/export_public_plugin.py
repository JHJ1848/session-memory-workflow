"""Build the public Skills only ZIP independently of the desktop plugin."""
import argparse
import io
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ".codex-plugin/plugin.json"
MEMORY = ROOT / "skills/project-memory"
ICON = "assets/smw-logo.jpg"


def public_manifest():
    full = json.loads((ROOT / MANIFEST).read_text(encoding="utf-8"))
    # Explicit allowlists: new desktop integrations must never propagate by default.
    result = {key: full[key] for key in ("name", "version", "author", "license", "skills")}
    result["description"] = "在本地项目中查看任务排查进度、检索记忆并经确认后归档变更。"
    interface = full["interface"]
    result["interface"] = {key: interface[key] for key in (
        "displayName", "shortDescription", "developerName", "category", "websiteURL",
        "supportURL", "defaultPrompt", "composerIcon", "logo")}
    result["interface"].update(
        capabilities=[],
        longDescription="面向开发者的本地项目记忆工具。按需查询专题、追溯设计决定和排查记录，生成任务状态快照。"
                        "经确认后初始化或归档。项目记忆建议 Node.js 20+（基础脚本 18+）和本地工作区，不提供后台提醒、会话控制或写入门禁。")
    if any(interface[key] != "./" + ICON for key in ("logo", "composerIcon")):
        raise ValueError("请核对公开包图标路径")
    return result


def guide(name):
    source = ROOT / "skills" / name / "SKILL.md"
    body = source.read_text(encoding="utf-8").split("\n---\n", 1)[1]
    return (body.replace("<PLUGIN_ROOT>/skills/project-memory/", "")
            .replace("skills/project-memory/scripts/", "scripts/")
            .replace("../memory-get/references/", "").replace("](references/", "](")
            .replace("会话绑定由 `session-init` 或 `new-session` 处理。", "")
            .split("## 经验条目", 1)[0]
            .strip() + "\n")


def build():
    manifest = public_manifest()
    skill = "skills/" + manifest["name"] + "/"
    data = io.BytesIO()
    with ZipFile(data, "w", compression=ZIP_DEFLATED) as archive:
        def include(source, target):
            file = ROOT / source
            if file.is_symlink() or not file.is_file() or ROOT not in file.resolve().parents:
                raise ValueError(f"非法来源 {file}")
            archive.writestr(target, file.read_bytes())

        archive.writestr(MANIFEST, json.dumps(manifest, ensure_ascii=False, indent=2))
        include(ICON, ICON)
        include("LICENSE", "LICENSE")
        include("templates/public-project-memory.md", skill + "SKILL.md")
        activity = (ROOT / "skills/session-memory-workflow/references/activity.md").read_text(encoding="utf-8")
        archive.writestr(skill + "references/activity.md", activity.replace("<PLUGIN_ROOT>/", ""))
        for name in ("memory-init", "memory-get", "memory-put"):
            archive.writestr(skill + "references/" + name + ".md", guide(name))
        for name, doc in (("memory-get", "decision-checks"), ("memory-get", "framework-and-retrieval"),
                          ("memory-put", "archival-contract")):
            include(f"skills/{name}/references/{doc}.md", skill + f"references/{doc}.md")

        # Keep the CLI and panel self-contained when the host extracts only the skill.
        include(MEMORY / "scripts/project-memory.js", skill + "scripts/project-memory.js")
        include("scripts/state_directory.js", skill + "scripts/state_directory.js")
        for script in ("project_panel", "queue_state", "activity", "longmemeval"):
            code = (ROOT / f"scripts/{script}.js").read_text(encoding="utf-8")
            archive.writestr(skill + f"scripts/{script}.js",
                             code.replace("../skills/project-memory/scripts/runtime/", "./runtime/"))
        for module in ("archive-retention", "cli", "constants", "errors", "filesystem", "framework",
                       "inspection", "lock", "markdown-outline", "records", "retrieval",
                       "retrieval-query", "retrieval-verdict", "scenes", "secret-inspection", "tasks", "product", "activity"):
            target = f"scripts/runtime/{module}.js"
            code = (MEMORY / target).read_text(encoding="utf-8")
            archive.writestr(skill + target, code.replace("../../../../scripts/", "../"))
    return data.getvalue()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    package = build()
    with args.output.open("xb") as stream:
        stream.write(package)
    print(args.output.resolve())
