---
name: memory-get
plugin: session-memory-workflow
description: "[session-memory-workflow] 只读获取任务所需的项目规则、专题知识或历史变更。"
---

# 读取项目记忆

如返回 `state_directory.message`，向用户提示一次目录状态，不在只读检索时迁移或新建。

先查事实，再判断是否需要追问。核对结论的适用对象、时间和验收证据。历史、已替代或到期记录只作线索。证据与要求冲突时指出具体后果，给出建议，只问一个能改变行动的问题。无影响则继续。按需读[判断与示例](references/decision-checks.md)。

从工作区根的项目规则和 `docs/MEMORY.md` 进入，按链接读对应专题正文，先回答现状、约束和待办。前后端独立记忆沿原链接按需查阅。仅核实证据、历史取舍或接口细节时追到明细。遇到冲突标出来源和待核实项。

```text
node <PLUGIN_ROOT>/skills/project-memory/scripts/project-memory.js get --project-root <项目根> --query <关键词> --task <任务ID>
```

默认返回带来源的短摘要，未命中时换关键词或加 `--alias 别名`，按需用 `--full` 查看原始结果。已知专题时优先用 `get --target docs/memory/<专题>.md` 同时读主记忆和专题，跳过变更明细全文扫描。需要结构时用 `--tree`。旧记忆经确认保留时用 `--mode keep` 只读查询。返回 `not_ready` 时报告缺口，初始化或迁移走 `memory-init`。按需读[检索契约](references/framework-and-retrieval.md)。
