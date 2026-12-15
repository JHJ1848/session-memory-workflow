---
name: session-memory-workflow
description: "[session-memory-workflow] 打开或刷新项目状态、任务排查和记忆框架，编排任务与会话。"
---

# 工作流与协同编排（SMW / session-memory-workflow）

仅在当前 Skill 已启用时按需执行，不注册 Hook，不自动运行。脚本按插件根定位，项目根显式传入。接入先运行 `node <PLUGIN_ROOT>/scripts/state_directory.js <项目根>` 检查目录；只读不写，发现旧目录、双目录或缺失时提示一次，获授权后再加 `--apply`。

闭环主线：查现状与证据 -> 按授权执行 -> 仅在有实质变化时收尾提醒一次 -> 仅确认后归档。只读与讨论不写入；权限由宿主控制。遇历史约束或证据冲突，先核实来源与时效，再说明影响和建议，只问会改变决定的未知项。见[追问示例](../memory-get/references/decision-checks.md)。

需长期续接时先查当前宿主绑定并复用已有专题，按需用 [session-init](../session-init/SKILL.md)、[new-session](../new-session/SKILL.md)、[rebuild-session](../rebuild-session/SKILL.md)，不跨宿主复用身份。打开或刷新[项目状态](references/project-panel.md)用 Codex 右侧文件标签页。

## 独立任务与派单

- 开单或派单写明标题、用户原意、目标、`EXPLORE`/`WORK`、相对路径 Allowlist 与验收条件。
- 当前会话开单就地执行或交草稿；派给已有专题按[派遣手册](references/dispatch-runtime.md)选轻量发信或可选文件状态机并核验交付。

## 记忆与会话边界

- 按需调用 [memory-get](../memory-get/SKILL.md)（查现状与 `outcome`）、[memory-init](../memory-init/SKILL.md)（建档/迁移）与 [memory-put](../memory-put/SKILL.md)（确认后归档）。
- 会话控制见 [session-control](../session-control/SKILL.md) 与 [SDK 索引](../../references/sdk/README.md)；范围见[派单契约](../../references/dispatch-contract.md)。
