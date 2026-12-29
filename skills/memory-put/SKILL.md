---
name: memory-put
plugin: session-memory-workflow
description: "[session-memory-workflow] 经用户确认后归档已证实的架构、功能变更或排障记录。"
---

# 归档项目记忆

仅显式启用后在实质变化时提醒一次现状、待验收项和路径。只读或未授权只给脱敏建议，不自动归档。产品能力或限制变化时，确认后由一人维护 `docs/PRODUCT.md`。见[追问示例](../memory-get/references/decision-checks.md)。

先核对受管证据、专题正文与现有记录。重要决定保留依据、范围、备选取舍与复核条件，区分否决、待选与证据不足。确认后按[归档契约](references/archival-contract.md)同步正文和明细；临时证据用 `temp`、`draft` 或 `path`。

实际收尾可随 `put` 附 `--task-result accepted|failed|cancelled`。通过需 `--proof test|review|user|field`，待验收不填。

新建明细用 `docs/change/<专题>/<功能点>_YYYY-MM-DD_中文简述.md`（同功能沿用 2–5 字前缀）。确认前展示路径，旧格式不一时提醒并给建议名。

```text
node <PLUGIN_ROOT>/skills/project-memory/scripts/project-memory.js put --project-root <项目根> --task <任务ID> --title <标题> --summary <摘要> --value <high|medium> --target "docs/change/<专题>/<功能点>_YYYY-MM-DD_中文简述.md" --confirmed
```

用 `--facts`/`--decision`/`--result`/`--notes` 写依据、处置、验证与遗留项。按需给 `--scope`、`--valid-from`、`--valid-until`。索引用 Markdown 标题和列表，不新增或补回 `<!-- project-memory:... -->`，原有完整标记保留。核对回执和待办，缺授权、证据或专题时停写。

## 经验条目

经确认记录可复用经验时，按[条目契约](references/gotcha-contract.md)运行 `node <PLUGIN_ROOT>/skills/memory-put/scripts/gotcha.js append`（项目用 `--scope project --project-root <项目根>`，跨项目授权才用 `--scope global`），避免重复归档。
