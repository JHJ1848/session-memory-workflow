---
name: memory-get
plugin: session-memory-workflow
description: "[session-memory-workflow] 只读获取任务所需的项目规则、专题知识或历史变更。"
---

# 读取项目记忆

仅在当前 Skill 已启用且需要查现状或历史依据时按需调用，不后台自动运行。以下脚本相对插件根定位，项目根一律通过 `--project-root <项目根>` 显式传入。

查记忆入口、证据或质量时，先运行 `node <PLUGIN_ROOT>/skills/project-memory/scripts/project-memory.js inspect --project-root <项目根> --review`，只读报告失效链接、待复核场景与旧框架。临时证据位于 `.agents/project-memory/temp/<任务ID>/`。如返回 `state_directory.message`，仅向用户提示一次目录状态，不在只读检索时迁移或新建。

先查事实与证据，再决定执行或追问。核对结论的适用对象、时间、来源与验收边界；历史、已替代、待复核或旧框架记录只作线索，无证据时不声称现行。证据与要求冲突时指出后果、给出建议，只问一个会改变行动的问题，无影响则继续。按需读[判断与示例](references/decision-checks.md)。

从工作区根规则与 `docs/MEMORY.md` 进入，优先读当前专题正文，再按需沿链接查明细或独立子项目记忆。

```text
node <PLUGIN_ROOT>/skills/project-memory/scripts/project-memory.js get --project-root <项目根> --query <关键词或问题> --task <任务ID>
```

CLI 默认返回 `outcome`（`matched` / `partial` / `history_only` / `legacy_unmanaged` / `needs_review` / `navigation_only` / `no_match`）、依据、下一步与短摘要（默认最多 3 篇，`--limit` 可扩）。未命中或仅部分命中时换词、加 `--alias` 或用 `--target docs/memory/<专题>.md`；原文加 `--full`，结构树用 `--tree`，旧框架加 `--mode keep`。`not_ready` 时报告缺口，建档走 `memory-init`。见[检索契约](references/framework-and-retrieval.md)。
