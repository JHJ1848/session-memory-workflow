---
name: session-memory-workflow
description: "[session-memory-workflow] Session Memory Workflow (SMW) 全局工作流分流、多模式编排、独立任务定界与记忆闭环总入口。"
---

# 工作流与协同编排（SMW / session-memory-workflow）

用户明确要求时启用。旧 explore 只读取证，discuss 仅讨论。旧 dev、bugfix、bugfix-dev 按授权范围执行，先核实历史意图，按正常入口验收。
遇到历史约束或证据冲突，先核实，再说明影响和建议。只问会改变本次决定的未知项，继续不受影响的工作。见[追问示例](../memory-get/references/decision-checks.md)。
需长期续接时先查当前宿主绑定，复用已有专题。按需使用 [session-init](../session-init/SKILL.md)、[new-session](../new-session/SKILL.md)、[rebuild-session](../rebuild-session/SKILL.md)。不跨宿主复用身份。
总说明见根 SKILL.md 与 README.md。

## 独立任务与派单

- 开单或派单须写明标题、用户原意、目标、`EXPLORE`/`WORK`、相对路径 Allowlist 与验收条件。
- 当前会话开单就地执行或交草稿；派给已有专题时按[派遣手册](references/dispatch-runtime.md)选轻量发信或可选文件状态机并核验交付。

## 记忆闭环与底层机制

- 从 [memory-get](../memory-get/SKILL.md) 查现状与待办。缺框架时按授权 [初始化](../memory-init/SKILL.md)。收尾只提示脱敏差异，确认后 [归档](../memory-put/SKILL.md)。只读任务不写入。
- 会话控制六大能力（新建/删除归档/重命名/置顶分组/暂停/继续）见 [session-control](../session-control/SKILL.md) 与 [SDK 索引](../../references/sdk/README.md)；Hook 门禁见[派单契约](../../references/dispatch-contract.md)。
