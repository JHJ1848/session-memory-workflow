# Session Memory Workflow（`session-memory-workflow` / `SMW`）

**Session Memory Workflow（简称 `SMW`，整合原 `task-loop` 与 `jiaohuan-dev`）**在 Antigravity、ZCode、Codex 和 Claude Code 环境中提供会话识别、多模式协同编排、六大生命周期控制与项目受控记忆闭环。总入口 Skill 与规范说明书同步维护于根 [`SKILL.md`](SKILL.md)（`name: session-memory-workflow`）及 [`skills/session-memory-workflow/SKILL.md`](skills/session-memory-workflow/SKILL.md)。全平台插件包名已统一为 `session-memory-workflow`，项目状态目录默认使用 `.agents/session-memory-workflow/`（自动兼容读取既有 `.agents/task-loop/`）。[Codex 安装与更新](#4-openai-codex-插件集成)

## 设计架构

![Codex 合并候选架构图，展示宿主、会话编排、项目记忆及各自的数据归属](assets/session-memory-workflow-architecture.svg)

### 宿主与会话编排

- **Codex 宿主**提供会话操作。`create_thread` 创建会话，`send_message_to_thread` 向已有长期专题派单，`wait_threads` 获取结果。一个 `UserPromptSubmit` Hook 核对会话登记，按条件提供 Main 派单提示和长会话健康提醒。
- **会话入口**由 `session-init` 注册主会话并对齐专题，旧 `init` 保留兼容入口。`new-session` 先查现有可续接绑定。Codex 以宿主返回的正式 `threadId` 落绑定，排队回执继续等待正式 ID。
- **Codex 会话重建**使用 `rebuild-session`，根据旧转录与项目记忆交接，创建同名会话。验证新绑定后归档旧会话。初始化的主会话统一命名为 `[Main] <项目显示名>`。
- **编排与独立任务**由 `session-memory-workflow`（整合原 `workflow`、`task-loop`、`create-task`）统一承载。按任务规模与持续性选择最合适的方式：简单直改与单域排查可直接处理；并行扇出或阶段流水线推荐原生 `/run-workflow`；多角色协作或隔离沙箱推荐 `/swarm` 或 `invoke_subagent`；需要长期领域沉淀与跨轮次 KV Cache 时，复用或创建长期专题物理会话（命名示例 `[01]-[xxx]`），在需要独立开任务或向已有专题派单时按 `skills/session-memory-workflow/references/dispatch-runtime.md` 定界（明确 `EXPLORE` / `WORK`、文件白名单与验收条件），默认用宿主轻量发信协作，也可按需启用文件状态机队列与租约。

### 项目记忆与数据归属

在 Codex 中说“打开项目状态”或“刷新项目状态”，可在右侧原生文件标签页查看任务排查与项目记忆框架。按需生成本地 Markdown 快照（`.codex/smw/项目状态.md`），不启动服务，不上传到云端。使用 `node scripts/project_panel.js <项目根> --write` 刷新，省略 `--write` 只输出到终端。

发现旧目录、双目录或缺失时先提示，确认后统一到 `.agents/session-memory-workflow/`。同 ID 任务、绑定或同名配置冲突以新目录为准，原始文件保留在 `.agents/smw-backup-*/`。迁移前请暂停其他写入。仅检查用 `node scripts/state_directory.js <项目根>`，执行加 `--apply`。不改项目名称、记忆正文或其他项目。

先查专题和证据。只在仍有分歧且答案会影响行动时，说明后果、提出建议并追问一个关键问题。参见[判断与示例](skills/memory-get/references/decision-checks.md)。

需要复核项目记忆时运行 `node skills/project-memory/scripts/project-memory.js inspect --project-root <项目根> --review`。命令只读受管索引，检查待复核场景、复核日期和替代记录引用，最多列出 20 个位置。旧格式可用 `get --mode keep` 查阅。检查结果不代表实际业务验收，也不会触发自动归档。

- **项目记忆**由 `memory-init` 显式初始化或迁移。`memory-get` 只读检索，`memory-put` 在确认后归档。新项目先执行 `memory-init`，再执行 `session-init`。已有项目先查看记忆状态和现有绑定。
- **两个数据源**各有明确职责。`.agents/session-memory-workflow/sessions.json`（兼容旧 `.agents/task-loop/sessions.json`）按宿主保存 `main_thread_id`、模块与会话绑定。`docs/MEMORY.md`、`docs/memory/` 和 `docs/change/` 存储主索引、专题知识和历史变更。记忆临时材料位于 `.agents/project-memory/`。
- **接入契约**使用 `module_key` 和项目相对路径 `memory_doc`。已有文档可直接复用。已通过 `memory-init` 接入受控框架的 Codex 项目，在缺文档时使用 `project-memory.js provision` 建档。旧项目升级后沿用已有绑定与记忆。`--dry-run` 只预览。记忆运行时要求 Node.js 20+，会话脚本保留 Node.js 和 Python 入口。

合并源码提供 **12 个整合技能**：`SMW` 总入口 [`session-memory-workflow`](skills/session-memory-workflow/SKILL.md)（与根总说明书 [`SKILL.md`](SKILL.md) 双向互引）、会话管理（[`session-init`](skills/session-init/SKILL.md)、[`init`](skills/init/SKILL.md)、[`new-session`](skills/new-session/SKILL.md)、[`rebuild-session`](skills/rebuild-session/SKILL.md)、[`session-control`](skills/session-control/SKILL.md)）、执行与协同（[`subagent`](skills/subagent/SKILL.md)）、项目记忆闭环（[`project-memory`](skills/project-memory/SKILL.md)、[`memory-init`](skills/memory-init/SKILL.md)、[`memory-get`](skills/memory-get/SKILL.md)、[`memory-put`](skills/memory-put/SKILL.md)、[`session-gotcha-extractor`](skills/session-gotcha-extractor/SKILL.md)）。[合并与接入契约](references/session-memory-workflow-migration.md) · [派单协议](references/dispatch-contract.md) · [Codex 宿主适配](references/sdk/codex.md) · [项目规则与记忆](docs/MEMORY.md)

---

## [Core Features] 核心特性

- **多厂商环境感知（Vendor-Agnostic）**：自动扫描并解析当前项目的历史 Agent 会话（AGY / ZCode / Codex / Claude），提取交互元数据与上下文。
- **多模式编排与专题路由（Adaptive Orchestration & Routing）**：按任务规模与持续性自由选型——简单直改与文档维护就地闭环，并行流水线优先 `/run-workflow`，多角色协作优先 `/swarm` 或 `invoke_subagent`，长期领域演进则交由长期专题物理会话（`[01]-[xxx]`）沉淀上下文并经由 sidebus 协同交付。
- **1 / 2 / 3 复杂度分级调度（Complexity Tiering）**：
  - **Level 1（简单）**：单点 Bugfix / 单文件修改，直发单线程极速闭环。
  - **Level 2（标准）**：模块内功能开发与重构，边界约束内自测与专题记忆回写。
  - **Level 3（复杂）**：跨模块改动按依赖和写入范围拆分，由专题分别实施，再由主会话统筹验收。
- **双运行时环境支持（Dual Runtime: Node.js & Python）**：会话工具以 Node.js 18+ 为主，提供 Python 3.8+ 入口。合并候选的项目记忆模块使用 Node.js 20+。

---

## [Session Mechanics] 插件操作会话的基础原理与跨平台底层架构

`SessionProvider` 为不同宿主提供统一的会话操作接口，并与根说明书 [`SKILL.md`](SKILL.md) 及 [`skills/session-control/SKILL.md`](skills/session-control/SKILL.md) 保持能力注册双向同步。各宿主仍使用自己的原生通信和 Hook 协议，例如 Codex 的 `UserPromptSubmit`，以及 Antigravity 的 `PreInvocation` 和 `PreToolUse`。

### 1. Google Antigravity (AGY)：原生 Built-in 工具 + `agentapi` Sidebus RPC + 磁盘物理直通
与 Claude Code Desktop（内置 `ccd_session*` MCP）和 Codex（内置 `codex_app` MCP）不同，**AGY 不通过 MCP 暴露会话管理**，而是采用三层组合原语（经 AGY 官方内置 `antigravity_guide`、`automation`、`agy-customizations/docs/hooks.md` 及 `agentapi` CLI 实测证实）：
* **L1 宿主内置工具 (`default_api`)**：
  - `send_message(Recipient, Message)`：通过 Language Server Sidebus 向目标会话或子代理投递消息（UI 渲染为 `Message from Root Agent` 折叠卡），并触发宿主原生的 **Reactive Wakeup（响应式唤醒）**——发信方无需轮询，收到回信或后台任务完成时由系统事件驱动自动恢复执行。
  - `invoke_subagent` / `define_subagent` / `manage_subagents(list|kill|kill_all)`：在当前会话内动态定义、拉起、监控与销毁树状子代理沙箱。
  - `schedule(DurationSeconds, TimerCondition)`：挂载事件驱动定时器（当 `TimerCondition` 命中目标会话回信时自动提前取消定时器并唤醒）。
* **L2 本地守护进程 CLI (`~/.gemini/antigravity/bin/agentapi.bat`) 与官方 `ConversationService` Connect HTTP+JSON (`scripts/manage_agy_conversation.{js,py}`)**：
  - `agentapi` CLI 直连宿主本地 Connect RPC (`ANTIGRAVITY_LS_ADDRESS` / `LanguageServerService`)，提供三大顶层根会话控制命令：
    - `agentapi new-conversation [--model=<flash_lite|flash|pro>] [--title=<title>] -- <prompt>`：净化父级环境变量后创建 `nestingDepth: 0` 的独立顶层物理根会话（常驻 IDE 左侧列表）；
    - `agentapi send-message [--title=<title>] <recipient_id> <content>`：强制物理唤醒处于休眠态的顶层专题会话进入大模型推理；
    - `agentapi get-conversation-metadata <conversation_id>`：通过 RPC 实时校验会话存在性与工作区绑定。
  - 官方本地 `ConversationService` Connect HTTP+JSON（`/product.v1.ConversationService/<Method>`，封装于 `scripts/providers/agy_conversation_service.{js,py}` 与 `scripts/manage_agy_conversation.{js,py}`）：提供 `CreateConversation`（支持显式 `projectId` 与省略 `prompt` 创建空闲会话）、`ListConversations`、`GetConversation`、`UpdateConversation`（实时修改侧边栏 `title` / `archived` / `pinned` / `starred` / `tags` / `conversationGroupId`）与 `DeleteConversation`，并配合 `ForkConversation`（`branch-session`）实现完整历史步骤无感分叉。
* **L3 物理文件系统直通与生命周期 Hooks**：
  - **4 维物理状态探针与转录内省**：直接读取 `~/.gemini/antigravity/presence/<id>.lock`（在场锁）与 `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl`（全量推理步骤、Thinking 思考链与 Tool Calls），结合 `conversation://<id>` 协议实现零延迟状态交叉验证与 UI 切屏；
  - AGY 普通输入静默，活动派单仅给一次短提示。PreToolUse 对匹配的写工具检查只读和白名单。Codex UserPromptSubmit 仅对已核实 Main 的 [WORK] 请求提示，健康异常另报。

### 2. 四大平台会话底层实现机制权威对照矩阵 (JSON)

```json
[
  {
    "vendor": "Google Antigravity (AGY)",
    "architecture_paradigm": "Native Built-in Tools + Sidebus CLI (agentapi Connect RPC) + Disk JSONL Introspection",
    "session_id_discovery": "Runtime <user_information> / env ANTIGRAVITY_CONVERSATION_ID / Hook stdin conversationId",
    "top_level_session_spawn": "agentapi new-conversation --title=\"...\" -- \"<prompt>\" (净化父环境变量, nestingDepth: 0)",
    "cross_session_send_and_wake": "In-session: send_message(Recipient, Message) + Reactive Wakeup; CLI RPC: agentapi send-message <id> <msg>",
    "subagent_sandbox": "invoke_subagent / define_subagent / manage_subagents (list | kill | kill_all)",
    "storage_and_introspection": "~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl + presence/<id>.lock",
    "lifecycle_hooks": "PreInvocation (injectSteps.ephemeralMessage) + PreToolUse (decision: allow | deny)"
  },
  {
    "vendor": "Anthropic Claude Code",
    "architecture_paradigm": "Desktop Built-in MCP (ccd_session / ccd_session_mgmt) + Headless CLI (-p --resume) + Scheduled Task Bridge",
    "session_id_discovery": "Hook stdin .session_id (snake_case) + ~/.claude/sessions/<pid>.json (sessionId <-> hostSessionId: local_xxx)",
    "top_level_session_spawn": "Desktop UI MCP: mcp__ccd_session__start_session / Scheduled Task Bridge (scheduled_tasks_run_scheduled_task 产出 local_<uuid>)",
    "cross_session_send_and_wake": "Desktop MCP: mcp__ccd_session_mgmt__send_message / list_sessions / list_events; CLI: claude -p --resume <uuid> \"<prompt>\" --output-format json",
    "subagent_sandbox": "Native Agent/Task subagents & claude --resume <id> --fork-session",
    "storage_and_introspection": "~/.claude/projects/<munged-cwd>/<uuid>.jsonl + ~/.claude/sessions/<pid>.json",
    "lifecycle_hooks": "SessionStart (stdout text) + UserPromptSubmit (additionalContext) + PreToolUse (Exit Code 2 block)"
  },
  {
    "vendor": "OpenAI Codex",
    "architecture_paradigm": "Desktop App MCP (codex_app) + Non-Interactive CLI (codex exec resume / codex queue)",
    "session_id_discovery": "Process env CODEX_THREAD_ID / CODEX_SESSION_ID",
    "top_level_session_spawn": "Desktop MCP: mcp__codex_app__list_projects -> mcp__codex_app__create_thread (worktree | local)",
    "cross_session_send_and_wake": "Desktop MCP: mcp__codex_app__send_message_to_thread -> wait_threads -> read_thread; CLI: codex exec resume <id> / codex queue --thread <id>",
    "subagent_sandbox": "Desktop child threads (create_thread) or CLI isolated exec",
    "storage_and_introspection": "$CODEX_HOME/sessions/YYYY/MM/DD/*.jsonl (session_meta.payload + rollout events)",
    "lifecycle_hooks": ".codex-plugin/plugin.json -> UserPromptSubmit (codex-session-health.json 监控长会话体积与轮换)"
  },
  {
    "vendor": "ZCode (Z.ai)",
    "architecture_paradigm": "In-Process Agent Tool + Headless Electron Node CLI (zcode.cjs) + SQLite/Rollout Store",
    "session_id_discovery": "Hook stdin .session_id / env ZCODE_SESSION_ID",
    "top_level_session_spawn": "ELECTRON_RUN_AS_NODE=1 ZCode.exe zcode.cjs --cwd <dir> -p \"<prompt>\" (封装于 spawn_zcode_session.js)",
    "cross_session_send_and_wake": "In-process: SendMessage(to: agent_<uuid>); Cross-session CLI: zcode --resume <sess_id> -p \"<prompt>\"",
    "subagent_sandbox": "Native Agent (Task) tool synchronous subagent execution",
    "storage_and_introspection": "~/.zcode/cli/db/db.sqlite (session, input_history 只读查询) + ~/.zcode/cli/rollout/model-io-sess_<uuid>.jsonl",
    "lifecycle_hooks": "hooks/hooks.json -> SessionStart / UserPromptSubmit (hookSpecificOutput.additionalContext) + PreToolUse (permissionDecision: deny)"
  }
]
```

### 3. 会话控制六大操作能力注册表 (Session Control Capability Registry, JSON)

下表以结构化 JSON 显式注册当前插件及各支持宿主在“新建 / 删除与归档 / 重命名 / 位置排序移动 / 暂停工作 / 继续工作”六项会话控制操作上的实际入口与真实边界（详细协议与参数参见 [SDK 总索引](references/sdk/README.md)、[AGY SDK](references/sdk/agy.md) 与 [Session 规范](references/sdk/session.md)）：

```json
[
  {
    "operation": "1. 会话新建 (create / fork)",
    "support_level": "完全支持 (Supported)",
    "agy_entrypoints": [
      "ConversationService.CreateConversation (支持显式 projectId 与省略 prompt 创建空闲会话)",
      "node scripts/manage_agy_conversation.js create [--title \"...\"] [--prompt \"...\"] [--project-id <id>] [--tags a,b] [--model <m>]",
      "agentapi new-conversation [--model=...] [--title=\"...\"] -- \"<prompt>\"",
      "ForkConversation (branch-session：从既有会话/指定轮次历史分叉)"
    ],
    "cross_vendor_entrypoints": {
      "codex": "mcp__codex_app__create_thread (worktree | local)",
      "claude": "mcp__ccd_session__start_session / claude -p",
      "zcode": "node scripts/providers/spawn_zcode_session.js spawn --cwd <dir> --prompt \"...\""
    },
    "verified_boundaries": "AGY agentapi new-conversation 不接收 projectId 且必须提供 prompt；通过 ConversationService.CreateConversation 或 manage_agy_conversation.js create 可显式指定 projectId 且允许创建无首条消息的空闲会话。"
  },
  {
    "operation": "2. 会话删除与归档 (delete / archive)",
    "support_level": "完全支持 (Supported)",
    "agy_entrypoints": [
      "ConversationService.DeleteConversation (永久不可逆删除)",
      "node scripts/manage_agy_conversation.js delete --id <uuid>",
      "ConversationService.UpdateConversation (annotations.archived=true 可逆归档隐藏并保留历史)",
      "node scripts/manage_agy_conversation.js update --id <uuid> --archive"
    ],
    "cross_vendor_entrypoints": {
      "codex": "仅支持通过宿主 UI/工作区状态清理，无独立 delete CLI",
      "claude": "Scheduled Task 归档机制 (unarchive 可逆恢复)",
      "zcode": "不直接删库，以状态机解除绑定/重开为主"
    },
    "verified_boundaries": "agentapi CLI 本身不暴露 delete-conversation 子命令；程序化删除与归档一律经由 ConversationService 或 manage_agy_conversation.{js,py} 执行。"
  },
  {
    "operation": "3. 会话重命名 (rename)",
    "support_level": "完全支持 (Supported)",
    "agy_entrypoints": [
      "ConversationService.UpdateConversation (annotations.title)",
      "node scripts/manage_agy_conversation.js rename --id <uuid> --title \"<title>\" [--workspace <dir> --module <key>]"
    ],
    "cross_vendor_entrypoints": {
      "codex": "rebuild-session / 宿主线程标题维护",
      "claude": "本地注册表与任务标题维护",
      "zcode": "状态机 sessions.json 模块标题映射维护"
    },
    "verified_boundaries": "AGY 支持在运行期实时修改 IDE 左侧目录展示标题；manage_agy_conversation rename 在传入 --workspace 时通过 task_loop_state 原子同步 .agents/session-memory-workflow/sessions.json、sessions.antigravity.json 与 topics.json（兼容旧 .agents/task-loop/）。"
  },
  {
    "operation": "4. 会话位置排序移动 (reorder / pin / group)",
    "support_level": "部分支持 (Partial - 有明确 API 边界)",
    "agy_entrypoints": [
      "ConversationService.UpdateConversation (annotations.pinned / annotations.starred / annotations.conversationGroupId)",
      "node scripts/manage_agy_conversation.js update --id <uuid> [--pin|--unpin] [--star|--unstar] [--group-id <id>]"
    ],
    "cross_vendor_entrypoints": {
      "dashboard": "Codex 右侧文件标签页展示任务排查与项目记忆框架"
    },
    "verified_boundaries": "AGY ConversationService 仅支持置顶 (pinned)、星标 (starred) 与分组移动 (conversationGroupId)，列表默认按最近更新时间排序，不存在任意手动拖拽索引重排 IDE 侧边栏会话顺序的官方 RPC。"
  },
  {
    "operation": "5. 会话暂停工作 (pause / cancel)",
    "support_level": "受限支持 (No Top-Level HTTP Pause RPC)",
    "agy_entrypoints": [
      "Python SDK (google-antigravity): await conversation.cancel() (动态取消当前活跃生成/工具调用轮次)",
      "宿主内置工具: manage_subagents(Action='kill'|'kill_all') 终止子代理",
      "宿主内置工具: manage_task(Action='kill', TaskId='<id>') 终止后台定时器或命令任务"
    ],
    "cross_vendor_entrypoints": {
      "codex": "仅限停止子线程/进程，无跨会话 HTTP pause 原语",
      "claude": "无头子进程信号中断",
      "zcode": "CLI 子进程终止"
    },
    "verified_boundaries": "ConversationService Connect HTTP+JSON、agentapi CLI 与 manage_agy_conversation.{js,py} 均不提供远程暂停或挂起运行中顶层会话的 RPC；仅能通过 Python SDK conversation.cancel() 中断活跃轮次，或在当前会话内用 manage_subagents / manage_task 终止子代理与后台任务。"
  },
  {
    "operation": "6. 会话继续工作 (resume / wake)",
    "support_level": "完全支持 (Supported)",
    "agy_entrypoints": [
      "宿主内置 send_message(Recipient, Message) (触发原生 Reactive Wakeup)",
      "agentapi send-message [--title=...] <recipient_id> <content>",
      "node scripts/manage_agy_conversation.js cross-send (--target-id <uuid> | --target-workspace <dir> --module <key>) --message \"<msg>\" (含 GOTCHA-002 四变量净化)",
      "ConversationService.UpdateConversation (annotations.archived=false 取消归档恢复可见)",
      "Python SDK (google-antigravity): SessionContinuationMode.RESUME / CREATE_OR_RESUME"
    ],
    "cross_vendor_entrypoints": {
      "codex": "mcp__codex_app__send_message_to_thread / codex exec resume <id> - / codex queue --thread <id>",
      "claude": "claude -p --resume <id> \"<prompt>\" / mcp__ccd_session_mgmt__send_message",
      "zcode": "node scripts/providers/spawn_zcode_session.js send --session <sess_id> --prompt \"<msg>\" (底层 zcode --resume)"
    },
    "verified_boundaries": "跨项目调用 agentapi send-message 前必须清理 GOTCHA-002 四个父级上下文环境变量 (ANTIGRAVITY_CONVERSATION_ID / TRAJECTORY_ID / SOURCE_METADATA / PROJECT_ID)，推荐使用 manage_agy_conversation.{js,py} cross-send 自动净化与校验回执 ID。"
  }
]
```

---

## [Structure] 项目结构

```text
session-memory-workflow/
├── plugin.json              # Antigravity Plugin 核心声明清单
├── hooks.json               # 插件钩子管道配置 (PreInvocation / PreToolUse)
├── SKILL.md                 # Agent 核心 Skill 说明与规范
├── README.md                # 项目主说明与版本记录
├── assets/                  # 架构图与静态资源
│   └── session-memory-workflow-architecture.svg
├── config/                  # 用户配置与偏好定义
│   ├── user_preferences.json # 用户偏好自解释配置文件
│   └── README.md            # 配置参数详解手册
├── rules/                   # 按需读取的派单规则
│   └── task-loop-governance.md
├── skills/                  # 12 个整合技能（含 session-memory-workflow 总入口与 references/dispatch-runtime.md）
├── references/              # 契约与 Schema 规范
│   ├── sdk/                 # 跨厂商会话 SDK 规范目录
│   │   ├── README.md        # SDK 抽象层与厂商索引
│   │   ├── agy.md           # Google Antigravity SDK
│   │   ├── codex.md         # OpenAI Codex SDK
│   │   └── claude.md        # Anthropic Claude Code SDK
│   ├── dispatch-contract.md # 派单与初始化契约
│   └── work-item-schema.md  # 任务与会话状态字段规范
├── scripts/                 # 跨平台调度与扫描脚本集 (Node.js / Python)
│   ├── hooks/               # 钩子处理脚本集 (PreInvocation / PreToolUse)
│   │   ├── inject_session_context.js / .py
│   │   └── enforce_allowlist.js / .py
│   ├── find_project_sessions.js / .py
│   ├── initialize_task_loop_state.js / .py
│   ├── summarize_project_sessions.js / .py
│   ├── acquire_task_loop_lease.js / .py
│   ├── release_task_loop_lease.js / .py
│   ├── new_task_loop_dispatch_packet.js / .py
│   ├── reconcile_task_loop_topics.js / .py
│   ├── get_task_loop_statistics.js / .py
│   ├── invoke_task_loop_tick.js / .py
│   ├── test_task_loop_preflight.js / .py
│   ├── manage_agy_conversation.js / .py   # AGY 会话控制统一 CLI (list/get/create/rename/update/delete/cross-send)
│   └── providers/           # 各 Agent 厂商适配 Provider
│       ├── agy_conversation_service.js / .py  # AGY ConversationService Connect HTTP+JSON 客户端
│       ├── get_agy_project_sessions.js / .py
│       ├── get_codex_project_sessions.js / .py
│       └── get_claude_project_sessions.js / .py
└── tests/                   # 自动化测试与用例 (Node.js / Python)
```

---

### [Quick Start & Multi-Vendor Installation] 多厂商一键集成指南

`task-loop` 提供了业界最通用的多厂商插件规范，全面支持 **Claude Code**、**Google Antigravity**、**ZCode (Z.ai)** 与 **OpenAI Codex** 四大主流宿主。支持直接通过 GitHub 仓库地址 (`https://github.com/JHJ1848/session-memory-workflow`) 或本地一键脚本完成安装。

```json
[
  {
    "vendor": "Claude Code",
    "method": "Git 市场一键添加",
    "command": "claude plugin marketplace add https://github.com/JHJ1848/session-memory-workflow.git\nclaude plugin install session-memory-workflow@session-memory-workflow",
    "notes": "原生读取 .claude-plugin/marketplace.json 与 marketplace.json 清单"
  },
  {
    "vendor": "Google Antigravity (AGY)",
    "method": "一键脚本同步 / agy CLI",
    "command": "node scripts/install_agy_plugin.js\n# 或 agy plugin install https://github.com/JHJ1848/session-memory-workflow.git",
    "notes": "仅备份精确匹配的旧副本并校验 12 Skills + 2 Hooks 完整性"
  },
  {
    "vendor": "ZCode (GLM)",
    "method": "一键导出与本地市场加载",
    "command": "node scripts/install_zcode_plugin.js",
    "notes": "快照同步至 ~/.zcode/plugin-workspace/task-loop 并生成专属本地市场"
  },
  {
    "vendor": "OpenAI Codex",
    "method": "GitHub 市场安装",
    "command": "codex plugin marketplace add https://github.com/JHJ1848/session-memory-workflow.git\ncodex plugin add session-memory-workflow@session-memory-workflow --json",
    "notes": "更新时先刷新 task-loop 市场，再安装最新快照中的插件"
  }
]
```

### 1. Claude Code 一键安装
Claude Code 原生支持基于 Git 的通用插件市场规范（依赖仓库根目录与 `.claude-plugin/` 下的 `marketplace.json`）：
```bash
# 1. 添加 task-loop 插件市场源
claude plugin marketplace add https://github.com/JHJ1848/session-memory-workflow.git

# 2. 安装并启用 task-loop 插件
claude plugin install session-memory-workflow@session-memory-workflow
```

### 2. Google Antigravity (AGY) 一键安装与同步
Antigravity 官方用户插件目录位于 `~/.gemini/config/plugins/session-memory-workflow/`。安装器预检并备份受管副本，未知项保留。首次接管旧安装时核对差异后传 --previous-hash SHA256。中断后重跑先恢复，再执行更新。回滚用 node scripts/install_agy_plugin.js --rollback run-编号。
```bash
# 一键安装与同步 (Node.js 18+, 推荐)
node scripts/install_agy_plugin.js

# Python 兼容入口，同样需要 Node.js
python scripts/install_agy_plugin.py

# 仅预览安装计划与死锁检测 (Dry Run)
node scripts/install_agy_plugin.js --check
```

### 3. ZCode (Z.ai) 一键导出与安装
ZCode 采用快照物理隔离机制，安装脚本自动完成白名单复制并生成 `~/.zcode/plugin-workspace/task-loop/` 本地市场：
```bash
# 一键导出与同步
node scripts/install_zcode_plugin.js

# 打开 ZCode Settings -> Plugin Management -> Discover -> [+] 添加本地目录 ~/.zcode/plugin-workspace/task-loop
```

### 4. OpenAI Codex 插件集成

**从 GitHub 安装 `session-memory-workflow`**

```bash
codex plugin marketplace add https://github.com/JHJ1848/session-memory-workflow.git
codex plugin add session-memory-workflow@session-memory-workflow --json
```

**更新已从 GitHub 安装的 `session-memory-workflow`**

```bash
codex plugin marketplace upgrade session-memory-workflow --json
codex plugin add session-memory-workflow@session-memory-workflow --json
codex plugin list --marketplace session-memory-workflow --json
```

`marketplace upgrade` 刷新 Git 市场快照，`plugin add` 将该快照中的插件写入安装缓存。新安装或更新 Hook 定义后，在 Codex 中审核并信任当前 Hook，然后用实际任务验证提示是否出现。[OpenAI 插件打包与 Hook 说明](https://developers.openai.com/plugins/build/plugins)

每次升级先记录已启用的插件版本、当前 Main 和需保留的专题绑定。安装后核对版本和 Hook 信任状态，确认每个项目只有一个 Main 提示来源。停用已由新包接管的旧入口，保留仍供其他项目或宿主使用的脚本与数据。旧缓存是否清理由回滚需求决定。[升级与回退](references/session-memory-workflow-migration.md#验收与回退)

**本地验收 `session-memory-workflow` 合并候选**

在包含首批合并改动的源码根目录运行。将 `../session-memory-workflow-preview` 换成仓库外、父目录已存在且尚未使用的输出目录。

```bash
node scripts/export_codex_plugin.js --check
node scripts/export_codex_plugin.js --out ../session-memory-workflow-preview
codex plugin marketplace add ../session-memory-workflow-preview
codex plugin add session-memory-workflow@session-memory-workflow-candidate --json
codex plugin list --marketplace session-memory-workflow-candidate --json
```

`--check` 核对候选清单、Hook、Skill 入口和本地引用，回执列出入口及描述的 UTF-8 字节数。`init` 和 `project-memory` 保留在候选包中，Codex 用户可通过 `$` 点名调用。

合并候选当前从本地市场安装。GitHub 安装命令以 [GitHub 市场清单](https://github.com/JHJ1848/session-memory-workflow/blob/master/.claude-plugin/marketplace.json) 实际提供的插件名为准。验收候选的主会话提示时，在测试环境中仅启用一套提供该提示的 Hook。

---


---

## [ZCode Install Guide] ZCode 详细安装指南

本章节面向想在 **ZCode (Z.ai)** 宿主中使用 task-loop 的用户，完整覆盖从取码、安装、客户端加载到验证与卸载的全流程。整个流程约 3 分钟，全程零外部依赖。

### 一、前置条件

```json
[
  { "item": "ZCode 客户端 / CLI", "requirement": "3.9.x 及以上（含 Plugin Management 与本地市场能力）", "check": "Settings 菜单中存在 'Plugin Management' 即满足" },
  { "item": "Node.js", "requirement": "18+ （主力运行时；脚本与全部 Hook 基于 Node 标准库，零 npm 依赖）", "check": "node --version" },
  { "item": "Python 3.8+", "requirement": "可选。仅当使用 Python 版安装器或 Hook 兜底时需要（零 pip 依赖）", "check": "python --version" },
  { "item": "Git", "requirement": "仅用于拉取源码仓库", "check": "git --version" }
]
```

### 二、第一步: 获取项目源码 (单主干 master 统一集成)

```bash
# 克隆仓库 (master 单主干全量内置 Google AGY、ZCode、Codex、Claude 四大厂商适配层)
git clone <仓库地址> task-loop
cd task-loop

# 自检: 确认 ZCode 插件适配层存在
# Windows (PowerShell) : Test-Path .zcode-plugin/plugin.json
# macOS / Linux        : test -f .zcode-plugin/plugin.json && echo OK
```

### 三、第二步: 执行一键安装

```bash
# 基础安装 (Node.js 18+, 推荐)
node scripts/install_zcode_plugin.js

# 或 Python 3.8+ 备选 (零 pip 依赖, 与 Node 版行为一致)
python scripts/install_zcode_plugin.py
```

脚本自动完成三件事:

1. **校验源仓库**: 读取 `.zcode-plugin/plugin.json` 并校验 name 满足 ZCode 清单规范 `^[a-z0-9][a-z0-9._-]{0,127}$`;
2. **白名单快照复制**: 只拷贝运行时必需集合到默认目标 `~/.zcode/plugin-workspace/task-loop/`（幂等覆盖，重跑即刷新），同时排除一切开发态内容;
3. **生成市场清单**: 在目标根部写入 `marketplace.json`（市场名 `task-loop-local`, 插件 `task-loop`, source `./`）与导出说明 `EXPORT-INFO.md`。

复制白名单与排除项明细:

```json
[
  {
    "copied_dirs": [".zcode-plugin", "hooks", "skills", "rules", "scripts", "templates", "references", "config", "assets"],
    "copied_files": ["plugin.json", "hooks.json", "SKILL.md", "README.md", "LICENSE"],
    "excluded": ["tests/", "docs/", "AGENTS.md", ".git", "__pycache__/", "*.pyc", ".idea/"]
  },
  {
    "target_layout": [
      "~/.zcode/plugin-workspace/task-loop/",
      "├── marketplace.json     # 客户端 Discover 页识别的本地市场清单",
      "├── EXPORT-INFO.md       # 导出时间与来源说明",
      "├── .zcode-plugin/plugin.json",
      "├── hooks/hooks.json     # SessionStart/UserPromptSubmit/PreToolUse 三钩子",
      "├── skills/              # session-memory-workflow 等 12 个整合技能",
      "└── scripts/             # Hook 协议适配层 + 调度 Provider 全集"
    ]
  }
]
```

可用参数一览:

```json
[
  { "flag": "--check", "runtime": "js/py 皆可", "effect": "仅校验源仓库并打印安装计划（目标/目录/文件/市场名），不写任何文件" },
  { "flag": "--dest <path>", "runtime": "js/py 皆可", "effect": "自定义目标根目录（实际仍写入 <path>/task-loop 子目录）；默认为 ~/.zcode/plugin-workspace" },
  { "flag": "--enable", "runtime": "js/py 皆可", "effect": "额外将 task-loop@task-loop-local=true 写入 ~/.zcode/cli/config.json 的 plugins.enabledPlugins（写前自动备份 config.json.bak-task-loop-install）" },
  { "safety_guards": ["目标目录与源仓库相同或互为父子包含关系时拒绝执行（防自吞）", "复制过滤垃圾文件并在完成后二次清扫"] }
]
```

### 四、第三步: 在 ZCode 客户端加载本地市场

安装脚本结尾会打印同样的指引。图形界面操作路径如下:

1. 打开 **Settings（设置） -> Plugin Management（插件管理）**；
2. 切换到 **Discover（发现）** 标签页，点击 **[+]** 添加市场；
3. 选择 **Local directory（本地目录）** 类型，浏览选择安装根目录:
   - 该目录根部必须能直接看到 `marketplace.json` 文件；
   - 默认即 `~/.zcode/plugin-workspace/task-loop`。
4. 客户端识别出市场 **task-loop-local** 后，列表会出现插件 **task-loop**；
5. 点击该插件的 **Install（安装）**, 再确认状态为 **Enabled（已启用）**；
6. 打开 task-loop 的详情页，确认其列出的三个 Hook（SessionStart / UserPromptSubmit / PreToolUse）均显示 **runnable**；
7. 重启一个会话（或在设置里 Reload 插件）使钩子生效。

安装副本位于 `~/.zcode/plugin-workspace/task-loop/`，客户端配置位于 `~/.zcode/cli/config.json`。`~` 表示当前用户主目录。

### 五、第四步: 验证安装生效

按顺序逐项自检（任一不通过先做第 6 步的重载再复查）:

```json
[
  { "check_id": "V1", "item": "插件列表可见", "method": "Plugin Management -> Installed 列表存在 task-loop 且开关为 Enabled" },
  { "check_id": "V2", "item": "Hook 可运行", "method": "task-loop 详情页三条 Hook 状态均为 runnable" },
  { "check_id": "V3", "item": "静默与去重", "method": "普通输入无提示，活动派单首次有提示，重复输入静默" },
  { "check_id": "V4", "item": "命令行冒烟", "method": "手动回放采样 payload: echo '{\"session_id\":\"test\",\"cwd\":\".\"}' | node scripts/hooks/inject_session_context_zcode.js ，应输出合法 hookSpecificOutput JSON 且退出码 0" },
  { "check_id": "V5", "item": "会话内省可用", "method": "node scripts/find_project_sessions.js --vendor zcode 能列出本项目历史会话（依赖本机已有 ZCode 会话记录）" }
]
```

### 六、日常刷新与卸载

**刷新（升级代码后同步副本）**——Git 工作区只是开发目录，ZCode 客户端永远只读取安装副本，因此改完代码必须重新执行安装脚本:

```bash
git pull
node scripts/install_zcode_plugin.js     # 幂等整目录覆盖, 无需先删除
```
然后在客户端重载插件（或重启会话）。开启新对话即可使用最新版本。

**卸载**——两处清理（副本目录可直接整删；如使用了 --enable 再手动移除对应键或恢复备份文件）:

```text
1. 删除安装副本: rm -rf ~/.zcode/plugin-workspace/task-loop   (Windows: 直接删除同义目录)
2. 启用开关: 移除 ~/.zcode/cli/config.json 中 plugins.enabledPlugins 内的
   "task-loop@task-loop-local" 键, 或用备份 config.json.bak-task-loop-install 还原;
   也可在客户端 Plugin Management 界面中对 task-loop 执行 Disable/Uninstall。
```

### 七、常见问题 (FAQ)

```json
[
  {
    "faq_id": "FAQ 1",
    "question": "安装时报错 '未找到 .zcode-plugin/plugin.json'",
    "answer": "本项目自 v1.3.0 起已全量合并至 master 单主干统一演进。请执行 git pull 获取 master 分支最新代码后重试。"
  },
  {
    "faq_id": "FAQ 2",
    "question": "Discover 页添加目录后看不到任务循环市场",
    "answer": "选择的层级不对：请选中根部直接含有 marketplace.json 的目录本身 (~/.zcode/plugin-workspace/task-loop)，而不是它的上级 plugin-workspace 目录。"
  },
  {
    "faq_id": "FAQ 3",
    "question": "插件已启用但会话没有任何注入",
    "answer": "普通会话默认静默。活动派单缺提示时检查宿主加载版本和身份分区。"
  },
  {
    "faq_id": "FAQ 4",
    "question": "直接把 Git 工作区当市场目录添加可行吗",
    "answer": "强烈不建议。工作区会被切分支/编译污染，客户端引用的是实时文件；请始终经由安装脚本生成 ~/.zcode 下的稳定快照副本。"
  },
  {
    "faq_id": "FAQ 5",
    "question": "收尾会自动归档吗？",
    "answer": "只提示脱敏差异。归档需要明确授权，只读任务不写。"
  }
]
```

---

## [Version & Roadmap] 版本与演进记录

```json
[
  {
    "version": "1.5.1",
    "created_at": "2026-09-17",
    "updated_at": "2026-09-17",
    "status": "Codex Thread Lifecycle & Cross-Vendor Boundaries",
    "highlights": [
      "/init 按 docs/memory/*.md 主动补齐缺失专题会话，并保持当前厂商分区绑定",
      "Codex 正式 threadId/clientThreadId 生命周期与 project environment 适配",
      "明确 model/thinking 的角色默认值与优先级",
      "收敛跨厂商 Session/Hook 能力边界，不声明 Codex 自动 Hook 已支持"
    ],
    "verified_governance": [
      "✓ 版本说明明确区分 Codex 会话生命周期适配与自动 Hook 能力边界，避免将后者表述为已支持"
    ]
  },
  {
    "version": "1.5.0",
    "created_at": "2026-09-14",
    "updated_at": "2026-09-14",
    "status": "Codex Creation Model Policy & Dashboard Console",
    "highlights": [
      "Codex 专属创建期模型与推理深度策略 (Main: Astra/medium, Topic: Terra/xhigh, Subagent: Luna/max)",
      "Codex 分派器 CLI 与 Desktop App Server 参数注入，修复 --reasoning-effort 丢失缺陷",
      "全新单文件控制面板 (dashboard/index.html)，支持原生 HTML5 看板拖拽、0.2s 磁盘实时静默写盘与焦点保护",
      "控制面板增加磨砂透明玻璃二次确认弹窗（流转与删除）、上方标签栏定时任务状态监控与 IndexedDB 句柄持久化",
      "跨运行时双语 (Node.js/Python) 模型策略对拍测试通过 (51/51 PASS)，多厂商状态物理隔离保证"
    ],
    "verified_governance": [
      "✓ Codex 策略创建期单向注入：只写 vendors.codex 分区，后续模型控制权 100% 归还用户",
      "✓ 控制面板 0 Emoji 与纯原生自包含：零外部打包器依赖，全量矢量 SVG 与结构化纯文本"
    ]
  },
  {
    "version": "1.4.0",
    "created_at": "2026-09-07",
    "updated_at": "2026-09-07",
    "status": "Multi-Vendor Resilience & Parity",
    "highlights": [
      "四大厂商 Provider 植入 Schema 版本指纹探针，实现损坏日志/坏行优雅降级容错与结构化报警",
      "find_project_sessions 采用安全隔离聚合架构，杜绝单厂商异常影响全盘扫描",
      "双运行时策略收敛：确立 Node.js (18+) 为 Primary 黄金事实源，Python (3.8+) 为零外部依赖标准库薄适配",
      "引入 test_contract_parity 对拍测试，100% 校验状态机、Hook 判定与会话探针跨运行时等价性",
      "引入 GitHub Actions 跨平台 (Linux/Windows) 与跨版本 (Node 18/20/22, Python 3.8/3.10/3.12) CI 矩阵",
      "端到端跨厂商全链路冒烟测试 test_multivendor_smoke",
      "彻底清除历史遗留分支描述，完成 master 单主干统一化发布"
    ],
    "verified_governance": [
      "✓ 零污染 Hook 治理落地：通过 PreInvocation Hook 按专题自动注入专属提示词与治理规则，彻底消除对用户项目 AGENTS.md 的侵入与污染",
      "✓ 官方规范严格对照：对 AGY 官方文档 / SDK 文档与本地所有引用文档（原语签名、参数类型、生命周期与错误行为）进行全面严格核对与走查，彻底杜绝幻觉与语义偏差"
    ]
  },
  {
    "version": "1.2.0-plugin",
    "created_at": "2026-08-25",
    "updated_at": "2026-08-25",
    "status": "Antigravity Plugin Architecture",
    "highlights": [
      "升级为 Antigravity Plugin 插件包体系 (plugin.json, hooks.json, rules/)",
      "新增 PreInvocation 零开销会话元数据自动感知注入 Hook (inject_session_context)",
      "新增 PreToolUse Allowlist 物理修改边界硬门禁拦截 Hook (enforce_allowlist)",
      "支持 Antigravity、Codex、Claude Code 三大厂商会话反向内省与统一抽象",
      "全量调度与 Hooks 脚本支持 Node.js (主力) 与 Python 3.8+ (备案) 双运行时",
      "1/2/3 复杂度分级调度与自动化派单包生成",
      "持久化状态机与渐进式披露参考注册表",
      "新增子代理专题 (subagent) 与钩子专题 (hook) 独立闭环"
    ]
  }
]
```

---

## [License] License
MIT License.
