---
name: project-memory
plugin: session-memory-workflow
description: "[session-memory-workflow] 查找项目记忆入口、存放路径或任务证据管理方式。"
---

# 项目记忆

- 初始化或建档用 [memory-init](../memory-init/SKILL.md)，读取用 [memory-get](../memory-get/SKILL.md)，获授权后归档用 [memory-put](../memory-put/SKILL.md)。
- 工作区根 `docs/MEMORY.md` 是唯一入口，保留当前状态、关键约束、导航和待办。前后端已有独立记忆时用相对链接复用。专题正文维护当前契约、数据流、表关系、代码入口和缺口。接口细节进 `docs/api/`，单次联调样本和证据进 `docs/change/`。
- 临时证据归入 `.agents/project-memory/temp/<task>/`。使用 `skills/project-memory/scripts/project-memory.js` 的 `temp`、`draft`、`path`、`rotate` 或 `cleanup`，调用时指定目标 `--project-root`。归档前核对证据和用户授权。
