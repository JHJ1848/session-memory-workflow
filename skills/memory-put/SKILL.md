---
name: memory-put
plugin: session-memory-workflow
description: "[session-memory-workflow] 经用户确认后归档已证实的架构、功能变更或排障记录。"
---

# 归档项目记忆

仅在当前 Skill 已启用且本次有影响后续判断的实质变化时，收尾给一次短提醒（现状变化、待验收项与拟更新路径），绝不声称自动执行或归档。只读或缺少授权仅给脱敏建议，回答业务问题不等于授权归档。脚本按插件根定位，项目根显式传 `--project-root <项目根>`。见[追问示例](../memory-get/references/decision-checks.md)。

先核对受管证据、专题正文与现有记录。重要决定按需保留依据、适用范围、备选取舍与复核条件，区分否决、待选和证据不足。经用户明确确认后按[归档契约](references/archival-contract.md)同步正文和明细。临时证据用 `temp`、`draft` 或 `path`。

新建明细用 `docs/change/<专题>/<功能点>_YYYY-MM-DD_中文简述.md`（功能点 2–5 汉字，沿用同功能前缀）。确认前展示拟用路径；遇旧格式或前缀不一时提醒并给建议文件名。见[归档契约](references/archival-contract.md)。

```text
node <PLUGIN_ROOT>/skills/project-memory/scripts/project-memory.js put --project-root <项目根> --task <任务ID> --title <标题> --summary <摘要> --value <high|medium> --target "docs/change/<专题>/<功能点>_YYYY-MM-DD_中文简述.md" --confirmed
```

用 `--facts` 写依据、`--decision` 写处置、`--result` 写验证范围、`--notes` 写遗留项。核对回执和索引后，仅读主记忆与专题正文复述现状及待办；缺少授权、证据或专题文档时停止写入。

## 经验条目

经确认记录可复用经验时，按[条目契约](references/gotcha-contract.md)运行 `node <PLUGIN_ROOT>/skills/memory-put/scripts/gotcha.js append`。项目经验用 `--scope project --project-root <项目根>`，明确授权跨项目才用 `--scope global`。避免重复归档。
