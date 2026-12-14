---
name: session-control
description: "[session-memory-workflow] 查询会话身份和登记，执行新建/删除归档/重命名/置顶分组/暂停(受限)/继续控制，或维护提供者与只读诊断时使用。"
---

# 会话控制（SMW 能力索引）

1. 区分宿主、项目根与已登记会话。查询读当前分区，正式绑定交 [session-init](../session-init/SKILL.md) 或 [new-session](../new-session/SKILL.md)。
2. 六大操作与实测边界（完整注册表见根 `SKILL.md` 与 `README.md`）：
   - **新建 / 删除归档 / 重命名 / 继续**：AGY 走 `manage_agy_conversation.{js,py}`、`ConversationService` 或 `agentapi`；Codex/Claude/ZCode 用各自原语。
   - **位置排序（部分支持）**：AGY 仅 `pinned`/`starred`/`conversationGroupId`，无侧边栏任意排序 RPC；看板拖拽见 `dashboard/index.html`。
   - **暂停（受限支持）**：无跨会话 HTTP pause RPC；仅 Python SDK `conversation.cancel()`、会内 `manage_subagents`/`manage_task` `kill` 或 `/swarm` 空闲等待。
3. **Codex。** 从 `vendors.codex.modules.<key>` 取 `id_kind: threadId` 绑定；用 `send_message_to_thread` 与 `wait_threads`，区分 `PENDING_CREATION`/`PREPARED_ONLY`。

```text
node "<plugin-root>/scripts/query_task_loop_state.js" --workspace "<project-root>" --vendor codex --key "modules.<key>"
```

派单见 [session-memory-workflow](../session-memory-workflow/SKILL.md)；原语契约见 [Codex SDK](../../references/sdk/codex.md) 与 [SDK 索引](../../references/sdk/README.md)。
