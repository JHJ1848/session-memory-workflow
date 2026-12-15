---
name: memory-put
plugin: session-memory-workflow
description: "[session-memory-workflow] 经用户确认后归档已证实的架构、功能变更或排障记录。"
---

# 归档项目记忆

重要决定按需保留依据、适用范围、未采纳方案及复核条件。区分用户明确否决、尚未选择和证据不足。回答业务问题不等于授权归档。见[追问示例](../memory-get/references/decision-checks.md)。

先核对受管证据、专题正文和现有记录。收尾向用户简述现状变化、待验收项和拟更新路径。只读任务或缺少授权时仅给脱敏建议。经确认后按[归档契约](references/archival-contract.md)同步受影响的正文和明细。跨项目通用经验用 `session-gotcha-extractor`。

新建变更明细用 `docs/change/<专题>/<功能点>_YYYY-MM-DD_中文简述.md`。功能点建议用 2–5 个汉字概括具体功能，优先沿用已有同功能前缀。归档确认前，向用户展示拟用文件名。遇到旧格式或同一功能的前缀不统一时，明确提醒用户调整为统一格式，并给出建议文件名。细节见[归档契约](references/archival-contract.md)。

```text
node <PLUGIN_ROOT>/skills/project-memory/scripts/project-memory.js put --project-root <项目根> --task <任务ID> --title <标题> --summary <摘要> --value <high|medium> --target "docs/change/<专题>/<功能点>_YYYY-MM-DD_中文简述.md" --confirmed
```

明细用 `--facts` 分段写依据，`--decision` 写处置，`--result` 写验证范围，`--notes` 写遗留项。核对回执和索引后，仅读主记忆和专题正文复述现状及待办。遗漏时报告缺口。缺少授权、证据或专题文档时停止写入。
