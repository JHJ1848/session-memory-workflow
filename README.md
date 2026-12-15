# Session Memory Workflow（`session-memory-workflow` / `SMW`）

插件使用各宿主原生清单与 8 个按需加载的 `SKILL.md`（AGY 安装包另附 `subagent`）。不注册生命周期 Hook，不做全局提示词注入，不启动常驻服务，不引入数据库或外部依赖。所有脚本仅在显式调用时按插件根定位运行，并显式传入目标项目根；任务白名单仅作约定与验收依据，执行权限由宿主控制。

## 分层架构与设计取舍

- **项目知识层（文档即事实源）**：`docs/MEMORY.md`、`docs/memory/` 与 `docs/change/` 存储主索引、专题现状与历史变更，独立于宿主并可随项目迁移。
- **状态与绑定层（运行态分离）**：`.agents/session-memory-workflow/` 保存按宿主隔离的会话绑定与任务状态，`.agents/project-memory/` 保存排查进度与临时证据，不与项目知识正文混写。
- **证据引擎层（按需 CLI）**：`skills/project-memory/scripts/project-memory.js` 等脚本只在被调用时返回带来源、`outcome`（`matched` / `partial` / `history_only` / `legacy_unmanaged` / `needs_review` / `navigation_only` / `no_match`）与时效标识的局部证据（简版默认最多 3 篇，可按需 `--limit`/`--full`），未命中不回整篇，旧框架可用 `--mode keep` 只读查证。
- **触发与权限层（Skill 与宿主）**：Skill 只定义“查现状和证据 -> 执行 -> 仅在已启用且有实质变化时给一次短提醒 -> 仅确认后归档”的调用时机，绝不声称自动执行；文件与命令权限完全交由宿主裁决。

- **会话入口**由 `session-init` 注册主会话并对齐专题，旧 `/init` 请求归入 `session-init`。`new-session` 先查现有可续接绑定。Codex 以宿主返回的正式 `threadId` 落绑定，排队回执继续等待正式 ID。
- **Codex 会话重建**使用 `rebuild-session`，根据旧转录与项目记忆交接，创建同名会话。验证新绑定后归档旧会话。初始化的主会话统一命名为 `[Main] <项目显示名>`。
- **编排与独立任务**由 `session-memory-workflow`（整合原 `workflow`、`task-loop`、`create-task`）统一承载。按任务规模与持续性选择最合适的方式：简单直改与单域排查可直接处理；并行扇出或阶段流水线推荐原生 `/run-workflow`；多角色协作或隔离沙箱推荐 `/swarm` 或 `invoke_subagent`；需要长期领域沉淀与跨轮次 KV Cache 时，复用或创建长期专题物理会话（命名示例 `[01]-[xxx]`），在需要独立开任务或向已有专题派单时按 `skills/session-memory-workflow/references/dispatch-runtime.md` 定界（明确 `EXPLORE` / `WORK`、文件白名单与验收条件），默认用宿主轻量发信协作，也可按需启用文件状态机队列与租约。

## 从历史版本中保留的经验

- **项目知识要能搬走。** 主记忆、专题和明细用相对链接。迁移时一并带上 `AGENTS.md`、`docs/` 和关联子项目。本仓库默认忽略这些文件，单独克隆源码不能恢复本机记忆。
- **任务与会话分开恢复。** `.agents/` 里的排查证据和未完成任务需要单独安全交接。新设备先核验宿主账号与正式会话 ID，不复用旧设备的租约、锁或临时进程。
- **脚本按插件位置找依赖，按指定项目找数据。** 跨项目调用显式传 `--project-root` 或 `--workspace`，路径加引号。普通对话不扫描、不写入。
- **升级验收用真实产物。** 从另一个工作目录运行打包后的入口，覆盖中文、空格、旧目录合并及只读查询。Windows Node 24.11.1 曾出现无过滤递归复制到中文目录后目标缺失，备份和导出均须检查目标。见[导出测试](tests/test_codex_export.test.js)与[迁移测试](tests/test_state_directory.test.js)。
- **记录变化的原因。** 专题正文保留当前结论和适用范围，历史明细保留旧口径、替代依据和待验收项。实现完成与现场验收分别记录。

### 项目记忆与数据归属

在 Codex 中说“打开项目状态”或“刷新项目状态”，可在右侧原生文件标签页查看任务排查与项目记忆框架。按需生成本地 Markdown 快照（`.codex/smw/项目状态.md`），不启动服务，不上传到云端。使用 `node scripts/project_panel.js <项目根> --write` 刷新，省略 `--write` 只输出到终端。

发现旧目录、双目录或缺失时先提示，确认后统一到 `.agents/session-memory-workflow/`。同 ID 任务、绑定或同名配置冲突以新目录为准，原始文件保留在 `.agents/smw-backup-*/`。迁移前请暂停其他写入。仅检查用 `node scripts/state_directory.js <项目根>`，执行加 `--apply`。不改项目名称、记忆正文或其他项目。

先查专题和证据。只在仍有分歧且答案会影响行动时，说明后果、提出建议并追问一个关键问题。参见[判断与示例](skills/memory-get/references/decision-checks.md)。

需要复核项目记忆时运行 `node skills/project-memory/scripts/project-memory.js inspect --project-root <项目根> --review`。命令只读受管索引，检查待复核场景、复核日期和替代记录引用，最多列出 20 个位置。旧格式可用 `get --mode keep` 查阅。检查结果不代表实际业务验收，也不会触发自动归档。

- **项目记忆**由 `memory-init` 显式初始化或迁移。`memory-get` 只读检索，`memory-put` 在确认后归档。新项目先执行 `memory-init`，再执行 `session-init`。已有项目先查看记忆状态和现有绑定。
- **两个数据源**各有明确职责。`.agents/session-memory-workflow/sessions.json`（兼容旧 `.agents/task-loop/sessions.json`）按宿主保存 `main_thread_id`、模块与会话绑定。`docs/MEMORY.md`、`docs/memory/` 和 `docs/change/` 存储主索引、专题知识和历史变更。记忆临时材料位于 `.agents/project-memory/`。
- **接入契约**使用 `module_key` 和项目相对路径 `memory_doc`。已有文档可直接复用。已通过 `memory-init` 接入受控框架的 Codex 项目，在缺文档时使用 `project-memory.js provision` 建档。旧项目升级后沿用已有绑定与记忆。`--dry-run` 只预览。记忆运行时要求 Node.js 20+，会话脚本保留 Node.js 和 Python 入口。

通用版有 8 个入口。任务与面板用 `session-memory-workflow`。记忆管理用 `memory-init`、`memory-get`、`memory-put`。会话管理用 `session-init`、`new-session`、`rebuild-session`、`session-control`。AGY 安装包另附 `subagent`。

---

## [Core Features] 核心特性

- **多厂商环境感知（Vendor-Agnostic）**：按需扫描并解析指定项目的历史 Agent 会话（AGY / ZCode / Codex / Claude），提取交互元数据与上下文。
- **多模式编排与专题路由（Adaptive Orchestration & Routing）**：按任务规模与持续性自由选型——简单直改与文档维护就地闭环，并行流水线优先 `/run-workflow`，多角色协作优先 `/swarm` 或 `invoke_subagent`，长期领域演进则交由长期专题物理会话（`[01]-[xxx]`）沉淀上下文并经由 sidebus 协同交付。
- **1 / 2 / 3 复杂度分级调度（Complexity Tiering）**：
  - **Level 1（简单）**：范围明确的单点任务。
  - **Level 2（标准）**：单模块任务，明确依赖与验收范围。
  - **Level 3（复杂）**：跨模块改动按依赖和写入范围拆分，由专题分别实施，再由主会话统筹验收。
- **双运行时环境支持（Dual Runtime: Node.js & Python）**：会话工具以 Node.js 18+ 为主，提供 Python 3.8+ 入口。合并候选的项目记忆模块使用 Node.js 20+。

---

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

## 安装

会话工具需 Node.js 18+，项目记忆功能需 Node.js 20+。旧版升级后请在新会话核对实际加载的技能，移除自行登记的旧 SMW 命令，保留其他插件的配置。

### Claude Code

通过 GitHub 市场安装 `session-memory-workflow@session-memory-workflow`。

### AGY 与 ZCode

分别使用 `node scripts/install_agy_plugin.js` 和 `node scripts/install_zcode_plugin.js`。AGY 安装包附带专属的子代理入口。

### 4. OpenAI Codex 插件集成

GitHub 版提供 8 个按需入口。公开目录候选 ZIP 仅包含独立的记忆与状态查询技能，两种包均无自动脚本，任选其一。


用 Python 3 运行 `python scripts/export_public_plugin.py ../session-memory-workflow-public.zip` 生成独立的 Skills only ZIP。目标文件须不存在。不要将仓库快照或 `export_codex_plugin.js` 的输出直接提交到公开目录。提交时按[官方发布流程](https://developers.openai.com/plugins/deploy/submission)选择已验证的开发者身份，并复核目录展示名与审核结果。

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


`marketplace upgrade` 刷新 Git 市场快照，`plugin add` 安装该快照。检查版本和启用状态。升级不需要新增脚本信任。


**本地验收 `session-memory-workflow` 合并候选**

在包含首批合并改动的源码根目录运行。将 `../session-memory-workflow-preview` 换成仓库外、父目录已存在且尚未使用的输出目录。

```bash
node scripts/export_codex_plugin.js --check
node scripts/export_codex_plugin.js --out ../session-memory-workflow-preview
codex plugin marketplace add ../session-memory-workflow-preview
codex plugin add session-memory-workflow@session-memory-workflow-candidate --json
codex plugin list --marketplace session-memory-workflow-candidate --json
```

`--check` 核对候选清单、无自动入口、Skill 入口和本地引用，回执列出入口及描述的 UTF-8 字节数。记忆运行时保留原路径，不再注册独立入口。


## [License] License
MIT License.
