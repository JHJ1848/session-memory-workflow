---
name: session-control
description: "[session-memory-workflow] 明确启用后，查找方向角色、核对任务边界、按风险监督或操作宿主会话。"
---

# 方向控制

用户可直接找执行人或总监。按[登记说明](../session-init/references/directions.md)查项目和厂商，可按方向、模块或正式 ID 筛选。多个方向命中时按职责定界，不按首条自动派发。

```text
node "<plugin-root>/scripts/directions.js" list --workspace "<项目根>" --vendor codex --module "<模块键>"
```

- 两方可按授权读 `docs/PRODUCT.md`、主记忆和跨模块资料。执行人写前使用 `check` 逐项核对任务与方向的交集。遇到越界、身份不明或职责冲突，停写并说明。
- 总监默认只读。用 `review --session <执行人ID> --event <事件>` 判断是否按授权唤醒总监。后台在方案定界、风险变更、阻塞或验收节点核对证据。需求改向 `redirect` 或移交 `handoff` 时核对最新边界和接收回执。普通进展不轮询。反馈风险、依据、需决策项，不代执行或自动归档。
- 使用[宿主原语](../../references/sdk/README.md)核实在线状态、续接、重命名或归档。Codex 用正式 `threadId` 定向发送。AGY 只用当前宿主身份，不承诺任意排序或跨会话暂停。破坏性操作单独核对授权。

[规划](../session-init/SKILL.md) · [绑定](../new-session/SKILL.md) · [换代](../rebuild-session/SKILL.md)
