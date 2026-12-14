# Google Antigravity (AGY) 会话与程序化 SDK 规范

Google Antigravity (AGY) 是 `task-loop` 的主力执行环境，提供了**宿主内部原生 Sidebus 工具链**、**原生多代理编排 (`/swarm` 与 `run_workflow`)**、**`ForkConversation` 会话分叉**、**官方 `ConversationService` Connect HTTP+JSON 接口**、**`agentapi` Sidebus CLI** 以及**官方外部 Python 程序化 SDK (`google-antigravity`)** 多层治理能力。

> **文档格式规范**：本仓库内部 `.md` 文档禁止使用 Markdown 表格语法，统一采用 `json` 代码块或列表描述结构化映射与接口契约。

---

## 一、宿主内部原生 Sidebus 与定时工具原语 (In-Session Native Tools)

在 Antigravity 宿主会话环境中，主会话与子代理、定时任务及后台工作流之间通过原生工具原语进行协同与生命周期管理：

```json
[
  {
    "category": "获取当前会话 ID (上下文注入)",
    "tool_or_sdk": "Runtime Metadata & Env",
    "signature": "<user_information> -> Conversation ID / ANTIGRAVITY_CONVERSATION_ID & ANTIGRAVITY_PROJECT_ID",
    "description": "当前会话感知：系统将当前会话 UUID 注入模型上下文，同时在终端环境变量中注入 ANTIGRAVITY_CONVERSATION_ID 与所属项目 ANTIGRAVITY_PROJECT_ID。"
  },
  {
    "category": "拉起子代理 (后台执行)",
    "tool_or_sdk": "invoke_subagent",
    "signature": "TypeName: 'self'|'research'|string, Role: string, Prompt: string, Workspace: 'inherit'|'branch'|'share', Model: 'inherit'|'flash_lite'|'flash'|'pro'",
    "description": "创建并后台运行子代理，返回唯一 conversationId。Workspace='branch'/'share' 提供隔离工作区，'inherit' 共享当前工作区；完成或阻塞时自动发信唤醒父代理。"
  },
  {
    "category": "动态定义子代理模板",
    "tool_or_sdk": "define_subagent",
    "signature": "Name: string, Description: string, SystemPrompt: string, EnableWriteTools?: bool, EnableSubagentTools?: bool, EnableMCPTools?: bool",
    "description": "在当前会话内声明专用子代理类型（默认携带代码检索与跨代理通信工具），供 invoke_subagent 反复调用。"
  },
  {
    "category": "原生 Sidebus 跨代理通信",
    "tool_or_sdk": "send_message",
    "signature": "Recipient: string (conversationId), Message: string",
    "description": "向既有的子代理、父代理或同级会话投递消息（仅限 Agent 间通信，不直接向用户输出）。目标会话保留既有的上下文与工具环境。"
  },
  {
    "category": "子代理生命周期管理",
    "tool_or_sdk": "manage_subagents",
    "signature": "Action: 'list'|'kill'|'kill_all', ConversationIds?: string[]",
    "description": "查询直接子代理实时状态与 conversationId，或终止指定/全部子代理及其派生树（同时清理 share/branch 隔离工作区，日志与产物保留）。"
  },
  {
    "category": "异步定时与 Cron 调度",
    "tool_or_sdk": "schedule + manage_task",
    "signature": "schedule({ DurationSeconds | CronExpression, Prompt, TimerCondition?: 'never'|'any'|senderId, IsDaemon?: bool, ExactTiming?: bool, MaxIterations?: int })",
    "description": "挂载一次性定时器或周期性 Cron 调度（严禁使用 shell sleep 轮询）。一次性定时器支持 TimerCondition 在匹配消息到达时提前取消并唤醒；通过 manage_task 执行 list/status/send_input/kill。"
  },
  {
    "category": "响应式挂机等待",
    "tool_or_sdk": "Reactive Wakeup",
    "signature": "结束当前 Turn 工具调用（零轮询挂起）",
    "description": "零 Token 事件驱动等待：派发子代理、后台命令或定时器后直接结束工具调用，任一消息/任务/定时器触发时系统自动唤醒主代理。"
  },
  {
    "category": "获取工程关联会话 (物理扫描 + 在线融合)",
    "tool_or_sdk": "Provider Scanner",
    "signature": "node scripts/providers/get_agy_project_sessions.js <root> --inspect [--offline]",
    "description": "遍历 ~/.gemini/antigravity/brain/ 定位工程关联会话；在线模式下优先融合 ConversationService 补充 runState、sidebar_title、project_id 与 tags。"
  },
  {
    "category": "系统级根会话创建与跨项目发信 (CLI)",
    "tool_or_sdk": "agentapi CLI",
    "signature": "agentapi new-conversation [--title=...] [--model=...] <prompt> / agentapi send-message [--title=...] <id> <content> / agentapi get-conversation-metadata <id>",
    "description": "位于 ~/.gemini/antigravity/bin/agentapi.bat（Windows）或 agentapi（POSIX），用于创建 nestingDepth=0 独立顶层根会话及跨进程/跨项目发信。"
  }
]
```

---

## 二、原生多代理编排与会话分叉 (`/swarm`、`run_workflow`、`ForkConversation`)

### 1. `/swarm` 原生共享消息板编排 (`swarm`)
* **触发边界**：仅在用户显式调用 `/swarm`、相关技能明确要求或当前会话已存在活跃 swarm 时启用；日常单任务委派应使用 `invoke_subagent`。
* **核心动作**：
  - `title`：设置 Swarm 面板展示标题。
  - `add`：向花名册（roster）添加工作者（`name`, `brief`, `fork`, `workspace: 'inherit'|'share'|'branch'`, `model`, 支持 `n` 个同构副本或 `tasks` 分片列表）；简报（brief）公开写入共享消息板。
  - `status` / `models` / `model` / `kill`：查询成员状态（`waiting` / `working` / `stopped` / `killed`）、在线切换等待中成员的模型（保留对话历史）、或终止成员并清理其独立工作区。
* **Overview 与防卡死监控**：协调者维护 `.system_generated/swarm/plan.json`（目标、任务与 outcome 分组线程供 Swarm UI Overview 渲染），并可按需派驻 `swarm_monitor` 定时检测全员沉睡导致的死锁并 `@mention` 唤醒。

### 2. `run_workflow` 动态 Python 编排引擎
当任务编排本身需要代码控制流（动态列表扇出、分阶段汇总、条件重试）时，使用 `run_workflow` 工具执行 Python 3.8+ 编排脚本（`Script` 或 `ScriptPath` + `Args` + `Cwd` + `WaitMsBeforeAsync`）：

```json
[
  {
    "primitive": "phase(name) / log(*args)",
    "behavior": "划分 UI 展示阶段并记录工作流输出日志。"
  },
  {
    "primitive": "agent(prompt, schema, role, type_name='self', workspace='inherit', model=None)",
    "behavior": "惰性定义工作流主代理节点。await agent(...) 执行单轮并按 schema 校验 finish() 结果；a = agent(...) 后反复 await a(...) 可在跨轮中保持上下文。"
  },
  {
    "primitive": "parallel(items, fn) / pipeline(items, fn)",
    "behavior": "parallel 并发执行所有条目并在任一失败时取消其余；pipeline 按顺序逐个串行执行并保持返回序。"
  },
  {
    "primitive": "call_tool(name, **args) / await trajectory(...)",
    "behavior": "在编排脚本中直接调用允许的工具，或只读检索本会话在 run_workflow 启动前的历史步骤（按 types/tools/step.index 过滤）。"
  }
]
```

* **边界差异**：`run_workflow` 创建的是隐藏在左侧会话列表之外、挂载在工作流步骤卡片下的主代理节点；若需要交互式长期子代理或用户可直达会话，请使用 `invoke_subagent` 或 `ConversationService.CreateConversation`。

### 3. `ForkConversation` 会话分叉 (`branch-session`)
* **能力定位**：基于内置 `branch-session` 技能与宿主原生 `ForkConversation` 操作，从既有会话的完整本地转录历史（截至选定轮次或最新完整历史）创建新分支会话。
* **触发方式**：
  - IDE UI：在原会话右键或三点菜单点击「Fork conversation」。
  - CLI 辅助：`node <PLUGIN_ROOT>/scripts/fork-session.mjs <conversation-id> [turn-number]`。
* **行为特征**：
  - 完整继承既有步骤与生成元数据（含工具调用及输出），**不发送新的模型 Prompt**。
  - 与原会话**共享当前工作区文件**（不会回滚磁盘改动，也不会自动新建 Git worktree）。
  - 不应使用摘要导出、消息重放或 `CreateConversation` / `startConversation` 替代原生分叉。

---

## 三、官方 `ConversationService` Connect HTTP+JSON 接口与 CLI 工具链

运行中的 Antigravity Language Server 通过本地 Connect HTTP+JSON 暴露 `product.v1.ConversationService`，使外部脚本、Hook 与自动化流水线能够直接管理本地顶层会话（包含**左侧边栏实时改名**与**跨项目 `projectId` 创建/查询**）。

> **作用域提醒**：在活跃代理轮次内调度临时子代理应继续使用 `invoke_subagent` 与 `send_message`；`ConversationService` 面向脚本、插件、自动化及顶层会话生命周期治理。

### 1. 接入协议与环境变量
* **环境变量**：
  - `ANTIGRAVITY_LS_ADDRESS`：Language Server 地址，支持 `host:port` 或 `http(s)://host:port`。
  - `ANTIGRAVITY_CSRF_TOKEN`：请求校验 CSRF 令牌。
  - `ANTIGRAVITY_PROJECT_ID`：调用方所属项目 ID（注意：`CreateConversation` 不会自动推断调用方项目，需显式传入该值）。
  - `ANTIGRAVITY_CONVERSATION_ID`：调用方当前会话 UUID。
* **HTTP 请求约定**：
  - URL：`POST http(s)://<ANTIGRAVITY_LS_ADDRESS>/product.v1.ConversationService/<Method>`
  - 请求头：`Content-Type: application/json`、`Connect-Protocol-Version: 1`、`x-antigravity-csrf-token: <ANTIGRAVITY_CSRF_TOKEN>`
  - 若本地沙箱拦截回环端口（连接被拒或 HTTP 403 `"Port ... not allowed for HTTP"`），需在沙箱外执行或提示审批。

### 2. 五大官方 RPC 方法规范

```json
[
  {
    "method": "CreateConversation",
    "request_fields": {
      "projectId": "string (可选；未传时可从 ANTIGRAVITY_PROJECT_ID 显式带入)",
      "environmentId": "string (可选；设置时必须同时提供 projectId)",
      "title": "string (可选；用户可见侧边栏标题)",
      "tags": "string[] (可选；写入 metadata.tags 供 ListConversations 过滤)",
      "model": "string (可选；'flash_lite' | 'flash' | 'pro' 或模型 ID，默认 'flash')",
      "prompt": "object[] (可选；形如 [{'text': '...'}]，省略或空值时创建空闲空会话)"
    },
    "response": "{ \"conversation\": <Conversation> }"
  },
  {
    "method": "ListConversations",
    "request_fields": {
      "pageSize": "number (可选；默认 20，最大 100)",
      "pageToken": "string (可选；分页游标，其余过滤条件需与上一次一致)",
      "projectId": "string (可选；按项目 ID 过滤)",
      "parentConversationId": "string (可选；传 '' 可仅列出无父级顶层会话)",
      "tags": "string[] (可选；要求 metadata.tags 命中全部列出标签)",
      "includeArchived": "boolean (可选；是否包含 annotations.archived=true 会话)"
    },
    "response": "{ \"conversations\": [<Conversation>, ...], \"nextPageToken\": \"...\" }"
  },
  {
    "method": "GetConversation",
    "request_fields": {
      "conversationId": "string (必填)"
    },
    "response": "Conversation { id, metadata: { createTime, projectId, environmentId, parentConversationId, rootConversationId, tags }, annotations: { title, tags, archived, pinned, starred, conversationGroupId }, state: { summary, runState: 'RUN_STATE_IDLE'|'RUN_STATE_RUNNING'|'RUN_STATE_CANCELLING', updateTime } }"
  },
  {
    "method": "UpdateConversation",
    "request_fields": {
      "conversationId": "string (必填)",
      "annotations": {
        "title": "string (实时修改 IDE 左侧目录显示标题)",
        "archived": "boolean (true 归档保留记录 / false 取消归档)",
        "pinned": "boolean (置顶/取消置顶)",
        "starred": "boolean (星标/取消星标)",
        "tags": "string[] (非空时替换 annotations.tags)",
        "conversationGroupId": "string (分组 ID；传 '' 清空分组，省略则保持不变)"
      }
    },
    "response": "更新后的 <Conversation> 对象（未传入的 annotations 字段保持原值）"
  },
  {
    "method": "DeleteConversation",
    "request_fields": {
      "conversationId": "string (必填)"
    },
    "response": "{}（永久不可逆删除；若仅需隐藏并保留历史，应改用 UpdateConversation 设置 archived=true）"
  }
]
```

### 3. 本仓库零依赖客户端与管理 CLI

本仓库提供 Node.js (18+) 与 Python (3.8+) 双端零外部依赖封装：

1. **底层 HTTP+JSON 客户端**：`scripts/providers/agy_conversation_service.js` / `scripts/providers/agy_conversation_service.py`
   - 自动读取 `ANTIGRAVITY_LS_ADDRESS`、`ANTIGRAVITY_CSRF_TOKEN`、`ANTIGRAVITY_PROJECT_ID`、`ANTIGRAVITY_CONVERSATION_ID`。
   - 提供 `createConversation` / `create_conversation`（自动将字符串 `prompt` 转换为 `[{"text": prompt}]`）、`listConversations` / `list_conversations`、`getConversation` / `get_conversation`、`updateConversation` / `update_conversation`、`deleteConversation` / `delete_conversation`（以及供同步扫描器使用的 `listConversationsSync` / `getConversationSync`）。
   - 未配置地址或令牌时安全返回 `{ "available": false, "ok": false, "reason": "..." }`，不抛出未捕获异常。

2. **统一管理 CLI**：`scripts/manage_agy_conversation.js` / `scripts/manage_agy_conversation.py`
   ```bash
   # 1. 列出会话（在线优先调用 ListConversations，不可用时自动降级到 get_agy_project_sessions 磁盘扫描）
   node scripts/manage_agy_conversation.js list [--project-id <id> | --workspace <dir> | --all] [--tags a,b] [--include-archived]

   # 2. 查询单个会话真实标题、annotations 与 state.runState
   node scripts/manage_agy_conversation.js get --id <uuid> [--workspace <dir>]

   # 3. 左侧边栏实时改名与状态更新，并同步写回 .agents/session-memory-workflow 状态文件
   node scripts/manage_agy_conversation.js rename --id <uuid> --title "[专题] 新标题" [--workspace <dir> --module <key>]
   node scripts/manage_agy_conversation.js update --id <uuid> --pinned true --starred true --tags a,b [--workspace <dir> --module <key>]

   # 4. 跨项目会话通信（含 GOTCHA-002 四环境变量净化与回执校验）
   node scripts/manage_agy_conversation.js cross-send --target-workspace <dir> --module <key> --message "<msg>" [--title="<title>"]
   node scripts/manage_agy_conversation.js cross-send --target-id <uuid> --message "<msg>" [--title="<title>"]

   # 5. 目标会话不存在时通过 CreateConversation 跨项目新建并投递首条消息
   node scripts/manage_agy_conversation.js cross-send --target-workspace <dir> --module <key> --create-if-missing --target-project-id <id> --message "<msg>" [--title "<title>"]
   ```
   * **状态文件原子同步**：`rename` / `update` 在传入 `--workspace` 时，调用 `task_loop_state` 原子更新 `.agents/session-memory-workflow/sessions.json`、`sessions.antigravity.json` 与 `topics.json`（不影响其他厂商分区）。
   * **跨项目通信安全净化（GOTCHA-002）**：`cross-send` 在拉起 `agentapi send-message` 前强制清理 `ANTIGRAVITY_CONVERSATION_ID`、`ANTIGRAVITY_TRAJECTORY_ID`、`ANTIGRAVITY_SOURCE_METADATA` 与 `ANTIGRAVITY_PROJECT_ID` 四个父级上下文变量，并核验回执 `conversationId === targetId`。

---

## 四、官方 Python 程序化 SDK (`google-antigravity`)

针对外部自动化脚本、CI/CD 流水线或独立 Python 编排服务，官方提供了开源 Python SDK（GitHub: [`google-antigravity/antigravity-sdk-python`](https://github.com/google-antigravity/antigravity-sdk-python)，PyPI: `google-antigravity`）：

### 1. 三层架构心智模型 (Three-Layer Architecture)
```text
┌──────────────────────────────────────────────┐
│  Layer 1 — Agent (Lifecycle & Config)        │
│  拥有: config, hooks, triggers, policies,    │
│        MCP bridges, tool runner, chat()      │
│  ┌──────────────────────────────────────────┐│
│  │  Layer 2 — Conversation (Session State)  ││
│  │  拥有: history, turn tracking,           ││
│  │        compaction indices, usage,        ││
│  │        send(), receive_steps(), cancel() ││
│  │  ┌──────────────────────────────────────┐││
│  │  │  Layer 3 — Connection (Transport)    │││
│  │  │  拥有: wire protocol, binary harness,│││
│  │  │        idle/wakeup, disconnect       │││
│  │  └──────────────────────────────────────┘││
│  └──────────────────────────────────────────┘│
└──────────────────────────────────────────────┘
```

### 2. 会话状态中枢 (`Conversation` API) 深度规范
```json
[
  {
    "property_or_method": "conversation.conversation_id",
    "type": "str",
    "description": "底层 Runtime 分配的会话全局 UUID。在首轮交互发生后生效，可回传用于跨进程持久化续接。"
  },
  {
    "property_or_method": "conversation.history",
    "type": "list[Step]",
    "description": "完整、未压缩的步骤轨迹历史（包含 TEXT_RESPONSE, TOOL_CALL, COMPACTION, FINISH 等强类型 Step）。"
  },
  {
    "property_or_method": "conversation.compaction_indices",
    "type": "list[int]",
    "description": "记录会话历史上发生上下文压缩的 Step 索引点。压缩点之前的 Step 已从活跃上下文剔除但仍保留在 history 中供审计。"
  },
  {
    "property_or_method": "conversation.total_usage",
    "type": "UsageMetadata",
    "description": "会话全生命周期的累计 Token 消耗（包含 prompt, cached_content, candidates, thoughts 细分数据）。"
  },
  {
    "property_or_method": "conversation.last_turn_usage",
    "type": "UsageMetadata | None",
    "description": "最近一轮交互消耗的增量 Token（通过轮次开始与结束快照精确做差计算）。"
  },
  {
    "property_or_method": "conversation.trajectory_usages",
    "type": "dict[str, UsageMetadata]",
    "description": "支持按 Trajectory ID 独立统计 Token 消耗。主 Agent 对应 conversation_id（或 'main'），每个 Subagent 拥有独立 trajectory_id 并单独核算消耗。"
  },
  {
    "property_or_method": "conversation.wait_for_wakeup(timeout=300.0)",
    "type": "async (float) -> bool",
    "description": "非阻塞等待底层会话事件唤醒，超时返回 False，唤醒成功返回 True。"
  },
  {
    "property_or_method": "conversation.cancel()",
    "type": "async () -> None",
    "description": "动态取消正在执行中的模型生成或工具调用轮次。"
  },
  {
    "property_or_method": "conversation.wait_for_idle()",
    "type": "async () -> None",
    "description": "阻塞直到当前轮次执行完毕并转入就绪空闲状态。"
  },
  {
    "property_or_method": "conversation.get_last_structured_output()",
    "type": "() -> Any | None",
    "description": "从最近的 FINISH 步骤中提取模型返回的结构化 JSON 输出。"
  }
]
```

### 3. 会话续接模式 (`SessionContinuationMode`) 与 ID 校验
* **三种续接模式**：
  - `types.SessionContinuationMode.RESUME ("resume")`：严格续接既有会话；**必须显式提供 `conversation_id`**，不存在则立即抛出异常。
  - `types.SessionContinuationMode.CREATE_OR_RESUME ("create_or_resume")`：默认高容错模式；若指定会话存在则续接，不存在则自动新建。
  - `types.SessionContinuationMode.CREATE_ONLY ("create_only")`：强制新建独立会话；若已存在同名会话则报错，杜绝状态意外覆盖。
* **会话 ID 格式硬性约束**：`conversation_id` 必须满足**长度 ≥ 32 字符**且仅包含正则 `^[a-zA-Z0-9-]+$`（如标准 UUIDv4），否则在配置校验阶段即被拒绝。

### 4. 会话上下文分层 Hook 体系 (`HookContext` & 8大生命周期)
* **三级上下文状态继承**：
  - `SessionContext`（会话级）：整个会话生命周期共享状态。
  - `TurnContext`（轮次级）：继承 `SessionContext`，单轮用户发信生命周期内共享。
  - `OperationContext`（操作/工具级）：继承 `TurnContext`，单次工具调用或模型调用内共享。
* **三大 Hook 类别**：
  - `InspectHook`（只读非阻塞）：用于日志、遥测与链路追踪（如 `@hooks.post_tool_call`）。
  - `DecideHook`（只读阻塞决策）：返回 `HookResult(allow=True/False, reason=...)` 决定是否放行或阻断操作（如 `@hooks.pre_tool_call_decide`）。
  - `TransformHook`（修改性阻塞）：用于对用户输入或工具输出进行动态脱敏与转换。
* **八大生命周期节点**：`on_session_start`、`on_session_end`、`pre_turn`、`post_turn`、`pre_tool`、`post_tool`、`on_tool_error`、`on_compaction`。

### 5. 工具感知会话状态 (`ToolContext`) 与 Skill 目录直接挂接
* **`ToolContext` 依赖注入**：
  自定义 Python 工具可声明 `ctx: ToolContext` 参数。SDK 在生成给大模型的 Tool Schema 中会**自动隐藏该参数**，并在执行时动态注入当前会话的 `ctx.conversation_id` 与跨工具线程安全状态存储（`ctx.get_state()` / `ctx.set_state()`）。
* **Skill 目录原生加载 (`skills_paths`)**：
  `LocalAgentConfig` 支持 `skills_paths=["./skills/task-loop"]` 直接批量挂接外部 SKILL.md 技能目录，与 Antigravity IDE 行为无缝统一。

### 6. 会话预算控制与中止原因 (`BudgetConfig` & `StopReason`)
```json
[
  {
    "config_field": "BudgetConfig",
    "parameters": {
      "max_model_calls": "限制单会话内模型推理轮次上限",
      "max_tool_calls": "限制单会话内工具调用次数上限",
      "max_input_tokens": "限制累计未命中缓存的输入 Token 上限",
      "max_output_tokens": "限制累计输出 Token (candidates + thoughts) 上限",
      "max_total_tokens": "限制全会话综合净 Token 消耗上限"
    }
  },
  {
    "enum": "StopReason",
    "values": [
      "UNSPECIFIED (正常收敛或未指定)",
      "MAX_MODEL_CALLS_EXCEEDED (超模型推理上限熔断)",
      "MAX_TOOL_CALLS_EXCEEDED (超工具调用上限熔断)",
      "MAX_INPUT_TOKENS_EXCEEDED (超输入 Token 上限熔断)",
      "MAX_OUTPUT_TOKENS_EXCEEDED (超输出 Token 上限熔断)",
      "MAX_TOTAL_TOKENS_EXCEEDED (超总 Token 上限熔断)",
      "QUOTA_EXHAUSTED (后端 API 配额耗尽熔断)"
    ]
  }
]
```

---

## 五、分层能力选型与边界建议

```json
[
  {
    "layer": "层级 1: 宿主内部协作与多代理编排 (In-Session Orchestration)",
    "technology": "invoke_subagent / define_subagent / send_message / manage_subagents / schedule / /swarm / run_workflow",
    "scenario": "在单个工作流或会话内部拆解并发子任务、编排分阶段 Python 流水线、或响应用户 /swarm 指令协同。",
    "characteristics": "零外部安装依赖、Reactive Wakeup 事件唤醒、可选 branch/share 隔离工作区。"
  },
  {
    "layer": "层级 2: 顶层会话治理与跨项目调度 (Local LS HTTP+JSON & Sidebus CLI)",
    "technology": "ConversationService (Create/List/Get/Update/Delete) + ForkConversation + agentapi CLI + manage_agy_conversation",
    "scenario": "创建持久化顶层专题窗口、左侧边栏实时改名/归档/置顶、跨项目通信 (cross-send)、以及扫描器补充 runState。",
    "characteristics": "通过 Connect HTTP+JSON 与 agentapi 直连 Language Server，配合 GOTCHA-002 四环境变量净化防止串线。"
  },
  {
    "layer": "层级 3: 外部独立自动化与流水线 (External Programmatic Loop)",
    "technology": "Python SDK (google-antigravity / antigravity-sdk-python)",
    "scenario": "外部 Python 自动化服务、CI 门禁脚本、或第三方调度系统以代码形式拉起并流式监控 Antigravity Agent。",
    "characteristics": "完整 Python 类型系统支持、细粒度 Thoughts 与 ToolCalls 事件流拦截、ToolContext 状态共享。"
  }
]
```

---

## 六、基于 `agentapi` 的顶层专题会话自动化创建与通信全流程

针对 **Sidecar 后台守护进程**、**外部 CI/Git Webhook 触发器** 或 **跨项目会话发信** 场景，Antigravity 提供了系统级命令行工具 `agentapi`（并可与 `ConversationService` 互补协作）：

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│                   agentapi 专题会话自动化创建与流转管道                     │
├─────────────────────────────────────────────────────────────────────────────┤
│ 步骤 1: 定位 agentapi 二进制执行文件                                         │
│         │                                                                   │
│         ▼                                                                   │
│ 步骤 2: agentapi new-conversation --title="..." "<prompt>"                  │
│         └─► 或 ConversationService.CreateConversation (支持显式 projectId)   │
│         │                                                                   │
│         ▼                                                                   │
│ 步骤 3: agentapi get-conversation-metadata <id> / GetConversation           │
│         └─► 核验工作区路径并持久化回写至 .agents/session-memory-workflow/sessions.json    │
│         │                                                                   │
│         ▼                                                                   │
│ 步骤 4: agentapi send-message [--title=...] <id> "<content>" / send_message │
│         └─► 目标会话执行任务并通过 Reactive Wakeup 自动回传结果              │
│         │                                                                   │
│         ▼                                                                   │
│ 步骤 5: UpdateConversation (archived: true / rename) 或 DeleteConversation  │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 1. 定位 `agentapi` 二进制执行环境
* **物理位置**：
  * Windows：`~/.gemini/antigravity/bin/agentapi.bat`（内部调用 `language_server.exe agentapi`）
  * Linux/macOS：`~/.gemini/antigravity/bin/agentapi`
* **核心命令签名**：
  * `agentapi get-conversation-metadata <conversation_id>`
  * `agentapi new-conversation [--model=<flash_lite|flash|pro|model_id>] [--title=<title>] [--profile=<profile>] <prompt>`
  * `agentapi send-message [--title=<title>] [--as-user [--model=<flash_lite|flash|pro|model_id>]] <recipient_id> <content>`

### 2. 父级环境变量净化 (GOTCHA-002)
在子进程中调用 `agentapi` 执行顶层创建或跨项目发信时，**必须清理全部 4 个父级上下文环境变量**：
- `ANTIGRAVITY_CONVERSATION_ID`（防止被识别为嵌套子代理或发错目标）；
- `ANTIGRAVITY_TRAJECTORY_ID`（保证独立的审计轨迹）；
- `ANTIGRAVITY_SOURCE_METADATA`（防止源会话元数据污染）；
- `ANTIGRAVITY_PROJECT_ID`（防止跨项目调度时绑定回原项目）。

### 3. 生命周期收尾与删除对比
* `agentapi` 本身不暴露 `delete-conversation` 子命令，以防止 CLI 误删历史记录；
* 程序化归档或删除可通过官方 `ConversationService` 完成：需要保留记录时调用 `UpdateConversation` 设置 `annotations.archived: true`，确认永久销毁时调用 `DeleteConversation`（亦可通过 `manage_agy_conversation.{js,py} update --archived true` 或 `delete` 调用）。

---

## 七、AGY 会话状态巡检与探针工具 (`inspect_agy_sessions` & `get_agy_project_sessions`)

通过专用巡检与扫描脚本，主控端与开发者可实时内省当前项目关联的所有实体会话状态：

### 1. 命令行调用
```bash
# Node.js 运行时（在线优先融合 ConversationService 补充 runState / sidebar_title / project_id / tags）
node scripts/inspect_agy_sessions.js --root . [--active-window 30] [--json] [--offline]
node scripts/providers/get_agy_project_sessions.js . --inspect [--offline]

# Python 运行时
python scripts/inspect_agy_sessions.py --root . [--active-window 30] [--json]
python scripts/providers/get_agy_project_sessions.py . --inspect [--offline]
```

### 2. 状态判定模型 (Status Matrix)
```json
[
  {
    "status": "ACTIVE",
    "condition": "已在 sessions.json 注册，且在 active-window（默认 30 分钟）内有最新活动，或 ConversationService 返回 runState=RUN_STATE_RUNNING。",
    "dispatch_guidance": "直接通过 sidebus (send_message / agentapi / manage_agy_conversation cross-send) 发信即可。"
  },
  {
    "status": "IDLE_SLEEPING",
    "condition": "已在 sessions.json 注册，但超过 active-window 无活动（处于后台休眠）。",
    "dispatch_guidance": "派单后必须向用户附带 [-> 点击切换至该会话](conversation://<session_id>) 唤醒卡。"
  },
  {
    "status": "UNREGISTERED",
    "condition": "本地 transcript 匹配当前工作区但尚未登记于 sessions.json 中。",
    "dispatch_guidance": "运行 /init 初始化重整或作为历史内省排查记录。"
  }
]
```

---

## 八、官方与项目文档索引 (Reference Registry JSON)

```json
[
  {
    "doc_name": "AGY SDK 规范 (本项目)",
    "relative_path": "references/sdk/agy.md",
    "description": "Google Antigravity 宿主工具原语、多代理编排、ForkConversation、ConversationService HTTP+JSON 与 Python SDK 规范"
  },
  {
    "doc_name": "跨厂商 SDK 主索引 (本项目)",
    "relative_path": "references/sdk/README.md",
    "description": "三大标准支柱与多厂商能力映射矩阵及文档编写规范"
  },
  {
    "doc_name": "SessionProvider 规范 (本项目)",
    "relative_path": "references/sdk/session.md",
    "description": "跨厂商 SessionProvider 抽象原语、Schema v4/v5 持久化与 GOTCHA-002 隔离协议"
  },
  {
    "doc_name": "会话控制专题技能 (本项目)",
    "relative_path": "skills/session-control/SKILL.md",
    "description": "跨厂商会话提供者、反向内省、Sidebus 实操指引与生命周期治理"
  },
  {
    "doc_name": "Antigravity Conversations API 技能 (内置)",
    "relative_path": "builtin/skills/conversations/SKILL.md",
    "description": "ConversationService Connect HTTP+JSON 官方 5 方法请求与响应规范"
  },
  {
    "doc_name": "Antigravity run_workflow 技能 (内置)",
    "relative_path": "builtin/skills/run-workflow/SKILL.md",
    "description": "动态 Python 多代理编排脚本引擎原语与约束规范"
  },
  {
    "doc_name": "Antigravity 官方指南与站点地图 (内置)",
    "relative_path": "builtin/skills/antigravity_guide/SKILL.md",
    "description": "Google Antigravity 官方 CLI、IDE、2.0 桌面端与 SDK 综合指南"
  }
]
```
