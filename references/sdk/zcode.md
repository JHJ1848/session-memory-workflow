# [SDK] ZCode (Z.ai) 深度对接规范

本文档记录 ZCode 会话存储与按需调用方式。

> 适用版本基线: ZCode Desktop / CLI 3.9.x（win32-x64 实测）。文中所有路径均为用户主目录相对路径，严禁硬编码绝对系统路径。

---

## 一、会话持久化拓扑 (Persistence Topology)

```json
[
  {
    "path": "~/.zcode/cli/db/db.sqlite",
    "role": "权威会话注册表 (SQLite, 只读内省入口)",
    "key_tables": [
      "session: id(sess_uuid), parent_id(子代理谱系), project_id, title, directory/path(项目根), task_type, time_created/time_updated(epoch 毫秒)",
      "input_history: session_id, text(kind='prompt' 的真实用户输入), time_created",
      "message / part: 会话消息与分段内容",
      "session_target / workflow_*: 目标预算与后台工作流编排记录"
    ],
    "safety_rule": "task-loop Provider 一律以 uri=file:...?mode=ro 只读模式打开，严禁写入宿主库"
  },
  {
    "path": "~/.zcode/cli/rollout/model-io-sess_<uuid>.jsonl",
    "role": "每会话模型 I/O 逐行转储 (Node.js 零依赖反向内省入口)",
    "line_shape": "{ requestId, model{modelId,providerId}, request.body{messages[],headers{'x-session-id'}}, completedAt }",
    "gotcha": "单行可包含整轮完整对话回放；宿主内置的标题生成任务会以 {\"title\":\"...\"} 形式混入，Provider 已做剥离"
  },
  {
    "path": "~/.zcode/cli/exec/sess_<uuid>/",
    "role": "每会话执行暂存区 (bash 快照 / shell-snapshots)",
    "introspection_use": "低价值，仅辅助活跃性判断"
  },
  {
    "path": "~/.zcode/cli/memories/projects/<project-key>/memory/",
    "role": "ZCode 自带项目记忆目录 (MEMORY.md 索引制)，与 task-loop 的 docs/memory/*.md 相互独立"
  }
]
```

---

## 二、六大 SessionProvider 原语映射 (Primitive Mapping)

```json
[
  {
    "primitive": "get_current_session_id",
    "zcode_mapping": "使用宿主提供的正式会话 ID，按厂商分区核对",
    "implementation": "按宿主提供的正式 ID 核对"
  },
  {
    "primitive": "scan_project_sessions(project_root)",
    "zcode_mapping": "db.sqlite 读库优先 (Python: scripts/providers/get_zcode_project_sessions.py)；rollout JSONL 行扫描兜底 (Node.js 同名 .js, Node 18+ 零依赖兼容)",
    "output_contract": "vendor/session_id/title/project_root/is_active/created_at/last_active_at/log_path/rule_files[/recent_prompts/recent_touched_files]"
  },
  {
    "primitive": "spawn(role, prompt, workspace, model)",
    "zcode_mapping_tier1_in_process": "原生 Agent 工具（Task 别名）同步拉起子代理，返回即结果；谱系落 db.sqlite session.parent_id 与 session_task_link",
    "zcode_mapping_tier2_headless_cli": "zcode --cwd <project_dir> -p \"<prompt>\" 无头创建全新顶层会话；封装实现 scripts/providers/spawn_zcode_session.js|.py",
    "prerequisite": "CLI 无头运行需先完成认证，二选一: (a) `spawn_zcode_session login-api-key --key <API_KEY>` 将 API key 安全写入 ~/.zcode/cli/config.json（自动备份、schema 合规合并）; (b) zcode login（OAuth 写 ~/.zcode/v2/credentials.json）。桌面端密钥走进程内路由不落盘，CLI 无法直接复用桌面登录态"
  },
  {
    "primitive": "send(conversation_id, message_payload)",
    "zcode_mapping_tier1_in_process": "同进程 SendMessage(to: agent_<uuid>)；跨会话读走 ReadSessionContext(sess_id) + dispatch 状态包交接",
    "zcode_mapping_tier2_headless_cli": "zcode --resume <sess_id> -p \"<prompt>\" 续接既有会话（含无头创建的专题会话）；封装同 spawn 的 Provider 脚本"
  },
  {
    "primitive": "manage('list'|'kill'|'status')",
    "zcode_mapping": "本会话任务列表 (/tasks) 与 background 任务管理；子代理谱系可由 db.sqlite session.parent_id 与 session_task_link 表反查；CLI 会话清单可经 db.sqlite 只读内省获得",
    "difference_note": "AGY manage_subagents(kill_all) 无直接等价物；子代理随会话终止自动回收"
  },
  {
    "primitive": "await_reply()",
    "zcode_mapping": "回合制同步模型: Agent 工具调用返回即结果（无 Reactive Wakeup）；后台任务以 task-notification 完成事件回调唤醒，禁止轮询；CLI spawn/send 为阻塞式执行直至回合完成"
  }
]
```

---

## 二点五、无头 CLI 会话操作 (Headless CLI Session Operations, zcode 0.16.5 实测)

```json
[
  {
    "entry": "ELECTRON_RUN_AS_NODE=1 \"<安装根>/ZCode.exe\" \"<安装根>/resources/glm/zcode.cjs\" <args>",
    "mode_dispatch": "zcode.cjs 兼任 GUI 运行时与 CLI: argv 含 app-server/agent-server 为 electron 模式, 否则 cli 模式; CLI 不在 PATH",
    "discovery_helper": "scripts/providers/spawn_zcode_session.js|.py 的 discoverZcodeCli() (env ZCODE_CLI_BIN/ZCODE_CJS_PATH 可覆盖)"
  },
  {
    "commands": "app-server(ZCode Protocol stdio JSON-RPC) | tui | plugins list | skills list | login | logout | doctor | version",
    "session_flags": "-p/--print <text> 无头单轮(自动建新会话) | --cwd <dir> 指定工作目录 | --resume <sess_id> 续接既有会话 | --surface terminal | --mode yolo|build|edit|plan",
    "gotchas": ["--max-turns 与 --settings 在 help 中列出但被解析器拒绝(help 与实现不同步)", "-p 无头运行需先认证: login-api-key --key 或 zcode login 一次", "桌面端登录态不落盘, CLI 无法直接复用"]
  },
  {
    "provider_wrapper": {
      "script": "scripts/providers/spawn_zcode_session.js|.py",
      "check": "--check 输出 {cli, auth, spawn_send_ready, in_process_alternatives, protocol_alternative} 体检 JSON",
      "spawn": "spawn --cwd <dir> --prompt <text> [--dry-run] -> {ok, session_id?, output}",
      "send": "send --session <sess_id> --prompt <text> [--dry-run] -> {ok, output}",
      "exit_codes": "0 成功 | 1 CLI 未发现/参数非法 | 2 未登录 | 3 执行失败"
    }
  },
  {
    "known_limitation_desktop_sync": "无头 CLI 创建的会话直接落 db.sqlite 且字段与桌面端自建会话完全同级（同 project_id/task_type/未归档），但桌面端侧边栏会话列表为启动时加载的内存快照，不监听外部写入——新会话需重启 ZCode（或切换项目再切回）后才会显示。功能本身（续接/上下文/db 内省）不受影响。"
  }
]
```

---
