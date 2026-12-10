---
name: session-memory-workflow
description: "[SMW / task-loop] Session Memory Workflow (SMW) 总入口说明书：涵盖 15 技能协同编排、六大跨厂商会话控制能力（新建/删除归档/重命名/位置排序/暂停/继续）、生命周期 Hook、独立任务定界与项目受控记忆闭环（对外包名保留 task-loop 原位升级兼容）。"
---

# Session Memory Workflow（SMW / 包名兼容: `task-loop`）

> **命名与双向索引说明**：插件主入口 Skill 与总说明书统一命名为 **`session-memory-workflow`（简称 `SMW`）**，整合原 `workflow`、`task-loop`、`create-task` 为 **15 个模块化专属 Skill**、生命周期 Hook（非独立 Skill）与项目受控记忆闭环；`plugin.json` 及 AGY/ZCode/Claude 安装包名保留 `task-loop` 以保持原位升级兼容，Codex 独立实验包使用 [`.codex-plugin/session-memory-workflow/plugin.json`](.codex-plugin/session-memory-workflow/plugin.json)。详细用户手册见 [`README.md`](README.md)，精简 Skill 入口见 [`skills/session-memory-workflow/SKILL.md`](skills/session-memory-workflow/SKILL.md)。

---

## 一、模块化专属技能矩阵 (15-Skill Modular Matrix)

```json
[
  {
    "skill_name": "session-memory-workflow",
    "alias": "SMW",
    "doc_path": "skills/session-memory-workflow/SKILL.md",
    "core_responsibility": "SMW 全局总入口：多模式协同编排分流（直改/explore/bugfix-dev、/run-workflow、/swarm、长期专题会话）、独立任务定界、派单与验收闭环。"
  },
  {
    "skill_name": "session-control",
    "doc_path": "skills/session-control/SKILL.md",
    "core_responsibility": "跨厂商会话感知与控制：Antigravity、ZCode、Codex 与 Claude Code 历史会话内省与状态分区查询。"
  },
  {
    "skill_name": "subagent",
    "doc_path": "skills/subagent/SKILL.md",
    "core_responsibility": "Antigravity 原生子代理编排与动态模板：invoke_subagent、define_subagent、manage_subagents 及隔离沙箱策略。"
  },
  {
    "skill_name": "init",
    "doc_path": "skills/init/SKILL.md",
    "core_responsibility": "旧 /init 兼容入口：按 session-init 流程扫描、预览或补齐主会话与长期专题注册。"
  },
  {
    "skill_name": "session-init",
    "doc_path": "skills/session-init/SKILL.md",
    "core_responsibility": "会话初始化：预览、初始化或修复当前宿主的 Main 注册和专题会话绑定。"
  },
  {
    "skill_name": "new-session",
    "doc_path": "skills/new-session/SKILL.md",
    "core_responsibility": "创建或绑定长期专题物理会话（命名示例 [01]-[xxx]），对齐受控记忆文档。"
  },
  {
    "skill_name": "rebuild-session",
    "doc_path": "skills/rebuild-session/SKILL.md",
    "core_responsibility": "重建已登记的 Codex 主会话或长期专题，交接上下文并归档旧会话。"
  },
  {
    "skill_name": "discuss",
    "doc_path": "skills/discuss/SKILL.md",
    "core_responsibility": "短对话对齐问题、方案或决策，必要时再展开切换到执行工作流。"
  },
  {
    "skill_name": "explore",
    "doc_path": "skills/explore/SKILL.md",
    "core_responsibility": "只读探索取证：梳理业务逻辑、对照实现与核查数据，区分事实与未核实项。"
  },
  {
    "skill_name": "bugfix-dev",
    "doc_path": "skills/bugfix-dev/SKILL.md",
    "core_responsibility": "开发与缺陷修复执行链：查现状、定范围、白名单内最小改动、验证并交由审查与记忆归档。"
  },
  {
    "skill_name": "project-memory",
    "doc_path": "skills/project-memory/SKILL.md",
    "core_responsibility": "项目受控记忆枢纽：说明 docs/MEMORY.md、docs/memory/、docs/api/、docs/change/ 与临时证据管理。"
  },
  {
    "skill_name": "memory-get",
    "doc_path": "skills/memory-get/SKILL.md",
    "core_responsibility": "只读检索项目规则、专题知识、接口契约与历史变更记录。"
  },
  {
    "skill_name": "memory-put",
    "doc_path": "skills/memory-put/SKILL.md",
    "core_responsibility": "经用户确认后归档已证实的架构决策、功能变更与排障记录。"
  },
  {
    "skill_name": "memory-init",
    "doc_path": "skills/memory-init/SKILL.md",
    "core_responsibility": "显式初始化、迁移或按专题建档项目记忆框架。"
  },
  {
    "skill_name": "session-gotcha-extractor",
    "doc_path": "skills/session-gotcha-extractor/SKILL.md",
    "core_responsibility": "从已证实的开发或排障结果中提炼可复用的项目级或全局避坑条目。"
  }
]
```

底层钩子能力（`PreInvocation` 会话上下文感知注入与 `PreToolUse` 白名单硬拦截）由 `hooks.json`、`hooks/hooks.json`、`hooks/codex-session-health.json` 与 `scripts/hooks/*` 自动承载，不单独注册为暴露 Skill。

---

## 二、双环境零依赖执行规范 (Dual-Runtime Engine)

会话与安装工具以 Node.js 18+ 为主，保留纯标准库 Python 3.8+ 备选；项目记忆模块运行时要求 Node.js 20+：

```json
[
  {
    "task": "项目初始化与会话对齐",
    "node_command": "node scripts/init_task_loop.js",
    "python_command": "python scripts/init_task_loop.py"
  },
  {
    "task": "专题会话创建与受控记忆对齐",
    "node_command": "node scripts/new_topic_session.js",
    "python_command": "python scripts/new_topic_session.py"
  },
  {
    "task": "全平台会话反向内省扫描",
    "node_command": "node scripts/find_project_sessions.js --root . --inspect",
    "python_command": "python scripts/find_project_sessions.py --root . --inspect"
  },
  {
    "task": "受控项目记忆诊断与检索",
    "node_command": "node skills/project-memory/scripts/project-memory.js inspect --project-root .",
    "python_command": "N/A (记忆运行时要求 Node.js 20+)"
  },
  {
    "task": "Antigravity 插件安装与健康校验",
    "node_command": "node scripts/install_agy_plugin.js",
    "python_command": "python scripts/install_agy_plugin.py"
  },
  {
    "task": "Codex 候选校验与导出",
    "node_command": "node scripts/export_codex_plugin.js --check",
    "python_command": "N/A (纯 Node.js 标准库)"
  }
]
```

---

## 三、多模式协同编排与工作流准则 (Orchestration & Memory Loop)

本插件不再强制单一会话任务调用，而是按任务规模、并发需求与领域持续性选择最合适的编排方式：

1. **简单直改 / 单域排查**：直接处理，或按需加载 `explore`（只读取证）与 `bugfix-dev`（开发/修复），短讨论用 `discuss`。
2. **并行扇出 / 阶段流水线（AGY 原生推荐）**：面向多文件、多角度或分阶段聚合任务，直接使用 `/run-workflow`（`run_workflow`）。
3. **多角色团队协作 / 共享看板（AGY 原生推荐）**：面向多角色协同、异步讨论或沙箱隔离，直接使用 `/swarm` 或 `invoke_subagent`。
4. **长期领域沉淀 / 跨轮次 KV Cache**：需持久积累领域上下文、保留侧边栏物理会话或跨宿主协同时，按需复用或创建长期专题物理会话（`session-init` / `new-session` / `rebuild-session`，命名 `[01]-[xxx]`）；派单时按需采用轻量直接发信或可选文件状态机（详见 [`skills/session-memory-workflow/references/dispatch-runtime.md`](skills/session-memory-workflow/references/dispatch-runtime.md)）。
5. **记忆闭环**：`memory-init` 初始化与建档 -> `memory-get` 读取 -> `memory-put` 确认归档 -> `session-gotcha-extractor` 提炼避坑。

### 跨平台会话操作底层原理摘要 (Cross-Platform Session Mechanics)

```json
[
  {
    "vendor": "Google Antigravity (AGY)",
    "session_spawn": "agentapi new-conversation --title=\"[01]-[xxx]\" -- \"<prompt>\" (创建顶层根会话) / invoke_subagent / /swarm / /run-workflow",
    "session_send_and_wake": "内置 send_message (触发 Reactive Wakeup 响应式唤醒) + agentapi send-message <id> <msg> (强制物理唤醒休眠会话)",
    "session_introspection": "直读 ~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl + presence/<id>.lock + inspect_agy_sessions.js"
  },
  {
    "vendor": "Anthropic Claude Code",
    "session_spawn": "Desktop 内置 mcp__ccd_session__start_session / Scheduled Task 桥接产出 local_<uuid>",
    "session_send_and_wake": "Desktop 内置 mcp__ccd_session_mgmt__send_message / CLI: claude -p --resume <uuid> \"<prompt>\"",
    "session_introspection": "~/.claude/projects/<munged-cwd>/<uuid>.jsonl + ~/.claude/sessions/<pid>.json"
  },
  {
    "vendor": "OpenAI Codex",
    "session_spawn": "Desktop 内置 mcp__codex_app__create_thread (worktree | local)",
    "session_send_and_wake": "Desktop: mcp__codex_app__send_message_to_thread + wait_threads; CLI: codex exec resume <id> / codex queue",
    "session_introspection": "$CODEX_HOME/sessions/YYYY/MM/DD/*.jsonl (session_meta + rollout)"
  },
  {
    "vendor": "ZCode (Z.ai)",
    "session_spawn": "spawn_zcode_session.js spawn (底层 ELECTRON_RUN_AS_NODE=1 ZCode.exe zcode.cjs -p)",
    "session_send_and_wake": "进程内 SendMessage(to: agent_<uuid>) / 跨会话 spawn_zcode_session.js send (--resume <id> -p)",
    "session_introspection": "~/.zcode/cli/db/db.sqlite (只读查询) + ~/.zcode/cli/rollout/model-io-sess_<uuid>.jsonl"
  }
]
```

---

### 会话控制六大操作能力注册表 (Session Control Capability Registry, JSON)

下表显式注册 SMW (`session-memory-workflow` / `task-loop`) 对"新建 / 删除与归档 / 重命名 / 位置排序移动 / 暂停工作 / 继续工作"六项会话控制操作的实际入口与已核实平台边界（跨厂商详情与 CLI 开关参见 [`README.md#3-会话控制六大操作能力注册表-session-control-capability-registry-json`](README.md)、[`references/sdk/agy.md`](references/sdk/agy.md) 与 [`references/sdk/session.md`](references/sdk/session.md)）：

```json
[
  {
    "operation": "1. 会话新建 (create / fork)",
    "support_level": "完全支持 (Supported)",
    "agy_entrypoints": [
      "ConversationService.CreateConversation (支持显式 projectId 与省略 prompt 创建空闲会话)",
      "node scripts/manage_agy_conversation.js create [--title \"...\"] [--prompt \"...\"] [--project-id <id>] [--tags a,b] [--model <m>]",
      "agentapi new-conversation [--model=...] [--title=\"...\"] -- \"<prompt>\"",
      "ForkConversation (branch-session：从既有会话或指定轮次无感分叉)"
    ],
    "cross_vendor_entrypoints": {
      "codex": "mcp__codex_app__create_thread (worktree | local)",
      "claude": "mcp__ccd_session__start_session / claude -p",
      "zcode": "node scripts/providers/spawn_zcode_session.js spawn --cwd <dir> --prompt \"...\""
    },
    "verified_boundaries": "agentapi new-conversation 必须提供 prompt 且不接收 projectId；ConversationService.CreateConversation 与 manage_agy_conversation create 支持显式 projectId 与空 prompt 创建。"
  },
  {
    "operation": "2. 会话删除与归档 (delete / archive)",
    "support_level": "完全支持 (Supported)",
    "agy_entrypoints": [
      "ConversationService.DeleteConversation (永久删除)",
      "node scripts/manage_agy_conversation.js delete --id <uuid>",
      "ConversationService.UpdateConversation (annotations.archived=true 可逆归档隐藏并保留历史)",
      "node scripts/manage_agy_conversation.js update --id <uuid> --archive"
    ],
    "cross_vendor_entrypoints": {
      "codex": "通过宿主工作区状态清理或归档旧线程",
      "claude": "Scheduled Task 归档机制 (支持 unarchive 恢复)",
      "zcode": "状态机解除绑定/重开，不直接删除底层 sqlite 记录"
    },
    "verified_boundaries": "agentapi CLI 不提供 delete-conversation 命令；程序化删除与归档统一经由 ConversationService / manage_agy_conversation.{js,py} 执行。"
  },
  {
    "operation": "3. 会话重命名 (rename)",
    "support_level": "完全支持 (Supported)",
    "agy_entrypoints": [
      "ConversationService.UpdateConversation (annotations.title)",
      "node scripts/manage_agy_conversation.js rename --id <uuid> --title \"<title>\" [--workspace <dir> --module <key>]"
    ],
    "cross_vendor_entrypoints": {
      "codex": "rebuild-session / 状态机主题映射",
      "claude": "本地注册表与标题映射维护",
      "zcode": "状态机 sessions.json 模块标题映射维护"
    },
    "verified_boundaries": "AGY 支持运行期实时修改 IDE 侧边栏展示标题；传入 --workspace 时同步更新 .agents/task-loop/{sessions,sessions.antigravity,topics}.json。"
  },
  {
    "operation": "4. 会话位置排序移动 (reorder / pin / group)",
    "support_level": "部分支持 (Partial - 有明确 API 边界)",
    "agy_entrypoints": [
      "ConversationService.UpdateConversation (annotations.pinned / annotations.starred / annotations.conversationGroupId)",
      "node scripts/manage_agy_conversation.js update --id <uuid> [--pin|--unpin] [--star|--unstar] [--group-id <id>]"
    ],
    "cross_vendor_entrypoints": {
      "dashboard": "dashboard/index.html 看板支持局部卡片拖拽排序与状态持久化"
    },
    "verified_boundaries": "AGY 侧边栏按 pinned 置顶 + 最近修改时间 (updateTime) 排序，官方 ConversationService 无任意数字序号重排侧边栏位置的 RPC；dashboard 看板拖拽仅修改本地状态文件。"
  },
  {
    "operation": "5. 会话暂停工作 (pause / cancel)",
    "support_level": "受限支持 (Partial - No Top-Level HTTP Pause RPC)",
    "agy_entrypoints": [
      "Python SDK (google-antigravity): await conversation.cancel() (中止当前活跃推理轮次)",
      "宿主内置工具: manage_subagents(Action='kill'|'kill_all') / swarm(action='kill') 终止子代理或工人",
      "宿主内置工具: manage_task(Action='kill', TaskId='<id>') 终止后台命令或定时器；/swarm 未被 @mention 时保持 zero-cost waiting"
    ],
    "cross_vendor_entrypoints": {
      "codex": "停止子线程或后台执行进程，无跨会话 HTTP pause 原语",
      "claude": "CLI 无头子进程中断",
      "zcode": "CLI 子进程终止"
    },
    "verified_boundaries": "Connect HTTP+JSON ConversationService、agentapi CLI 与 manage_agy_conversation.{js,py} 均不提供远程暂停运行中顶层会话的 RPC；仅外部 Python SDK conversation.cancel() 或会内停止子代理/任务工具可用。"
  },
  {
    "operation": "6. 会话继续工作 (resume / wake)",
    "support_level": "完全支持 (Supported)",
    "agy_entrypoints": [
      "宿主内置 send_message(Recipient, Message) (触发原生 Reactive Wakeup 响应式唤醒)",
      "agentapi send-message [--title=...] <recipient_id> <content>",
      "node scripts/manage_agy_conversation.js cross-send (--target-id <uuid> | --target-workspace <dir> --module <key>) --message \"<msg>\" (含 GOTCHA-002 四环境变量净化)",
      "ConversationService.UpdateConversation (annotations.archived=false 取消归档恢复)",
      "Python SDK (google-antigravity): SessionContinuationMode.RESUME / CREATE_OR_RESUME"
    ],
    "cross_vendor_entrypoints": {
      "codex": "mcp__codex_app__send_message_to_thread / codex exec resume <id> - / codex queue --thread <id>",
      "claude": "claude -p --resume <id> \"<prompt>\" / mcp__ccd_session_mgmt__send_message",
      "zcode": "node scripts/providers/spawn_zcode_session.js send --session <sess_id> --prompt \"<msg>\""
    },
    "verified_boundaries": "跨工作区执行 agentapi send-message 前须清除 GOTCHA-002 四个父级环境键；优先通过 manage_agy_conversation cross-send 自动净化与校验回执 ID。"
  }
]
```

---

## 四、渐进式参考手册索引 (Bidirectional Progressive Disclosure Index)

- **根总说明书与包清单**：[`SKILL.md`](SKILL.md)（`name: session-memory-workflow`） · [`README.md`](README.md) · [`plugin.json`](plugin.json) · [`.codex-plugin/session-memory-workflow/plugin.json`](.codex-plugin/session-memory-workflow/plugin.json)
- **SMW 全局入口与派遣手册**：[`skills/session-memory-workflow/SKILL.md`](skills/session-memory-workflow/SKILL.md) · [`skills/session-memory-workflow/references/dispatch-runtime.md`](skills/session-memory-workflow/references/dispatch-runtime.md)
- **会话生命周期控制技能**：[`skills/session-control/SKILL.md`](skills/session-control/SKILL.md) · [`skills/session-init/SKILL.md`](skills/session-init/SKILL.md) · [`skills/new-session/SKILL.md`](skills/new-session/SKILL.md) · [`skills/rebuild-session/SKILL.md`](skills/rebuild-session/SKILL.md) · [`skills/init/SKILL.md`](skills/init/SKILL.md)
- **工程原则与治理规则**：[`AGENTS.md`](AGENTS.md) · [`rules/engineering-principles.md`](rules/engineering-principles.md) · [`rules/task-loop-governance.md`](rules/task-loop-governance.md)
- **会话 SDK 与六大能力参考**：[`references/sdk/README.md`](references/sdk/README.md)（[AGY](references/sdk/agy.md) / [Session](references/sdk/session.md) / [Codex](references/sdk/codex.md) / [Claude](references/sdk/claude.md) / [ZCode](references/sdk/zcode.md)）
- **派单契约与迁移说明**：[`references/dispatch-contract.md`](references/dispatch-contract.md) · [`references/session-memory-workflow-migration.md`](references/session-memory-workflow-migration.md)
- **核心受控记忆**：[`docs/MEMORY.md`](docs/MEMORY.md)（下属 `[01]~[06]` 专题记忆见 `docs/memory/*.md`）
