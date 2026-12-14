---
name: session-memory-workflow
description: "[session-memory-workflow] Session Memory Workflow (SMW) 全局工作流分流、多模式编排、独立任务定界与记忆闭环总入口。"
---

# 工作流与协同编排（SMW / session-memory-workflow）

按任务规模与持续性选型，不强制单一会话派单（总说明书见插件根 `SKILL.md` 与 `README.md`）：

1. **简单直改 / 单域排查**：直接处理，或按需走 [explore](../explore/SKILL.md)（取证）、[bugfix-dev](../bugfix-dev/SKILL.md)（开发修复）、[discuss](../discuss/SKILL.md)（短讨论）。
2. **并行扇出 / 流水线（AGY 原生推荐）**：多文件或阶段聚合任务用 `/run-workflow`。
3. **多角色协作 / 看板（AGY 原生推荐）**：多角色异步协同或沙箱隔离用 `/swarm` 或 `invoke_subagent`。
4. **长期领域沉淀 / 跨轮次 KV Cache**：复用或新建长期专题会话（[session-init](../session-init/SKILL.md) / [new-session](../new-session/SKILL.md) / [rebuild-session](../rebuild-session/SKILL.md)），查绑定用 [session-control](../session-control/SKILL.md)；命名采用 `[序号]-[xxx]`。

## 独立任务与派单

- 开单或派单须写明标题、用户原意、目标、`EXPLORE`/`WORK`、相对路径 Allowlist 与验收条件。
- 当前会话开单就地执行或交草稿；派给已有专题时每条 `WORK` 指定 `bugfix-dev`，按[派遣手册](references/dispatch-runtime.md)选轻量发信或可选文件状态机并核验交付。

## 记忆闭环与底层机制

- [memory-init](../memory-init/SKILL.md) -> [memory-get](../memory-get/SKILL.md) -> [memory-put](../memory-put/SKILL.md) -> [session-gotcha-extractor](../session-gotcha-extractor/SKILL.md)。
- 会话控制六大能力（新建/删除归档/重命名/置顶分组/暂停/继续）见 [session-control](../session-control/SKILL.md) 与 [SDK 索引](../../references/sdk/README.md)；Hook 门禁见[派单契约](../../references/dispatch-contract.md)。
