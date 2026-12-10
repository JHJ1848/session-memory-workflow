# [SDK Index] 跨厂商智能体控制 SDK 体系规范

本文档定义了 `task-loop` 中跨厂商智能体（Google Antigravity、OpenAI Codex 与 Anthropic Claude Code）的核心解耦架构规范，涵盖 **Hook 拦截与上下文注入**、**Session 会话调度与状态持久化** 以及 **Question 原生问答与选项交互** 三大核心支柱，并定义不新增 runtime 的 **Execution/Capability/Authority Context** 跨切面边界。

> **文档编写规范（重要）**：本仓库所有内部 `.md` 文档严格禁止使用 Markdown 表格语法（管道符与横线分隔表），结构化映射矩阵与参数契约统一使用 `json` 代码块或无序/有序列表表达。

---

## 一、三大跨厂商解耦支柱与执行边界 (Three Pillars + Execution Boundary)

```text
┌────────────────────────────────────────────────────────────────────────┐
│                   task-loop 跨厂商智能体解耦体系架构                   │
├──────────────────┬──────────────────────┬──────────────────────────────┤
│ 1. Hook 体系     │ 2. Session 体系      │ 3. Question 体系             │
│ (references/sdk/ │ (references/sdk/     │ (references/sdk/             │
│  hook.md)        │  session.md)         │  question.md)                │
├──────────────────┼──────────────────────┼──────────────────────────────┤
│ • PreInvocation  │ • get_current_id()   │ • ask_user_choice()          │
│   瞬态上下文注入 │ • scan_sessions()    │ • confirm_action()           │
│ • PreToolUse     │ • spawn() / send()   │ • 杜绝纯文本手打选项红线     │
│   白名单物理门禁 │ • manage() / fork()  │ • 原生交互模态与单键降级     │
│ • 零污染项目规则 │ • Schema v4/v5 状态  │ • 决策推演与门禁审批统一     │
└──────────────────┴──────────────────────┴──────────────────────────────┘
```

QuestionProvider 是现有契约支柱，继续负责原生问答、选项和确认交互；下述第四项是跨切面执行边界，不是新的运行时或第四个 Provider。

```json
{
  "boundary": "Execution/Capability/Authority Context",
  "fields": [
    "host capability",
    "workspace environment",
    "role model/reasoning",
    "write permission/lifecycle"
  ],
  "codex_formal_id_rule": "只接受 formal threadId/thread_id；clientThreadId/queued -> PENDING_CREATION",
  "codex_model_precedence": ["用户显式选择", "既有 session.model_config", "role 默认"]
}
```

```json
[
  {
    "pillar": "Hook 生命周期与安全拦截",
    "doc_path": "references/sdk/hook.md",
    "core_features": [
      "PreInvocation 会话感知与瞬态治理规则注入，实现零污染 AGENTS.md",
      "PreToolUse 工具调用前 Allowlist 物理白名单硬门禁拦截",
      "ALLOWLIST_EXPANSION_REQUEST 反向审批双向闭环机制",
      "Node.js (18+) 与 Python (3.8+) 双轨标准库零依赖实现"
    ]
  },
  {
    "pillar": "SessionProvider 会话调度与持久化",
    "doc_path": "references/sdk/session.md",
    "core_features": [
      "六大标准原语: get_current_session_id, scan, spawn, send, manage, await_reply",
      "Schema v4/v5 顶层厂商独立分区持久化与物理镜像文件 (sessions.<vendor>.json)",
      "粘性绑定保护 (Sticky Binding Lock) 机制",
      "双阶梯看门狗: 30s 响应探针循环与 120s 偏差巡检门禁"
    ]
  },
  {
    "pillar": "QuestionProvider 原生问答与选项交互",
    "doc_path": "references/sdk/question.md",
    "core_features": [
      "避免纯文本提问 ('请回复确认落盘') 不良惯性与脆弱交互",
      "优先且强制调用宿主原生问答组件 (AGY ask_question / Codex Desktop 选项 / Claude Confirm)",
      "推荐项标注 (Recommended) 与用户第一人称响应视角规范",
      "Node.js 与 Python 双轨交互单键降级保障"
    ]
  }
]
```

---

## 二、聚焦三大厂商 SDK 深度对接规范 (Three Focus Vendors)

```json
[
  {
    "vendor": "Google Antigravity (AGY)",
    "doc_path": "references/sdk/agy.md",
    "official_docs_path": "references/sdk/antigravity-official-docs.md",
    "status": "主力支持 (Primary Native)",
    "capabilities": [
      "原生问答交互: ask_question 交互式模态弹窗与选项",
      "生命周期 Hook: PreInvocation 动态注入, PreToolUse 物理拦截",
      "内置 Sidebus 与定时原语: send_message / invoke_subagent / define_subagent / manage_subagents / schedule + manage_task",
      "原生多代理编排: /swarm 共享消息板 (swarm 工具) 与 run_workflow 动态 Python 编排引擎",
      "会话分叉: ForkConversation (branch-session) 保留既有步骤与工作区无感分叉",
      "官方 ConversationService Connect HTTP+JSON: Create/List/Get/Update/DeleteConversation，支持左侧目录实时改名/置顶/星标/归档/分组及跨项目 projectId 隔离",
      "跨项目通信与管理工具链: agy_conversation_service.{js,py} 与 manage_agy_conversation.{js,py} (list/get/create/rename/update/delete/cross-send + GOTCHA-002 四环境变量净化)",
      "后台守护与事件唤醒: Reactive Wakeup 零 Token 挂起机制与 agentapi CLI 管道",
      "官方 Python SDK (google-antigravity) 与 Node.js / Python 原生标准库双轨对接"
    ]
  },
  {
    "vendor": "OpenAI Codex",
    "doc_path": "references/sdk/codex.md",
    "status": "宿主能力适配 (Host-Capability Adapter)",
    "capabilities": [
      "交互选择组件与 CLI 单字符快速按键选项降级",
      "环境变量注入: CODEX_THREAD_ID / CODEX_SESSION_ID 读取",
      "Desktop App Tools 探测与 CLI 消息队列 (codex queue)",
      "/init 与 /new-session 缺失专题的 list_projects -> create_thread -> formal bind 闭环",
      "structuredContent/嵌套回执解析；clientThreadId/queued 显式 PENDING_CREATION",
      "创建期专属模型与推理深度策略 (Main: Astra, Topic: Terra, Subagent: Luna)",
      "状态持久化: vendors.codex 专属隔离分区"
    ]
  },
  {
    "vendor": "Anthropic Claude Code",
    "doc_path": "references/sdk/claude.md",
    "status": "已适配 (App-Hosted Provisioning)",
    "capabilities": [
      "终端原生交互确认原语 (Confirm / Select)",
      "Hooks 管道: stdin JSON 提取 .session_id 与 Exit Code 2 拦截",
      "活动会话查询: claude agents --json",
      "无头模式派发: claude -p --output-format json",
      "会话分叉与续接 (--resume, --fork-session)",
      "侧边栏可见性判定: ~/.claude/sessions 注册表 hostSessionId + kind",
      "App 宿主主动拉起专题会话: scheduled-task 通道 (产出 hostSessionId 会话)",
      "命名空间桥接: local_* (App) <-> 裸 UUID (CLI/hook)"
    ]
  }
]
```

---

## 三、双轨运行时优先策略与文档规范 (Dual-Runtime & Doc Standards)

1. **Node.js (18+) Primary 黄金事实源**：核心工作流工具、会话调度、Connect HTTP+JSON 客户端与 Hook 脚本优先使用 Node.js 执行，全部采用原生内置模块构建，零 npm 依赖；
2. **Python (3.8+) 标准库等价实现**：同步维护零 pip 依赖的标准库 Python 实现，作为跨平台兼容与无 Node 环境下的高兼容备选；
3. **双向契约对拍**：通过 `test_contract_parity.test.js` 与 `test_agy_conversation_service.*` 核验状态机、Hook 逻辑、ConversationService 客户端与会话探针跨运行时等价性；
4. **内部 `.md` 文档禁用 Markdown 表格规范**：所有 `references/`、`docs/` 与 `skills/` 下的内部 Markdown 文档严禁使用 Markdown 表格，统一使用 ` ```json ` 结构化代码块或列表表达多维映射。

---

## 四、权威参考源与文档归档

```json
[
  {
    "name": "Google Antigravity (AGY) SDK 规范",
    "doc_path": "references/sdk/agy.md",
    "type": "Architecture Specification"
  },
  {
    "name": "Hook 生命周期规范",
    "doc_path": "references/sdk/hook.md",
    "type": "Architecture Specification"
  },
  {
    "name": "SessionProvider 规范",
    "doc_path": "references/sdk/session.md",
    "type": "Architecture Specification"
  },
  {
    "name": "QuestionProvider 规范",
    "doc_path": "references/sdk/question.md",
    "type": "Architecture Specification"
  },
  {
    "name": "Antigravity SDK 官方文档精简归档",
    "doc_path": "references/sdk/antigravity-official-docs.md",
    "type": "Local Markdown Archive"
  },
  {
    "name": "Google Antigravity SDK 官方源码仓库",
    "url": "https://github.com/google-antigravity/antigravity-sdk-python.git",
    "type": "Git Repository"
  }
]
```
