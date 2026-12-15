---
name: session-init
description: "[session-memory-workflow] 预览、初始化或修复当前宿主的 Main 注册和专题会话绑定。"
---

# 会话初始化

向用户展示预览返回的目录提醒。正式初始化统一使用 `.agents/session-memory-workflow/`，旧目录迁移、双目录合并、无目录新建。报告备份与冲突，旧目录不再作为写入目标。

1. 核对目标项目与记忆状态。新项目先用 [memory-init](../memory-init/SKILL.md)，已有项目沿用 `module_key` 和相对 `memory_doc`。
2. 运行只读预览，核对建议 Main、已有绑定与缺失专题。按需加 `--vendor`、`--current-session` 或 `--main-session`。Codex 先确定项目显示名，预览和正式初始化均传 `--project-name "<项目显示名>"`。

```text
node "<plugin-root>/scripts/init_task_loop.js" --workspace "<project-root>" --dry-run
```

3. 获授权后去掉 `--dry-run`，复用可续接绑定。Codex 由已登记 Main 按 [Desktop 创建契约](../../references/sdk/codex.md#411-init-与-new-session-的-codex-主动创建步骤) 处理待创建项，收到正式 `threadId` 再绑定。再次查询确认结果。
4. **Codex Main 命名。** 显示名优先用用户指定的中文名或英文名，其次用 Codex 项目显示名，缺失时用项目根目录名。预览显示 `[Main] <项目显示名>`。正式绑定核验后，用宿主 `set_thread_title` 同步该标题；工具不可用时报告标题待同步。

缺 Node.js 时用同名 Python 脚本。旧 `/init` 请求转到本入口，保留原 CLI。长期专题按 `[序号]-[xxx]` 命名，总入口与编排分流见 [session-memory-workflow](../session-memory-workflow/SKILL.md)。
