---
name: new-session
description: "[session-memory-workflow] 用户明确要求时，创建或绑定某方向的执行人或总监。"
---

# 方向会话

1. 按[登记说明](../session-init/references/directions.md)查指定项目、宿主、方向与角色。优先复用原生可续接会话，核对项目和身份。已有角色换代用 [rebuild-session](../rebuild-session/SKILL.md)。
2. 仅明确授权时用[宿主原语](../../references/sdk/README.md)创建独立顶层会话，建议标题「方向名 · 执行人」或「方向名 · 总监」。不需要 Main。首轮交代边界、任务、验收和授权的产品及模块入口，待绑定前只读。Codex 追踪同一 `create_thread` 请求，排队回执或 `clientThreadId` 不能绑定。
3. 每角色分别预览。以下为 Codex 示例，正式登记追加 `--apply --revision <本次预览版本>`，完成后重查。核验失败保留原请求，不重复创建。

```text
node "<plugin-root>/scripts/directions.js" bind --workspace "<项目根>" --vendor codex --direction "<方向键>" --role executor --session "<threadId>" --transcript "<转录.jsonl>"
```

另一角色为 `director`，默认只读。授权读取跨模块文档不扩大写入范围。旧专题命令 `new_topic_session` 只用于明确指定的历史绑定。
