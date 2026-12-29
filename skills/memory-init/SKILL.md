---
name: memory-init
plugin: session-memory-workflow
description: "[session-memory-workflow] 用户明确要求初始化、迁移或补齐项目记忆时使用。"
---

# 记忆初始化与建档

先告知用户 `inspect` 返回的目录提醒。正式初始化会迁移旧目录、合并双目录或新建缺失目录，完成后报告备份位置和冲突。

先确定工作区根。所有方向共读一份 `docs/PRODUCT.md`，用两三句话说明服务对象、能做到什么和当前限制。主记忆保留约束、导航和待办，逐个业务模块保留契约、依据与验收缺口。子项目沿根索引复用，方向调整不搬动文档。

脚本为 `skills/project-memory/scripts/project-memory.js`。每次显式传 `--project-root <目标项目根>`，先执行 `inspect` 核对状态，再执行获授权的 `init`。

- `init --product "<经核实的短文>"` 仅在缺失时建概述。不确定时只留待补充。用 `product` 查看，已确认更新用 `product --summary "<新概述>" --revision <取得的版本> --confirmed`，单段最多 300 字。旧文档标为 manual 时保留原文。
- 出现 `requires_memory_mode` 时请用户确认。用 `--mode migrate` 迁移，`--mode keep` 保留旧正文，或在明确授权后用 `--mode reset --confirm-reset` 重置。迁移和重置会先备份。旧框架可通过 `get --mode keep` 只读检索。
- 框架 `ready` 后可用 `provision --module-key <key> --title "<标题>"` 建档。Key 使用 1–64 位小写字母、数字、连字符或下划线。重复调用保留已有正文。
- 以回执中的 `status`、`module_key` 和项目相对 `memory_doc` 核对结果。会话绑定由 `session-init` 或 `new-session` 处理。
