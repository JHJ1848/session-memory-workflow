# 方向协作、数据与安装手册

[返回首页](../README.md) · [演进记录](history.md) · [评测报告](../benchmarks/2026-12-29.md)

本手册适用于 SMW 2.0.0。可以直接找方向负责人，也可以继续使用旧项目已有的专题登记。不会因升级自动改绑会话或迁移项目记忆。各宿主提供的原生能力有所不同。以下命令默认从插件源码根目录运行。

## 按方向协作

### 每个人都了解产品，只改自己负责的部分

用户可以直接找执行人，也可以先和总监讨论。AI 依据项目的专业分工设计方向，大型项目优先考虑 4～6 个，小项目可以更少。超过六个时先检查职责是否重叠。每个方向配一名执行人和一名独立总监。40 个业务模块依然保留 40 份模块记忆，多个方向可以查阅同一个模块。

所有人接手时先看工作区的一份 [产品现状](../docs/PRODUCT.md)。用两三句话说明产品服务谁、能交付什么、还有什么限制。正文有变化再读。业务模块、历史明细和技术资料仍沿原索引按需展开。

例如开发、测试和运维都应该知道上传与预览的区别。开发改上传链路，测试负责验证旧客户端，运维知道现场是否已经部署。发现别处有风险，每个人都要指出。写入时只动任务授权和本方向范围的交集，共享文件按方向方案中的 `shared_writers` 和当前 `--revision` 核对，详见[方向登记](../skills/session-init/references/directions.md)。

> **你**　这份表能预览，上传却失败了。查一下，旧接口不能动。
>
> **开发**　我先用同一份表走两遍，找出预览和上传第一次出现分歧的地方。
>
> **你**　今天别碰现场环境。
>
> **开发**　只在本地查。我会同步给正在复核样本的测试同事。
>
> **稍后**　预览直接读列名，上传还要查登记表。样本中有一列没登记。现场没动，也还没验收。

接到请求的人对本次交付负责。简单工作直接完成。跨方向时向对应执行人求证或协作，必要时明确交接。身份按项目和宿主分别登记，任务收尾后协调职责随之结束。

### 派单前的五个问题

这是给模型的判断依据。无需逐项填表，也不用把五个问题再问一遍用户。

1. **是否需要已有专题的历史上下文？** 一行兼容判断可能值得请原专题接手。只缺一个设计理由时，问清理由即可。
2. **是否可以独立执行和验收？** 前后端能用同一份已确定的样例各自验证，就可以考虑并行。接口口径还在变，先定口径。
3. **是否存在共享代码和写入冲突？** 同一处修改只留一个写入者。其他人可以同时查证、构造反例。
4. **派遣成本是否超过直接完成的成本？** 执行者已经有足够信息改完并自验，就省掉下一次转派。
5. **是否值得隔离大量临时上下文？** 上万行日志可以交给临时代理，带回触发条件、关键行和复现入口即可。

例如，把按钮上的「上载」改成「上传」，一个人改完验证即可。把「移除」改成「删除」，先查清它只解除关联，还是会永久删掉文件。两个任务都只改一行。

### 哪一步值得复核

接单时与对应方向约定**哪一步值得停下来检查、拿什么证明、什么情况下需要叫人**。执行者到达节点时，用本步产物做判断，不必把每轮对话抄送给另一个模型。普通小任务可以只看最终结果。

沿用上面的上传问题。最初只授权排查，任务到 Y 就停。只有用户同意本地修复，才继续到 Z。

1. **X · 复现。** 用同一份样本跑预览和上传。若两边都成功，先找出环境差异，暂缓修改。
2. **Y · 找出分歧。** 上传模块核对字段登记，必要时向接口专题索取旧客户端样例。需要改公共接口时，暂停相关写入，由接单者把冲突和备选方案告知用户。
3. **Z · 验收。** 本地修复后，重跑原失败样本和旧客户端样本。只跑通预览就退回补验。两组上传都通过，才能写「本地通过，现场待验收」。

**要不要单独开一个审查代理，由 AI 在授权范围内权衡任务风险和额度。** 能用测试与差异确认的，模块自己处理。方案反复推翻、修改范围扩大时，由模块负责人先纠偏。错误代价高、操作难以撤销，或确实需要独立判断时，再请只读审查代理介入。

审查者先看用户原话、约束和验收目标，想一个能推翻方案的反例，再看实际差异和验证结果。它不接管写入，也不再向下派一层。能自行纠正的就地处理，跨方向冲突先找相关执行人。需要扩大授权、改变业务口径或决定重大取舍时由用户裁决。

耗时只是信号。构建一直有进展，就让它跑完。两分钟里反复撞上同一个错误，却没能排除一个新假设，就值得介入。

### 用原话派单，用回执续接

交接时带上与任务有关的原话、配图和资料位置，分清用户要求与接单者的判断。例子里的用户刚补了一条限制，上传模块收到第二版任务。

```text
A17 / 第 2 版 / 上传模块
原话  “旧接口不能动。”“今天别碰现场环境。”
任务  用本地样本找出预览与上传的分歧。仅排查，不写入。
回报  到 Y 时给出复现入口和第一处差异。若必须连接现场，提前停下。
```

**默认直接发消息，按需用 JSON 保存状态。** 短任务沿用宿主回执。跨会话恢复、并发协调或审计需要时，才保存任务编号、需求版本、负责人、当前节点、状态和证据位置。旧任务单继续可读。原文、图片和日志只留一份，按需引用。

- **用户改口时**，接单者只把变更发给受影响的执行者。区分已发送与已确认，重复回执只处理一次。第 1 版的结果晚到，只复用仍有效的证据，不能直接关闭第 2 版。取消后核对已产生的改动，避免自动回滚别人的工作。
- **专题重新接手时**，对照上次确认的提交、相关文件的未提交差异和新决定。只补读影响本任务的变化。缺少可靠基线就先查当前文件。
- **选择协作通道时**，优先使用 Codex 已开放的原生代理、线程和事件等待，或 AGY 的 sidebus 定向发信。需要外部数据或工具时才用已授权的 MCP。跨宿主只共享必要的项目资料，不混用会话 ID。每次派发走一个通道，回执不明先核实，避免重复执行。
- **宿主能力有限时**，在下个可用节点交接。普通 Skill 无法保证后台随时唤醒其他会话，或即时中断已开始的操作。计划不引入定时轮询、全量会话镜像或生命周期 Hook。

### 项目记忆与参考资料分开存

希望下一个会话只读主记忆和相关专题，就能说清现状、理由和待办。设计图、音乐和技术资料可以离线保存，平时只露出索引。下面是一个建议布局。

```text
docs/
  PRODUCT.md                        全员共享的产品现状，限一小段
  MEMORY.md                         关键约束、模块导航、待办
  memory/upload.md                  现行业务口径、数据流、代码入口、缺口
  change/upload/字段注册_YYYY-MM-DD_补登记.md
resources/
  README.md                         按用途查找资料
  design/封面/README.md             预览、来源、可借鉴之处
  audio/片头/README.md              试听位置、作者、许可
  tech/上传兼容/README.md           原始文档、适用版本、查阅日期
```

项目记忆优先用原生 Markdown 标题、列表和相对链接。工作区只保留一个总入口，前后端各自维护专题。先看目录，再读相关章节，最后才取明细。历史明细沿用 `docs/change/<专题>/<功能点>_YYYY-MM-DD_中文简述.md`，功能点用 2 至 5 个汉字。记录否决原因、临时处理的退出条件、替代关系和验收范围。保留旧索引标记的读取能力，新索引不再补写 HTML 注释，迁移须经确认。

例如，找一段片头音乐时，先看音频索引，选中候选再打开试听文件。保存原件前核对授权，许可不明就留来源链接。素材默认留在本地，不随记忆上传。最终选用了哪段、为什么、使用范围是什么，经确认后才写进专题，附回链即可。

### 检索质量与交付效率

在 40 个模块的[回归样例](../tests/test_project_memory_temporal.test.js)中，询问现状时首屏保留三份现行证据。追问旧版的设计原因时，原来排第五的历史依据排到第一。指定 `--as-of` 和 `--scope` 可以定位某一时点及范围。缺少历史依据、替代链断开或结论冲突时，先核对证据。

[LongMemEval 本地对照](../references/longmemeval.md)可以复核单版成绩。[多数据集评测](../benchmarks/2026-12-29.md)进一步区分排序和摘录，记录两版分别找回和丢失的依据。[第二轮复测](../benchmarks/2026-12-29-followup.md)覆盖临时处理、未解决事项与 BEAM 长对话。[最终一轮复测](../benchmarks/2026-12-29-convergence.md)加入完整的 LongMemEval-M、分地区的规则查询和目录开销。工具轨迹和真实工期仍待验证。

项目实际收益看[协作月报](../skills/session-memory-workflow/references/activity.md)。直接读取本地任务、归档和变更线索。已获授权的归档可附交付结果，无需额外开工命令。月报按业务模块、专业方向和协作方式列出交付量、失败、取消、一次通过率、交付时间中位数与 P90、用量和转手次数。只比较同模块同组任务，分开对照临时会话、单一长会话和子代理。若没有可靠对照，直接报告缺口。

```bash
node scripts/activity.js status --workspace "<项目根>"
node scripts/activity.js report --workspace "<项目根>"
node scripts/activity.js report --workspace "<项目根>" --month 2026-12 --write
```

`status` 列出来源，不需要开关。不扫历史聊天，不上传收据，不定时运行。只读任务不写记录。真实应用仍需积累足量样本。

### 后续验收

新工作流使用 Node.js 单线实现，旧队列派单与统计的 Python 入口转调同一实现。旧登记和脚本按需兼容，换机前验证实际使用的宿主能力。下一步用真实项目核对跨方向协作、节点复核、用户中途改向、权限冲突和月底对照。宿主不能可靠交接的节点保留明确的未确认状态。

## 当前用法

2.0.0 提供 8 个通用 Skill。AGY 安装包另附 `subagent`。按需调用，无生命周期 Hook、全局提示词注入或常驻服务。文件与命令权限由宿主管理，任务白名单用于约定范围和验收。

- **「这个字段上次为什么没删？」** 用 [memory-get](../skills/memory-get/SKILL.md) 读主记忆和专题。简版默认最多返回 3 份文档的局部证据。命中只表示找到相关文本，部分命中、旧框架和历史记录都要结合当前代码核实。[检索说明](../skills/memory-get/references/framework-and-retrieval.md) · [何时需要追问](../skills/memory-get/references/decision-checks.md)
- **「整理这次决定，先给我看看。」** 用 [memory-put](../skills/memory-put/SKILL.md) 整理依据、影响和待验收项。确认后再归档。新项目先用 [memory-init](../skills/memory-init/SKILL.md) 建档，已有项目先检查入口，不自动迁移。
- **「打开项目状态。」** 用 [session-memory-workflow](../skills/session-memory-workflow/SKILL.md) 查看任务排查与记忆框架。在 Codex 中按需生成本地快照 `.codex/smw/项目状态.md`，在右侧文件标签页打开。数据变化后说「刷新项目状态」。
- **「我们项目该分几个方向？」** 由 [session-init](../skills/session-init/SKILL.md) 结合真实模块和写入边界设计，先预览。用 [new-session](../skills/new-session/SKILL.md) 核对执行人和总监，[session-control](../skills/session-control/SKILL.md) 查询或复核，[rebuild-session](../skills/rebuild-session/SKILL.md) 按角色换代。普通业务模块建档不创建会话。
- **「各模块这个月交付得怎么样？」** 通过 [activity.js](../scripts/activity.js) 按验收时间出月报，附证据覆盖和对照样本量。

<details>
<summary>本地检索、数据归属与换机注意事项</summary>

以下命令从插件源码根目录运行。把 `<项目根>` 替换为实际工作区路径。前两条只读，面板命令加 `--write` 才写快照。

```bash
node skills/project-memory/scripts/project-memory.js inspect --project-root "<项目根>" --review
node skills/project-memory/scripts/project-memory.js get --project-root "<项目根>" --query "字段注册" --limit 3
node scripts/project_panel.js "<项目根>"
```

- `inspect --review` 检查受管索引中的待复核场景、日期和替代引用，最多列出 20 处。旧格式可用 `get --mode keep` 只读查阅。需要原文时用 `--target` 指定已登记的文档，或加 `--full` 展开。
- 全局短文在 `docs/PRODUCT.md`，业务知识保存在 `docs/MEMORY.md`、`docs/memory/`、`docs/change/`。迁移时连同 `AGENTS.md` 和关联项目一起带走。本仓库只对外提供产品短文，克隆插件源码不会恢复私有记忆。
- `.agents/session-memory-workflow/directions.<vendor>.json` 保存各方向和两种角色，旧 `sessions.json` 保留供原项目查证。`.agents/project-memory/` 存临时证据。换机需核对正式会话 ID 和当前项目，锁、租约和进程信息不随设备沿用。
- 用 `node scripts/state_directory.js "<项目根>"` 检查旧目录 `.agents/task-loop/`、双目录或缺失状态。确认并暂停其他写入后加 `--apply`。冲突以新目录为准，原始文件备份至 `.agents/smw-backup-*/`。见[迁移测试](../tests/test_state_directory.test.js)。
- 跨项目调用显式传 `--project-root` 或 `--workspace`，路径加引号。发布前从另一个目录测试打包产物，尤其检查中文和空格路径下的实际文件。见[导出测试](../tests/test_codex_export.test.js)。

</details>

<details>
<summary>会话协作与六项操作的宿主支持范围</summary>

方向入口见[登记说明](../skills/session-init/references/directions.md)。仅显式维护旧项目才使用旧绑定命令。独立维护业务模块文档时使用 `project-memory.js provision`。

简单任务可直接处理，也可按需复用长期专题。新协作流程无需文件队列或租约，旧项目仍可核对原有记录。文件派单路径仍区分单点、单模块和跨模块任务。只读取证用 `EXPLORE`，授权修改用 `WORK`。发信回执只代表请求已提交。见[派单契约](../references/dispatch-contract.md)与[派遣手册](../skills/session-memory-workflow/references/dispatch-runtime.md)。

下列记录列出了六类会话操作与可能的调用方式。不同宿主和版本暴露的操作各有差异，使用前核对当前可用工具。详见 [SDK 总索引](../references/sdk/README.md)、[AGY](../references/sdk/agy.md)、[Codex](../references/sdk/codex.md) 和[会话规范](../references/sdk/session.md)。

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

</details>

## 安装与更新

建议 Node.js 20+，ZCode 的本地 SQLite 核验需支持 `node:sqlite` 的版本。历史工具保留部分 Python 3.8+ 兼容入口，其中派单与统计也需要 Node.js。升级后在新会话核对已加载的 Skill。若曾手动登记旧 SMW 命令，只清理确认归属的旧项，保留其他插件配置。

### 检查与一键更新 Codex 和 AGY

Windows 双击 [SMW-Update.cmd](../scripts/SMW-Update.cmd)。它会列出两端的安装版本，发现新版时点一次“是”即可更新可用的宿主。选“否”保留当前版本。可以给源码目录中的这个文件创建快捷方式，避免宿主更新后版本目录变化。

在仓库或完整插件目录中也可以直接运行以下命令。需要 Git、Node.js 18.3+ 和对应的宿主 CLI。Python 入口 `scripts/update_plugin.py` 转调用同一 Node.js 实现。

```bash
node scripts/update_plugin.js --check
node scripts/update_plugin.js --update
node scripts/update_plugin.js --host codex --check --json
node scripts/update_plugin.js --host agy --update
```

命令行默认只检查。脚本将 GitHub 仓库的 `master` 浅克隆到临时目录，校验插件和市场清单，只升级到更高的稳定版本号。同版本提交、未推送的改动、预发布版都不会触发安装。退出时清理临时目录。

Codex 仅刷新本仓库的 Git 市场，按需重新安装。AGY 仅更新由 `install_agy_plugin.js` 管理且校验通过的副本，保留独立技能，成功后显示备份编号。需要回滚时，在完整源码中运行 `node scripts/install_agy_plugin.js --rollback <备份编号>`。未装或已禁用的插件会跳过。两端单独核验，任一端出错会返回非零退出码，已成功的一端保留更新。

更新由用户按需发起，无需定时任务。Windows 请从完整目录运行，单独下载一个 CMD 文件不能工作。只升级一端时，在命令中添加 `--host codex` 或 `--host agy`。

### Codex

从 GitHub 安装远程已推送版本。本地未发布改动需从源码单独导出验证。

```bash
codex plugin marketplace add https://github.com/JHJ1848/session-memory-workflow.git
codex plugin add session-memory-workflow@session-memory-workflow --json
```

已安装时，先刷新 Git 市场快照，再安装并核对版本和启用状态。

```bash
codex plugin marketplace upgrade session-memory-workflow --json
codex plugin add session-memory-workflow@session-memory-workflow --json
codex plugin list --marketplace session-memory-workflow --json
```

### AGY、ZCode 和 Claude Code

从源码根目录运行 `node scripts/install_agy_plugin.js` 或 `node scripts/install_zcode_plugin.js`。Claude Code 通过 GitHub 市场安装 `session-memory-workflow@session-memory-workflow`。

<details>
<summary>开发者选项 · 本地验收和公开目录候选包</summary>

在源码根目录运行。将输出路径换成仓库外、父目录已存在的新目录。

```bash
node scripts/export_codex_plugin.js --check
node scripts/export_codex_plugin.js --out ../session-memory-workflow-preview
codex plugin marketplace add ../session-memory-workflow-preview
codex plugin add session-memory-workflow@session-memory-workflow-candidate --json
codex plugin list --marketplace session-memory-workflow-candidate --json
```

`--check` 核对清单、Skill 和本地引用，检查是否残留自动执行入口，报告入口与描述的 UTF-8 字节数。记忆运行时保留原路径，未注册独立的 `project-memory` 入口。

公开目录候选 ZIP 只提供项目记忆和状态功能，与 GitHub 完整版任选其一。用 Python 3 运行 `python scripts/export_public_plugin.py ../session-memory-workflow-public.zip`，目标文件须不存在。不要将仓库快照或上述本地验收包直接提交到公开目录。按[官方发布流程](https://developers.openai.com/plugins/deploy/submission)核对开发者身份、展示名与审核结果。

</details>

## 旧版首页题记

以下保留 2026 年 12 月 22 日的原文节选。代码是当时的愿望，未提供后台监听能力。

## 写在 2026 年圣诞节前

有时，`git blame` 找到的那个人，正是三个月前的自己。

看着那行绕了个弯的判断，很想隔着时间问一句：「你当时在防什么？」

要是当时多写了一句「旧客户端会把空值传成字符串，最后一批设备升级后再删」，今天就知道该去查哪批设备了。这也是我们想让 SMW 记住的事。

这个圣诞节，送给还在等任务跑完的你一个小小的 diff。两行伪代码，写的是明年的愿望。

```diff
- setInterval(() => ask("做完了吗？"), 30_000)
+ await Promise.race([work.delivered, work.needsHelp, you.changedYourMind])
```

愿你今晚能放心合上电脑。等你回来，一句「接着上次做吧」就够了。

**圣诞快乐！**
