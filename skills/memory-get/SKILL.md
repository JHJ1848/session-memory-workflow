---
name: memory-get
plugin: session-memory-workflow
description: "[session-memory-workflow] 只读获取任务所需的项目规则、专题知识或历史变更。"
---

# 读取项目记忆

显式启用后按需查证。

查记忆入口、证据或质量时，先运行 `node <PLUGIN_ROOT>/skills/project-memory/scripts/project-memory.js inspect --project-root <项目根> --review`，只读报告失效链接、待复核场景与旧框架。临时证据位于 `.agents/project-memory/temp/<任务ID>/`。如返回 `state_directory.message`，只提醒一次，不迁移或新建。

核对结论的适用对象、时间、来源与验收边界；历史、已替代、待复核或旧框架记录只作线索，无证据时不声称现行。证据与要求冲突时指出后果、给出建议，只问一个会改变行动的问题，无影响则继续。按需读[判断与示例](references/decision-checks.md)。

首次接手或产品有变时读工作区 `docs/PRODUCT.md` 短文。再从 `docs/MEMORY.md` 查业务模块和相关证据。可跨方向查阅授权资料，写权限另核对。历史时点用 `--as-of YYYY-MM-DD`，范围用 `--scope`。

```text
node <PLUGIN_ROOT>/skills/project-memory/scripts/project-memory.js get --project-root <项目根> --query <关键词或问题> --task <任务ID>
```

CLI 默认返回 `outcome`（`matched` / `partial` / `history_only` / `legacy_unmanaged` / `needs_review` / `navigation_only` / `no_match`）、依据、下一步与短摘要（默认最多 3 篇，`--limit` 可扩）。未命中或仅部分命中时换词、加 `--alias` 或用 `--target docs/memory/<专题>.md`；原文加 `--full`，结构树用 `--tree`，旧框架加 `--mode keep`。`not_ready` 时报告缺口，建档走 `memory-init`。有省略或关键缺口时，按 `--target <路径> --scene <完整标题>` 核对原文。保留临时措施、未解决和待验收事项。见[检索契约](references/framework-and-retrieval.md)。
