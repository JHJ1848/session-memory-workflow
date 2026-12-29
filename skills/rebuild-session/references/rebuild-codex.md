# 历史 Codex Main 与专题会话重建操作手册

仅适用于用户明确指定的旧登记，不处理方向。方向换代使用 [replace](../../session-init/references/directions.md)。旧会话归档须有明确授权。

## 核验旧会话与交接

- 收集项目根、旧会话物理转录路径和项目相对记忆文档。区分转录文件与会话工作目录。未指定模块键时，用转录 `session_meta` 的旧 ID 在项目 Codex 分区查出唯一绑定。用预检校验，再用 `read_thread` 核对宿主、真实标题、会话状态以及项目归属。标题只用于显示。
- 优先选择已停下的旧会话。只读核对旧工作目录、未提交改动和在途派单。交接应指出待续事项、最近验证结果、对应记忆文档，以及仍在旧工作树的改动。若新会话无法访问这些改动，先解决工作区交接。
- 从旧转录按需提取与未完成事项有关的事实。向新会话提供精简摘要和可访问的项目路径，保留原转录作为来源。未获确认的推断标为待查。网络异常可作为重建动机，原因另行排查。
- 如果 Codex 已清理原工作树，先核对宿主线程和现有登记，并向用户说明旧目录中的未提交改动无法核查。用户确认只以转录和记忆交接后，给预检、提交及后续重试加上 `--allow-missing-worktree true`。此分支只接受 Codex `worktrees` 下确实已不存在的路径。

```text
node "<plugin-root>/scripts/rebuild_codex_session.js" preflight --workspace "<project-root>" --module "<module_key>" --memory-doc "<project-relative-memory-doc>" --old-session-path "<old-rollout.jsonl>"
```

主会话的模块键为 `main`。保存预检返回的旧 ID，并为本次操作取一个 UUID。无 Node.js 时可用 `python "<plugin-root>/scripts/rebuild_codex_session.py"` 执行同名命令和参数。

## 创建、切换与归档

1. 用 `list_projects` 找到原项目。明确授权后，使用 `create_thread` 在同一宿主和项目创建新会话，标题沿用旧会话实际标题。默认使用项目本地环境，用户明确要求时才建独立 worktree。首条消息只传交接并请求核对，待正式绑定后才继续写入或派单。
2. 用正式 `threadId` 与 `hostId` 检查新的会话身份、项目归属和标题，并确认交接已收到。标题不一致时调用 `set_thread_title` 同步原名。`clientThreadId`、排队或不明回执继续追踪同一请求。先确认创建状态，再决定是否重试。
3. 将旧 `threadId` 作为绑定切换的预期值。切换期间暂停同项目的初始化、专题绑定和 Dashboard 会话写入。切换后按 `module_key` 查询，Main 额外核对 `main_thread_id`。如果登记已变成其他 ID，保留现场并报告冲突。
4. 绑定验证通过且工作区改动已交接后，仅在明确获准归档时对旧 `threadId` 调 `set_thread_archived`，传入原宿主和 `archived: true`，核验归档回执。新会话保留原名。转录与工作树是否继续留存，以宿主记录和实际路径为准。

已绑定但归档失败时，报告旧会话待归档，重试只补归档。回执不明时先查归档状态。已创建但未绑定时，续接已有的新 ID。记录旧 ID、新 ID、模块和这次完成到哪一步，供下一轮核验。

```text
node "<plugin-root>/scripts/rebuild_codex_session.js" commit --workspace "<project-root>" --module "<module_key>" --memory-doc "<project-relative-memory-doc>" --old-session-path "<old-rollout.jsonl>" --expected-old-thread-id "<old-threadId>" --new-thread-id "<new-threadId>" --id-kind threadId --operation-id "<operation-uuid>" --title "<旧会话实际标题>"
```

只有返回 `committed` 或 `already_committed`，并给出匹配的 `archive_old_thread_id` 后，才执行宿主归档。重试时保持同一个操作 UUID、新 ID 和标题。

遇到 `TL_STATE_LOCKED`，先按回执核对锁路径和持有进程。进程仍在运行时等待其写入结束。确认进程已退出后再处理残留锁，用同一操作重试。
