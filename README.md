# Session Memory Workflow · SMW

**给 AI 和几个月后的自己，留一份能接着工作的项目记忆。**

SMW 是一个面向 Codex、Antigravity（AGY）、Claude Code 和 ZCode 的项目记忆与会话协作插件。项目约定、设计取舍、排查证据和待验收事项都可以保存在本地 Markdown 里。换个会话，先看项目走到了哪一步，再沿链接追溯当时的决定。

[安装与更新](#安装与更新) · [当前用法](#当前用法) · [2026 回顾](#2026-回顾) · [2027 计划](#2027-计划) · [派单前的五个问题](#派单前的五个问题)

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

## 2026 回顾

从 [8 月 21 日的第一次提交](https://github.com/JHJ1848/session-memory-workflow/commit/bd21410f9732cdec6926250e499b7d337f6f87fa) 到 [12 月 15 日的 v1.9.0](https://github.com/JHJ1848/session-memory-workflow/commit/326444d8a1d0bdd0561fb6a979b6f34cb789200c)，主线共有 76 次提交。最初它叫 `task-loop`，想解决的是「主会话交出去的活，怎么才能跟到最后？」

- **8 月 · 先把活交对人。** 初版有任务单、租约和会话发现。随后拆成 [5 个 Skill，接入生命周期 Hook](https://github.com/JHJ1848/session-memory-workflow/commit/1d0b16a36515cc34a79d041b5edbda7b6e261e90)，又把[各宿主的会话绑定分开](https://github.com/JHJ1848/session-memory-workflow/commit/1dea7a3ba482e94b8a06c48cb3c47df618c1d7fe)。同一个项目可以共享文档，同名专题却未必是同一个会话。
- **9 月 · 我们试过看表。** [30 秒检查是否启动，120 秒复核方向](https://github.com/JHJ1848/session-memory-workflow/commit/ee774cdef8a11b38da7412e540b2a83e9219a249)。第二天又补了[一项检查](https://github.com/JHJ1848/session-memory-workflow/commit/30980ac28895cb2d56c43d866893193a2f40446a)，确认收到消息的会话真的开始了工作。一次构建可能很久都没消息，一个跑偏的任务却可以不停回话。从那以后，「刚才排除了什么」成了一个更好的问题。
- **10 月 · 学会少转述一次。** [并行派单与回执验收](https://github.com/JHJ1848/session-memory-workflow/commit/ec3451155dbfeb7cf51261ac085aebd4f4efb91d)让独立任务可以一起跑，[模型选择也逐步交还宿主](https://github.com/JHJ1848/session-memory-workflow/commit/0b2075690db9b2da7b660895ed8f8b12686a869d)。但改一行字，经过主会话、专题和临时代理，解释需求的成本就可能超过改动本身。
- **11 月 · 把原话带过去。** 开始[按任务截取用户原句、传递相关配图](https://github.com/JHJ1848/session-memory-workflow/commit/f600788f1ce90fd2f4c90dfba8a135fab13a34c4)。[v1.7.0-rc.1](https://github.com/JHJ1848/session-memory-workflow/commit/6b0a3c4c3045a284c43c1b38ce43e783f2015a6e) 把记忆建档、检索和归档带进仓库。一张圈出错误位置的截图，往往比三次转述更管用。
- **12 月 · 给插件做减法。** 增加[会话重建](https://github.com/JHJ1848/session-memory-workflow/commit/335264e3e0ba456d7f43ca04747fa09c7484d45e)，[更名为 SMW](https://github.com/JHJ1848/session-memory-workflow/commit/c654ca9646f12e4160ad419c2f2c238a1e6d4ee1)，把 [9 月做的 HTML 看板](https://github.com/JHJ1848/session-memory-workflow/commit/f819dd9edc1e93432e2a3076718b2581e23dc5fb)换成[按需打开的项目状态页](https://github.com/JHJ1848/session-memory-workflow/commit/d27439df1848d36ac8d6597aa83e72798bab1dc8)。[v1.9.0](https://github.com/JHJ1848/session-memory-workflow/commit/326444d8a1d0bdd0561fb6a979b6f34cb789200c) 移除了生命周期 Hook，检索开始区分部分命中、历史记录和证据缺失。

**「消息已送达」「代码已经改了」「用户的问题解决了」是三件事，各自都需要证据。** 这是今年最想留下的经验。

## 2027 计划

> 2026 年 12 月 22 日写下的设计草案。功能改动从 2027 年开始。下文的交互、节点和目录都是提案，当前发布版的能力见[当前用法](#当前用法)。

### 让 Main 随时接得上话

我们想从 [Live](https://openai.com/index/introducing-gpt-live-1-2/) 借来一边交谈一边处理复杂任务的能力，从 [Skydive](https://openai.com/index/meet-skydive/) 借来随时改变方向的自由。比如下面这段对话。

> **你**　这份表能预览，上传却失败了。查一下，旧接口不能动。
>
> **Main**　先用同一份表走两遍，看看预览和上传从哪一步开始不同。旧接口保持原样。
>
> **你**　等一下，今天别碰现场环境。上次那组测试文件还有吗？
>
> **Main**　找到了，里面有一份缺字段的样本。我已把范围改成只在本地验证，正在等上传模块确认收到。
>
> **稍后**　本地复现了。预览直接读列名，上传还要查字段登记表。这一列没登记。现场没动，也还没验收。

**主会话（Main）默认只读。** 能当场回答就直接回答，需要执行就说清准备验证什么。代码、文档、素材和 Git 操作由获授权的执行者落地。后台工作期间，用户仍能继续提问、改方向或取消任务。Main 负责协调依赖，按最新要求验收。

主会话只需记住全局仍然有效的决定、谁在改什么、还有什么没验证。长日志和中间试验留在执行端。优先查项目记忆，缺少背景时可以只向原专题咨询。咨询、排查、执行、复核是四种协作意图，同一个会话可以承担多种职责。

### 派单前的五个问题

这是给模型的判断依据。无需逐项填表，也不用把五个问题再问一遍用户。

1. **是否需要已有专题的历史上下文？** 一行兼容判断可能值得请原专题接手。只缺一个设计理由时，问清理由即可。
2. **是否可以独立执行和验收？** 前后端能用同一份已确定的样例各自验证，就可以考虑并行。接口口径还在变，先定口径。
3. **是否存在共享代码和写入冲突？** 同一处修改只留一个写入者。其他人可以同时查证、构造反例。
4. **派遣成本是否超过直接完成的成本？** 执行者已经有足够信息改完并自验，就省掉下一次转派。
5. **是否值得隔离大量临时上下文？** 上万行日志可以交给临时代理，带回触发条件、关键行和复现入口即可。

例如，把按钮上的「上载」改成「上传」，一个人改完验证即可。把「移除」改成「删除」，先查清它只解除关联，还是会永久删掉文件。两个任务都只改一行。

### 在任务节点上做影子监督

派单时由模块负责人和 Main 约定**哪一步值得停下来检查、拿什么证明、什么情况下需要叫人**。执行者到达节点时，用本步产物做判断，不必把每轮对话抄送给另一个模型。普通小任务可以只看最终结果。

沿用上面的上传问题。最初只授权排查，任务到 Y 就停。只有用户同意本地修复，才继续到 Z。

1. **X · 复现。** 用同一份样本跑预览和上传。若两边都成功，先找出环境差异，暂缓修改。
2. **Y · 找出分歧。** 上传模块核对字段登记，必要时向接口专题索取旧客户端样例。需要改公共接口时，暂停相关写入，把冲突和备选方案交给 Main。
3. **Z · 验收。** 本地修复后，重跑原失败样本和旧客户端样本。只跑通预览就退回补验。两组上传都通过，才能写「本地通过，现场待验收」。

**要不要单独开一个审查代理，由 AI 在授权范围内权衡任务风险和额度。** 能用测试与差异确认的，模块自己处理。方案反复推翻、修改范围扩大时，由模块负责人先纠偏。错误代价高、操作难以撤销，或确实需要独立判断时，再请只读审查代理介入。

审查者先看用户原话、约束和验收目标，想一个能推翻方案的反例，再看实际差异和验证结果。它不接管写入，也不再向下派一层。模块能自行纠正的就地处理，只把跨模块冲突、授权变化、无法解决的阻塞和最终交付交给 Main。

耗时只是信号。构建一直有进展，就让它跑完。两分钟里反复撞上同一个错误，却没能排除一个新假设，就值得介入。

### 用原话派单，用回执续接

一条能开工的消息就够了。只带与任务有关的原话、配图和资料位置，分清用户要求与 Main 的判断。例子里的用户刚补了一条限制，上传模块收到第二版任务。

```text
A17 / 第 2 版 / 上传模块
原话  “旧接口不能动。”“今天别碰现场环境。”
任务  用本地样本找出预览与上传的分歧。仅排查，不写入。
回报  到 Y 时给出复现入口和第一处差异。若必须连接现场，提前停下。
```

**默认直接发消息，按需用 JSON 保存状态。** 短任务沿用宿主回执。跨会话恢复、并发协调或审计需要时，才保存任务编号、需求版本、负责人、当前节点、状态和证据位置。旧任务单继续可读。原文、图片和日志只留一份，按需引用。

- **用户改口时**，Main 只把变更发给受影响的执行者。区分已发送与已确认，重复回执只处理一次。第 1 版的结果晚到，只复用仍有效的证据，不能直接关闭第 2 版。取消后核对已产生的改动，避免自动回滚别人的工作。
- **专题重新接手时**，对照上次确认的提交、相关文件的未提交差异和新决定。只补读影响本任务的变化。缺少可靠基线就先查当前文件。
- **选择协作通道时**，优先使用 Codex 已开放的原生代理、线程和事件等待，或 AGY 的 sidebus 定向发信。需要外部数据或工具时才用已授权的 MCP。跨宿主只共享必要的项目资料，不混用会话 ID。每次派发走一个通道，回执不明先核实，避免重复执行。
- **宿主能力有限时**，在下个可用节点交接。普通 Skill 无法保证后台随时唤醒 Main，或即时中断已开始的操作。计划不引入定时轮询、全量会话镜像或生命周期 Hook。

### 项目记忆与参考资料分开存

希望下一个会话只读主记忆和相关专题，就能说清现状、理由和待办。设计图、音乐和技术资料可以离线保存，平时只露出索引。下面是一个建议布局。

```text
docs/
  MEMORY.md                         当前状态、关键约束、导航、待办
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

### 实施顺序与验收

**第一步 · 清理旧约定。** 统一[派单脚本](scripts/new_task_loop_dispatch_packet.js)读取的 `state` 和[状态面板](scripts/project_panel.js)读取的 `status`，兼容旧值，冲突时提示核实。取消[固定最低并发数](contracts/complexity-policy.json)和复杂任务强制转派。去掉默认全目录可写、默认允许本地提交的假设。按任务风险、所需能力、延迟和可用额度选模型，尊重用户指定，不在插件里固定厂商型号。

**第二步 · 停止双线维护。** v1.9.0 的 `scripts/` 下有 30 对同名的 JavaScript 和 Python 脚本。先查调用方、平台差异和实际用途。宿主已有且可靠的能力交还宿主。保留值得复用的本地检索、目录解析、状态查询、备份迁移和验收工具。通用逻辑优先保留一份 Node.js 实现，Python 只保留有独立用途的工具。旧入口给出替代路径，验证旧项目、离线使用和跨目录安装后再退役。

**第三步 · 试跑一个模块。** 用上面的上传案例试验短消息派单、用户中途改向、节点交付和独立复核。用同一组例子分别走通 Codex、AGY 和离线文档读取。验证重开会话后能恢复最新要求，迟到的回执不会覆盖已取消的任务，再推广到多模块协作。

**第四步 · 用旧任务检验新设计。** 选取经授权、脱敏的历史样例，对照直接执行、已有专题接手和节点独立审查。记录首次有用回复和最终交付各花了多久、转手几次、是否一次验收通过、纠偏是否有效，以及可获取的实际额度消耗。没有额度数据就标未知，单独统计上下文用量。

判断是否值得推广，先看四个例子。

- 一行文案，从 Main 到执行者只交接一次。
- 用户中途说「别碰现场」，旧版任务的成功回执不能替新版交差。
- 新会话只读主记忆和一个专题，就能复述现状、当初的理由和下一步。
- 找一张封面参考图，只需打开索引和选中的候选图。

如果独立审查在同类任务里只重复了执行者的总结，就把这份额度留给更难的判断。

## 当前用法

GitHub 版 **v1.9.0** 提供 8 个通用 Skill。AGY 安装包另附 `subagent`。按需调用，无生命周期 Hook、全局提示词注入或常驻服务。文件与命令权限由宿主管理，任务白名单用于约定范围和验收。

- **「这个字段上次为什么没删？」** 用 [memory-get](skills/memory-get/SKILL.md) 读主记忆和专题。简版默认最多返回 3 份文档的局部证据。命中只表示找到相关文本，部分命中、旧框架和历史记录都要结合当前代码核实。[检索说明](skills/memory-get/references/framework-and-retrieval.md) · [何时需要追问](skills/memory-get/references/decision-checks.md)
- **「整理这次决定，先给我看看。」** 用 [memory-put](skills/memory-put/SKILL.md) 整理依据、影响和待验收项。确认后再归档。新项目先用 [memory-init](skills/memory-init/SKILL.md) 建档，已有项目先检查入口，不自动迁移。
- **「打开项目状态。」** 用 [session-memory-workflow](skills/session-memory-workflow/SKILL.md) 查看任务排查与记忆框架。在 Codex 中按需生成本地快照 `.codex/smw/项目状态.md`，在右侧文件标签页打开。数据变化后说「刷新项目状态」。
- **「接着上次的专题做。」** [session-init](skills/session-init/SKILL.md) 登记主会话并对齐专题，[new-session](skills/new-session/SKILL.md) 先查已有绑定，[rebuild-session](skills/rebuild-session/SKILL.md) 在 Codex 中重建并核实新绑定后再归档旧会话。其他操作见 [session-control](skills/session-control/SKILL.md)。

<details>
<summary>本地检索、数据归属与换机注意事项</summary>

以下命令从插件源码根目录运行。把 `<项目根>` 替换为实际工作区路径。前两条只读，面板命令加 `--write` 才写快照。

```bash
node skills/project-memory/scripts/project-memory.js inspect --project-root "<项目根>" --review
node skills/project-memory/scripts/project-memory.js get --project-root "<项目根>" --query "字段注册" --limit 3
node scripts/project_panel.js "<项目根>"
```

- `inspect --review` 检查受管索引中的待复核场景、日期和替代引用，最多列出 20 处。旧格式可用 `get --mode keep` 只读查阅。需要原文时用 `--target` 指定已登记的文档，或加 `--full` 展开。
- 知识保存在 `docs/MEMORY.md`、`docs/memory/`、`docs/change/`。迁移时连同 `AGENTS.md` 和关联项目一起带走。本仓库默认忽略这些本地文档，克隆插件源码不会恢复你的项目记忆。
- `.agents/session-memory-workflow/sessions.json` 按宿主保存主会话和专题绑定，通过 `module_key` 和相对路径 `memory_doc` 关联记忆。`.agents/project-memory/` 存放临时证据。换机时单独交接必要的未完成任务，核对账号和正式会话 ID，不沿用旧设备的锁、租约和进程。
- 用 `node scripts/state_directory.js "<项目根>"` 检查旧目录 `.agents/task-loop/`、双目录或缺失状态。确认并暂停其他写入后加 `--apply`。冲突以新目录为准，原始文件备份至 `.agents/smw-backup-*/`。见[迁移测试](tests/test_state_directory.test.js)。
- 跨项目调用显式传 `--project-root` 或 `--workspace`，路径加引号。发布前从另一个目录测试打包产物，尤其检查中文和空格路径下的实际文件。见[导出测试](tests/test_codex_export.test.js)。

</details>

<details>
<summary>会话协作与六项操作的宿主支持范围</summary>

旧 `/init` 请求归入 `session-init`。Codex 主会话命名为 `[Main] <项目显示名>`，拿到正式 `threadId` 后才登记。已接入受管框架的项目可用 `project-memory.js provision` 建立缺少的专题文档。若要预览新建会话，请使用 `new_topic_session.js` 的 `--dry-run`。

当前版支持直接处理简单任务，也可复用长期专题。默认通过宿主轻量发信，按需启用文件队列与租约。文件派单路径仍区分单点、单模块和跨模块任务。只读取证用 `EXPLORE`，授权修改用 `WORK`。发信回执只代表请求已提交。见[派单契约](references/dispatch-contract.md)与[派遣手册](skills/session-memory-workflow/references/dispatch-runtime.md)。

以下保留会话控制六大操作能力注册表。不同宿主和版本暴露的操作各有差异，使用前核对当前可用工具。详见 [SDK 总索引](references/sdk/README.md)、[AGY](references/sdk/agy.md)、[Codex](references/sdk/codex.md) 和[会话规范](references/sdk/session.md)。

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

项目记忆功能请用 Node.js 20+。当前会话工具支持 Node.js 18+，另有 Python 3.8+ 入口。升级后在新会话核对已加载的 Skill。若曾手动登记旧 SMW 命令，只清理确认归属的旧项，保留其他插件配置。

### Codex

从 GitHub 安装完整版。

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

## 许可

[MIT License](LICENSE)
