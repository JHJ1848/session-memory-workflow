---
name: memory-init
plugin: session-memory-workflow
description: "[session-memory-workflow] 用户明确要求初始化、迁移或补齐项目记忆时使用。"
---

# 记忆初始化与建档

先告知用户 `inspect` 返回的目录提醒。正式初始化会迁移旧目录、合并双目录或新建缺失目录，完成后报告备份位置和冲突。

先确定工作区根的唯一主入口。主记忆写当前状态、关键约束、子项目导航和待办，已有子项目沿相对链接复用。专题写目标、适用范围、关键决定与依据、资料入口、缺口和验收条件。按项目选填流程、数据关系、代码、设计稿或交付物。未核实处写待确认。

脚本为 `skills/project-memory/scripts/project-memory.js`。每次显式传 `--project-root <目标项目根>`，先执行 `inspect` 核对状态，再执行获授权的 `init`。

- 出现 `requires_memory_mode` 时请用户确认。用 `--mode migrate` 迁移，`--mode keep` 保留旧正文，或在明确授权后用 `--mode reset --confirm-reset` 重置。迁移和重置会先备份。旧框架可通过 `get --mode keep` 只读检索。
- 框架 `ready` 后可用 `provision --module-key <key> --title "<标题>"` 建档。Key 使用 1–64 位小写字母、数字、连字符或下划线。重复调用保留已有正文。
- 以回执中的 `status`、`module_key` 和项目相对 `memory_doc` 核对结果。会话绑定由 `session-init` 或 `new-session` 处理。
