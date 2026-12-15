---
name: session-memory-workflow
description: "项目记忆、任务续接和会话交接。"
---

# Session Memory Workflow

通用版有 8 个入口。任务与面板用 `session-memory-workflow`。记忆管理用 `memory-init`、`memory-get`、`memory-put`。会话管理用 `session-init`、`new-session`、`rebuild-session`、`session-control`。AGY 安装包另附 `subagent`。

使用[主入口](skills/session-memory-workflow/SKILL.md)按需选择工作流。旧 `/init` 请求由 `session-init` 处理。原有记忆 CLI 和证据路径不变。经确认后由 `memory-put` 记录项目知识或可复用经验。

仅按授权范围执行。讨论和只读任务不写入。共享项目知识，按宿主隔离会话身份。任务交接见[派单契约](references/dispatch-contract.md)，安装和会话能力见 [README](README.md)。
