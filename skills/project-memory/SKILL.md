---
name: project-memory
plugin: session-memory-workflow
description: "[session-memory-workflow] 查找项目记忆入口、存放路径或任务证据管理方式。"
---

# 项目记忆

发现 `state_directory.message` 时告知用户。只读时仅提示，正式初始化统一迁移、合并或新建 `.agents/session-memory-workflow/`。单独整理目录用 `node <插件根>/scripts/state_directory.js <项目根> --apply`，无需新建会话。

用户要求检查记忆质量时运行 `node <PLUGIN_ROOT>/skills/project-memory/scripts/project-memory.js inspect --project-root <根> --review`。只读定位到期、待核实和替代链接异常的场景。按文件与行号核对证据，不据此自动改写或逐条追问。

- 初始化或建档用 [memory-init](../memory-init/SKILL.md)，读取用 [memory-get](../memory-get/SKILL.md)，获授权后归档用 [memory-put](../memory-put/SKILL.md)。
- 工作区根 `docs/MEMORY.md` 是唯一入口，保留当前状态、关键约束、导航和待办。子项目独立记忆用相对链接复用。专题正文维护目标、当前约定、决策依据、关键资料和缺口。按需补充数据流、表关系、代码入口或交付物。过程证据进 `docs/change/`。
- 临时证据归入 `.agents/project-memory/temp/<task>/`。使用 `skills/project-memory/scripts/project-memory.js` 的 `temp`、`draft`、`path`、`rotate` 或 `cleanup`，调用时指定目标 `--project-root`。归档前核对证据和用户授权。
