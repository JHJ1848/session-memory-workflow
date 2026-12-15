---
name: session-memory-workflow
description: "[session-memory-workflow] 打开或刷新项目状态、任务排查和记忆框架，编排任务与会话。"
---

# 工作流与协同编排（SMW / session-memory-workflow）

接入时用 `node scripts/state_directory.js <项目根>` 检查。发现旧目录、双目录或缺失时向用户提示迁移、合并或新建。只读时不写。获授权后加 `--apply`，核对冲突和备份，再用新版目录。

明确要求时启用。旧 explore 只读取证，discuss 仅讨论。旧 dev、bugfix、bugfix-dev 按授权范围执行，先核实历史意图，按正常入口验收。
遇到历史约束或证据冲突，先核实，再说明影响和建议。只问会改变本次决定的未知项，继续不受影响的工作。见[追问示例](../memory-get/references/decision-checks.md)。
需长期续接时先查当前宿主绑定，复用已有专题。按需使用 [session-init](../session-init/SKILL.md)、[new-session](../new-session/SKILL.md)、[rebuild-session](../rebuild-session/SKILL.md)。不跨宿主复用身份。

打开或刷新[项目状态](references/project-panel.md)时用 Codex 右侧文件标签页。

## 独立任务与派单

- 开单或派单须写明标题、用户原意、目标、`EXPLORE`/`WORK`、相对路径 Allowlist 与验收条件。
- 当前会话开单就地执行或交草稿；派给已有专题时按[派遣手册](references/dispatch-runtime.md)选轻量发信或可选文件状态机并核验交付。

## 记忆闭环与底层机制

- 从 [memory-get](../memory-get/SKILL.md) 查现状与待办。缺框架时按授权 [初始化](../memory-init/SKILL.md)。收尾只提示脱敏差异，确认后 [归档](../memory-put/SKILL.md)。只读任务不写入。
- 会话控制见 [session-control](../session-control/SKILL.md) 与 [SDK 索引](../../references/sdk/README.md)；Hook 门禁见[派单契约](../../references/dispatch-contract.md)。
