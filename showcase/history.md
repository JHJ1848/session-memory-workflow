# 从一张任务单到一条可追溯的决定

[回到 SMW 首页](../README.md) · [评测记录](../benchmarks/2026-12-29.md) · [逐项索引](#主线提交索引)

九月，插件在一个从未接入它的项目里拦住了写入。十二月，曾经用来拦截写入的整套生命周期 Hook 被移除了。中间发生了什么？

这条时间线把代码、设计约定与实测结果分开。带链接的提交可以看到当时的实现。段落中的工程判断是今天回看的总结。文中的案例来自公开测试或明确标注的示意，不能代替生产环境数据。

## 两条起跑线

假设隔了两周，搭档问起那份多出来的午饭。你想找的是两样东西。上次和谁聊到哪一步，以及当时为什么决定保留第二个判断。前一个问题靠找回会话，后一个问题靠项目笔记。

在两个仓库的早期历史里，能分别看到这两种需要。

- **项目记忆从 `jiaohuan-dev` 来。** 8 月 17 日的初版已有读写记忆的操作说明。8 月 21 日整理成跨工具使用的插件。9 月把日常约定、历史决定和暂存材料分开，补充确认、并发写入保护和分两步查资料的逻辑。用这些设计处理“刚试过一次”的结论，可以先保留过程证据，等人验过再长期归档。
- **长期会话从 `task-loop` 来。** 8 月 21 日起，它围绕任务单和旧会话工作。把经常讨论的事情登记成专题，后续可以接着原来的对话做。原会话失效时，还要有项目记录帮下一个人接手。
- **两条线在 11 月 23 日交汇。** [首个合并候选包的契约](https://github.com/JHJ1848/session-memory-workflow/blob/6b0a3c4c3045a284c43c1b38ce43e783f2015a6e/references/session-memory-workflow-migration.md)列明两个来源。会话沿用 `task-loop@ae6d498`，项目记忆和开发规范取自 `jiaohuan-dev@0914bf8`。两边用模块名和文档相对路径对上号。12 月 11 日统一使用入口，14 日更名。第一步只接入了部分能力，其余工具分别适配和验收。

文件可以随项目移交。一个工具里的会话编号，换到另一个工具就不能直接续接了。把两种能力分开维护，正好能兼顾同一位搭档的连续性，以及换人后的可读性。[看看短片里那条笔记](lunch.md)

<details>
<summary>补充索引 · 合并前的项目记忆插件，20 次提交</summary>

以下均为来源仓库 `jiaohuan-dev` 的短提交号，独立于下方 SMW 的 77 次主线提交。按改动目的合并阅读，保留各次变更的顺序。

- **8 月 17 至 21 日**　`d5429fb` 建立开发工作流与记忆读写技能。下一天，`b612c1e` 在归档前加入代码审查，`fd9e8c1` 补上会话读取和记忆回写。`2c2e7c3` 整理跨工具插件及开发规范。
- **8 月 27 日**　`067b4ef` 补 ZCode 导出，`e7f2d94` 提供一键导出脚本，`90aa39c` 把安装过程写进说明。
- **9 月 20 日**　`3f67ac0` 重整本地记忆和归档层次，`769a1fc` 恢复根目录的通用清单，`9914cc0` 清掉旧会话读取器和过时适配。`dcd55c1` 细化排查与开发工作流，`4553c06` 区分临时和长期的问题记录，`842913b` 移除重复调试入口及本机专属文件。
- **9 月 21 日**　`d070cee` 区分插件目录与目标项目，`24df5f4` 加入写锁、确认收据和两阶段检索，`9164e2a` 让工作流核对上下文与收据。`3e52c9d` 引入测试套件，`0065595` 整理市场清单与测试范围，`1e84ff6` 和 `0914bf8` 先后对齐 Claude Code、Codex 上的名称。

</details>

## 01　任务交出去之后，谁还记得它

**2026 年 8 月 21 日至 31 日**

最早的 [task-loop](https://github.com/JHJ1848/session-memory-workflow/commit/bd21410f9732cdec6926250e499b7d337f6f87fa) 已经有任务单、会话发现和租约。多个执行者共享项目时，任务交给谁、允许写哪些文件、最后由谁复核，都值得留下记录。只靠下一轮对话记住所有边界，很难检查哪里出了错。

四天后，[v1.2.0](https://github.com/JHJ1848/session-memory-workflow/commit/1d0b16a36515cc34a79d041b5edbda7b6e261e90) 把一个入口拆成五个 Skill。调用前的 Hook 补入当前会话的身份和约定，写入前的 Hook 检查允许修改的路径。这使得某些规则有了实际执行点，也让插件开始影响每一次工具调用。

接着出现了另一个选择。已有项目往往有文档，也有许多名字相近的旧对话。[按记忆文档对齐专题](https://github.com/JHJ1848/session-memory-workflow/commit/3a571f7dda6802f5a2ca5fc8fab389367005a4d9)、[单独提供新建入口](https://github.com/JHJ1848/session-memory-workflow/commit/fecbc943fe570cd2d257b7228a5484b7013b4d92)，再到 [初始化先预览再确认](https://github.com/JHJ1848/session-memory-workflow/commit/01aa836fd96bcabd21ab2aa36463bf3c93d2988e)，逐渐划开了“看起来相关”和“以后就用它”之间的界线。

## 02　共享知识时，别把会话身份也共享出去

**8 月 31 日至 9 月 1 日**

多宿主最早还得同步各自的代码。[回到单主干](https://github.com/JHJ1848/session-memory-workflow/commit/1dea7a3ba482e94b8a06c48cb3c47df618c1d7fe)后，[宿主适配器](https://github.com/JHJ1848/session-memory-workflow/commit/4d215f5f1893b78a66fc854b1f423b152714a602)随同一份源码维护，[状态按宿主分区](https://github.com/JHJ1848/session-memory-workflow/commit/c0899e6c892d3dca4fb0807f29157b354bb17fa8)。同一个上传模块可以共用项目文档，续接会话时则要回到本宿主的登记。

一次重新初始化暴露了两个具体问题。环境信息不足时，默认值把当前宿主判错了。重新扫描又可能用一条只能阅读的旧对话，替换原来可以继续工作的绑定。[修复](https://github.com/JHJ1848/session-memory-workflow/commit/7f35edded24bf2289b0b89cdc53f6354c2619198)补充了身份识别依据，并优先保留有效绑定。代价是需要明确处理确实要换代的情况。

**留下的原则**　检索可以宽，写入和续接要窄。能查到某段历史，只说明它值得一读。

## 03　消息发出去了，任务动了吗

**9 月 2 日至 18 日**

[第一版监督规则](https://github.com/JHJ1848/session-memory-workflow/commit/ee774cdef8a11b38da7412e540b2a83e9219a249)设了两个时间点。三十秒看有没有启动，一百二十秒再检查方向。若会话在休眠，继续等第二个时间点只会浪费时间。[主动探测](https://github.com/JHJ1848/session-memory-workflow/commit/30980ac28895cb2d56c43d866893193a2f40446a)和[后续修正](https://github.com/JHJ1848/session-memory-workflow/commit/460dbab9cec2658163d5e9705bf760be90edfa57)把“确实开始工作”设为进入下一步检查的条件。十一月又试过[自动唤醒与复查](https://github.com/JHJ1848/session-memory-workflow/commit/d1ca1c86054bb1d892795ba94bc7afa80dce7679)。

同一时期，[Codex 会话适配](https://github.com/JHJ1848/session-memory-workflow/commit/df241f0c6f0d475d1dcabc5cb744ca1b38012682)开始单独处理发送和续接。[提交请求](https://github.com/JHJ1848/session-memory-workflow/commit/8960314a5cfb753de2dd7b0ee60508f84f57064e)与[恢复会话](https://github.com/JHJ1848/session-memory-workflow/commit/b1cae00d5bb1495d6d40f382e9d7449fb6bf3c50)分别检查结果。即使发送返回成功，也只能证明发出了请求。

今天更值得检查的是可观察的进展。构建期间很安静，可能一切正常。反复回话却没排除任何假设，才值得停下来核对。2.0.0 把复核放到可重现故障、准备写入、验证结果等任务节点上。普通 Skill 并不能保证后台唤醒或实时打断。

## 04　一次误拦截，暴露了插件的边界

**9 月 21 日至 29 日**

[v1.6.0](https://github.com/JHJ1848/session-memory-workflow/commit/e404d7026a63ab0dbaad40be79c030467e544fbf) 给共享状态增加修订号检查、原子写入和独立租约，并用两套运行时的测试检查约定是否一致。这些机制能发现写入竞争。它们回答不了一个更早的问题——这次写入归插件管吗？

[Claude Code 误拦截的修复记录](https://github.com/JHJ1848/session-memory-workflow/commit/55fcf71630c67da8e92bdfc56f43a452b3828fd3)写得很具体。早期门禁把未登记的会话一律视为不可写。加载插件之后，连没有接入的项目和宿主自己的记忆写入都可能受到影响。修复先检查工作区是否接入，或任务是否明确给出了路径范围，再判断门禁是否适用。回归用例覆盖了两类项目和宿主自己的文件。

九月[撤掉的是对外展示的 Hook 技能](https://github.com/JHJ1848/session-memory-workflow/commit/655e21122506f008a5d67801421c3d9b094dc552)，底层机制仍在。十二月[移除的是生命周期 Hook 本身](https://github.com/JHJ1848/session-memory-workflow/commit/326444d8a1d0bdd0561fb6a979b6f34cb789200c)。这是两次不同的调整。v1.9.0 由宿主管理文件与命令权限，插件记录约定并帮助复核差异。使用者也要知道，任务中写明的路径范围不提供操作系统级的隔离。

## 05　下一位执行者，到底缺什么

**10 月至 11 月**

[模型策略](https://github.com/JHJ1848/session-memory-workflow/commit/0b2075690db9b2da7b660895ed8f8b12686a869d)逐步摆脱固定型号。[派单契约](https://github.com/JHJ1848/session-memory-workflow/commit/ae503f9cac49b7857ee083d9d2c85130ae2916c2)补齐背景和约束，[并行派单](https://github.com/JHJ1848/session-memory-workflow/commit/ec3451155dbfeb7cf51261ac085aebd4f4efb91d)规定独立任务如何分别回报。多一层分工有时能隔离大段调试信息，也可能把“旧接口不能动”这句话在转述中丢掉。

[十一月的一次修改](https://github.com/JHJ1848/session-memory-workflow/commit/f600788f1ce90fd2f4c90dfba8a135fab13a34c4)明确要求只摘取与当次任务有关的原话，把相关配图一同带过去，并标出前一个任务在哪里结束。这是交接规范，并不保证所有宿主都能自动传递附件。

[v1.7.0-rc.1](https://github.com/JHJ1848/session-memory-workflow/commit/6b0a3c4c3045a284c43c1b38ce43e783f2015a6e) 引入项目记忆的建档、读取和归档。一次交接开始有两种时间尺度。任务单要让今天的执行者开工。项目记忆要让几个月后的人看懂，为什么保留一行兼容逻辑，以及何时可以重新判断。

## 06　少做一次自动干预，多留一条依据

**12 月 7 日至 22 日**

长会话的上下文总有边界。[会话重建](https://github.com/JHJ1848/session-memory-workflow/commit/335264e3e0ba456d7f43ca04747fa09c7484d45e)提供换代入口。[统一入口与早期评测框架](https://github.com/JHJ1848/session-memory-workflow/commit/9633dec14bdc9ac7c967cf836ff7398004abfaeb)开始关注过程、检查点和用量等指标。它与后来的公开文本检索对照测的是不同问题。

[更名为 Session Memory Workflow](https://github.com/JHJ1848/session-memory-workflow/commit/c654ca9646f12e4160ad419c2f2c238a1e6d4ee1) 后，[状态目录迁移](https://github.com/JHJ1848/session-memory-workflow/commit/f0fa6132f32d8faa631007632fda2440b12e70fa)区分只读检查和实际写入。原来的[网页看板](https://github.com/JHJ1848/session-memory-workflow/commit/f819dd9edc1e93432e2a3076718b2581e23dc5fb)被[按需生成的项目快照](https://github.com/JHJ1848/session-memory-workflow/commit/d27439df1848d36ac8d6597aa83e72798bab1dc8)取代。[按场景查决定](https://github.com/JHJ1848/session-memory-workflow/commit/bc699e5b9eb628e6aab22dab502690ac58ce55ec)补入历史替代关系和复核信息。最终，[v1.9.0](https://github.com/JHJ1848/session-memory-workflow/commit/326444d8a1d0bdd0561fb6a979b6f34cb789200c) 保留八个通用入口，移除生命周期 Hook，区分命中、部分命中、仅有历史依据等结果。归档依赖用户确认。

技术上的取舍很具体。少了自动干预，就更依赖使用者主动调取记忆、核对原文和确认写入。[十二月的项目回顾](https://github.com/JHJ1848/session-memory-workflow/commit/cd528b63781d8ab81e7fbddf6f1acecddbd3d5c5)把这条经验写给了下一位接手的人。

## 07　找到正确会话之后，还差哪一句

**2026 年 12 月 29 日的源码快照，未发布**

新方案把“谁负责交付”和“知识属于哪个业务模块”分开。用户可以直接找对应方向的执行人或独立复核者。多个方向可查阅同一份模块记录，写入仍受任务授权和方向范围限制。登记请求并不保证接收方已经接手。详见[方向协作说明](guide.md)和[方向测试](../tests/test_directions.test.js)。

2.0.0 的[查询分析](../skills/project-memory/scripts/runtime/retrieval-query.js)会识别历史、现状、原因和时间范围。在[四十模块回归样例](../tests/test_project_memory_temporal.test.js)中，“字段注册现状”把一条旧依据排在第五。换成“旧版字段注册为什么这样设计”，同一条依据排到了第一。这个对照改变的是问题，两个查询都使用开发版。

相同问题跨版本对照得到另一组结果。对 LongMemEval-S 中有答案的 470 题，前五条找全证据的题数从 345 到 368。逐题看有 30 题新找全，也有 7 题退步。只换查询分析、沿用旧评分器，就能在这份数据上得到相同的总体召回率。不能把提升笼统归给整个协作架构。

[第一轮](../benchmarks/2026-12-29.md)里，LoCoMo 的 1,527 道计分题中，前五找全的题数净增 81。按“问题与证据会话”计，短摘录命中关键发言的次数却从 846 降到 827。一个指标看找对了哪份材料，另一个看打开材料后读到了什么。

[中文工程样例](../benchmarks/project.js)给出了一个会影响下一步行动的反例。查询“上传重试”，首轮摘录给出“临时禁用自动重试”。打开同一份原文，还有一句“根因仍未查明”。接手的人如果只读第一句，很容易把调查任务划掉。

## 08　修完以后，把同一个问题再问一遍

**同日第二轮，仍为未发布源码**

[场景摘要](../skills/project-memory/scripts/runtime/retrieval.js)开始把处理动作、未解决事项和验收限制放在一起。遇到长句，围绕限制词截取一段。用同一批 40 个模拟模块复测，十项检查从九项通过变为十项通过。“上传重试”的两句话都保留下来，工具仍提示只找到了部分依据。[回归测试](../tests/test_project_memory_temporal.test.js)还把另一件已经解决的事放进同一个文件，检查两者有没有被混在一起。[对照两次实际输出](replay.json)

长对话暴露了另一种浪费。一段话明明排在前面，三个摘录位置却可能被同一位说话人的重复标题占掉。[评分器](../skills/project-memory/scripts/runtime/retrieval-query.js)保留一处重复标题，优先选匹配的正文。排序保持不变，LoCoMo 的命中次数从 **827 增至 957**。代价也得算清楚。按每题原始摘录的 UTF-16 代码单元数，平均长度从约 1,626 增至 2,555，增加约 57%。另一次只取两条正文的实验把长度压到 1,847，命中也降至 820 次。本轮保留了三行上限。

新接入的 BEAM 又提出一个问题。352 道计分题里，37 道事件排序题和 36 道总结题都没有在前五条里找全依据。一串分散在不同时间的决定，很难用五个位置交代清楚。下一步可以在同样的总字数内比较单次排序与按时间分段查找。[第二轮数据、复现命令与限制](../benchmarks/2026-12-29-followup.md)

**回到开头**　记忆能解释为什么当时保留了那行代码。决定今天能不能删，还要查在用的设备、覆盖旧格式的测试和本次验收范围。AI 可以帮忙寻找判断依据，工程师仍要说明，哪一项新证据足以改变结论。两轮测试衡量检索和摘录，尚未测量最终回答正确率或真实项目的工时变化。

## 09　简版有没有留下下一步该做什么

**12 月 29 日，2.0.0 发布前的定向检查**

我们另做了一次[订饭复现](lunch.md)。相同的问题、相同的记录，两轮都能找到原文。早先只读简版，看得到旧设备把空格填成文字，却看不到“等最后一台老机器换完，再考虑删掉第二个判断”。这句本来写在备注里。

随后用[十二条短记录](../benchmarks/handoff.js)检查类似的问题，每条都带一项需要保留的条件，并放入邻近的无关记录。改动前后，目标文件都进了前三。保留决定和指定条件且没有混进相邻内容的，从 4 条变成 12 条。改动后的简版为短记录留出整段有效正文，长记录则在省略时标明需要展开。平均每条多用 9 个 UTF-16 代码单元。[片中结果与订饭对照](lunch.json)

这十二条是专门挑的边界例子，和前一节的十项检查口径不同。订饭例子另测，不计入十二条。日后换一批记录仍须重新检查。

[后续实验记录](../benchmarks/2026-12-29-convergence.md)还比较了两种排序方法怎样配合。有一组设置在 BEAM 长对话里表现更好，在另外两套题里却更差。选择参数时看了这些题，因此需要另外留一批没参与选择的题，才能检验它会不会只擅长做过的题。

## 主线提交索引

从最早提交到 `cd528b6` 共 77 个主线提交，其中 76 个截至 v1.9.0。按本地可见引用遍历共 86 个提交对象。主线之外四个对象的补丁与主线重复，另五个属于已冻结的历史分支。下面只链接主线，不把分支同步与相同补丁重复算成新功能。开发版单独列在上节。

<details>
<summary>展开按时间排列的 77 次变更，含提交链接、涉及文件数和文本增删行数</summary>

数据来自 `git rev-list --reverse --topo-order HEAD` 与按父提交计算的 diff。二进制资源不计文本行数。增删规模包含测试、文档与移动产生的差异，不能衡量贡献或质量。

- 08-21 [`bd21410`](https://github.com/JHJ1848/session-memory-workflow/commit/bd21410f9732cdec6926250e499b7d337f6f87fa)　任务单、租约与会话发现　`43 files · +2968 −0`
- 08-25 [`1d0b16a`](https://github.com/JHJ1848/session-memory-workflow/commit/1d0b16a36515cc34a79d041b5edbda7b6e261e90)　五个 Skill 和生命周期 Hook　`78 files · +9590 −366`
- 08-26 [`3a571f7`](https://github.com/JHJ1848/session-memory-workflow/commit/3a571f7dda6802f5a2ca5fc8fab389367005a4d9)　按专题文档对齐会话　`11 files · +841 −249`
- 08-27 [`fecbc94`](https://github.com/JHJ1848/session-memory-workflow/commit/fecbc943fe570cd2d257b7228a5484b7013b4d92)　新增独立建会话入口　`13 files · +1261 −7`
- 08-31 [`5002dc4`](https://github.com/JHJ1848/session-memory-workflow/commit/5002dc4ce387ec15ab18ba5dbb8e37fc2bac2954)　精简入口，兼容旧用法　`5 files · +72 −418`
- 08-31 [`01aa836`](https://github.com/JHJ1848/session-memory-workflow/commit/01aa836fd96bcabd21ab2aa36463bf3c93d2988e)　初始化审批和模块归属　`4 files · +763 −76`
- 08-31 [`1dea7a3`](https://github.com/JHJ1848/session-memory-workflow/commit/1dea7a3ba482e94b8a06c48cb3c47df618c1d7fe)　统一主干，分开维护宿主状态　`36 files · +3852 −513`
- 08-31 [`9c6086c`](https://github.com/JHJ1848/session-memory-workflow/commit/9c6086ca1e30d60e08abc48a00a54662f7feaaeb)　明确专题路由术语　`12 files · +42 −41`
- 09-01 [`4d215f5`](https://github.com/JHJ1848/session-memory-workflow/commit/4d215f5f1893b78a66fc854b1f423b152714a602)　合入 ZCode 适配和会话工具　`19 files · +1956 −248`
- 09-01 [`10ab33e`](https://github.com/JHJ1848/session-memory-workflow/commit/10ab33e41fefe85ce81d560b420ef781a30d12b0)　集中维护 ZCode 使用说明　`2 files · +103 −19`
- 09-01 [`1b74485`](https://github.com/JHJ1848/session-memory-workflow/commit/1b744855b6febc1638102b29e84a8c96b80c8521)　清理合并时重复的映射函数　`1 file · +0 −5`
- 09-01 [`c0899e6`](https://github.com/JHJ1848/session-memory-workflow/commit/c0899e6c892d3dca4fb0807f29157b354bb17fa8)　状态 v4 分区与按键查询　`21 files · +1287 −141`
- 09-01 [`7f35edd`](https://github.com/JHJ1848/session-memory-workflow/commit/7f35edded24bf2289b0b89cdc53f6354c2619198)　修复宿主误判与绑定被覆盖　`2 files · +40 −11`
- 09-01 [`2bc031e`](https://github.com/JHJ1848/session-memory-workflow/commit/2bc031ec8220a00714eecbd9ea9808f531b3124b)　区分两种交互模式与长期会话　`13 files · +412 −97`
- 09-01 [`2bd236e`](https://github.com/JHJ1848/session-memory-workflow/commit/2bd236ef5640022bbeadc1a65bc9e8e1d8686e48)　检查 AGY 会话与唤醒路径　`5 files · +908 −2`
- 09-01 [`811633c`](https://github.com/JHJ1848/session-memory-workflow/commit/811633c9f787d0abf0a4bd9806b343ec48324347)　修复跨宿主匹配和并发去重　`6 files · +228 −95`
- 09-02 [`1c20585`](https://github.com/JHJ1848/session-memory-workflow/commit/1c20585ddf33387afbbe87bb0327c33c002a38b7)　明确扩围、回报与冲突处理　`9 files · +263 −17`
- 09-02 [`2da6ea3`](https://github.com/JHJ1848/session-memory-workflow/commit/2da6ea3b70983bbe736233d2bc4c8c2a3871773b)　防止主会话向自己发消息　`4 files · +17 −8`
- 09-02 [`517e908`](https://github.com/JHJ1848/session-memory-workflow/commit/517e908d3c6eb130215969a0ebbb74ab66068223)　要求复核关键结果　`5 files · +69 −6`
- 09-02 [`c950fb8`](https://github.com/JHJ1848/session-memory-workflow/commit/c950fb85100f41cfe0998fbc98d9804e49d10905)　更新跨宿主架构图　`1 file · +0 −0`
- 09-03 [`ee774cd`](https://github.com/JHJ1848/session-memory-workflow/commit/ee774cdef8a11b38da7412e540b2a83e9219a249)　试行两阶段监督　`5 files · +58 −5`
- 09-04 [`045cb07`](https://github.com/JHJ1848/session-memory-workflow/commit/045cb074ca22433d53e159989e670b038cf8cbb1)　修正 Windows 探测和绑定等问题　`14 files · +248 −54`
- 09-04 [`30980ac`](https://github.com/JHJ1848/session-memory-workflow/commit/30980ac28895cb2d56c43d866893193a2f40446a)　改为主动探测是否开工　`13 files · +405 −37`
- 09-07 [`357f6e7`](https://github.com/JHJ1848/session-memory-workflow/commit/357f6e7cb54e0985d19e059157e2d01023c43b01)　接入契约指纹与一致性测试　`20 files · +983 −103`
- 09-07 [`fa311ed`](https://github.com/JHJ1848/session-memory-workflow/commit/fa311ed6e20506c457b0fc38b47e7cc234b4893b)　隔离测试锁和统一编码　`5 files · +249 −12`
- 09-07 [`460dbab`](https://github.com/JHJ1848/session-memory-workflow/commit/460dbab9cec2658163d5e9705bf760be90edfa57)　复查前先检查工作状态　`11 files · +240 −45`
- 09-09 [`df241f0`](https://github.com/JHJ1848/session-memory-workflow/commit/df241f0c6f0d475d1dcabc5cb744ca1b38012682)　独立的 Codex 会话适配　`31 files · +1258 −414`
- 09-09 [`8960314`](https://github.com/JHJ1848/session-memory-workflow/commit/8960314a5cfb753de2dd7b0ee60508f84f57064e)　发送边界补充失败判断　`11 files · +79 −14`
- 09-09 [`b1cae00`](https://github.com/JHJ1848/session-memory-workflow/commit/b1cae00d5bb1495d6d40f382e9d7449fb6bf3c50)　收紧续接和传输回退条件　`10 files · +85 −34`
- 09-14 [`f819dd9`](https://github.com/JHJ1848/session-memory-workflow/commit/f819dd9edc1e93432e2a3076718b2581e23dc5fb)　引入交互式网页看板　`1 file · +2898 −0`
- 09-14 [`6d6c19a`](https://github.com/JHJ1848/session-memory-workflow/commit/6d6c19aac70f3d9d886cd748d82946bd6a841472)　Codex 模型策略与 v1.5　`20 files · +597 −27`
- 09-14 [`d22f21d`](https://github.com/JHJ1848/session-memory-workflow/commit/d22f21d9fc18f7d022d4700296366f4b9810ca54)　拆分看板资源与数据树　`6 files · +3403 −2608`
- 09-14 [`2456e5e`](https://github.com/JHJ1848/session-memory-workflow/commit/2456e5e87dc1df88f56c9227455d9f598ae1f9d1)　对齐各宿主版本号　`2 files · +2 −2`
- 09-15 [`304cc85`](https://github.com/JHJ1848/session-memory-workflow/commit/304cc859e4f965650cb6c0e8c555f0480c681004)　整理原生问答与并发约定　`10 files · +990 −110`
- 09-17 [`8f1721d`](https://github.com/JHJ1848/session-memory-workflow/commit/8f1721d88a1bb907f5da00d0b5adbbc22bad2543)　准备 v1.5.1　`4 files · +18 −3`
- 09-17 [`fb797be`](https://github.com/JHJ1848/session-memory-workflow/commit/fb797be8ebb57445433dfb30244ac60ba0d83400)　完善 Codex 生命周期与初始化　`21 files · +2121 −527`
- 09-17 [`2d3e027`](https://github.com/JHJ1848/session-memory-workflow/commit/2d3e027be593d5cc5ef36f45ae2dccddf76f27a4)　收紧身份及路径范围检查　`4 files · +210 −100`
- 09-17 [`feb108e`](https://github.com/JHJ1848/session-memory-workflow/commit/feb108e2a8dcfc853b2a9f86be3502b86ab27b41)　隔离 ZCode 兼容别名识别　`3 files · +7 −3`
- 09-18 [`6156cb8`](https://github.com/JHJ1848/session-memory-workflow/commit/6156cb8b75b273ffaac6c41a4df3673a537e4de8)　核对正式专题绑定　`2 files · +19 −1`
- 09-18 [`1271944`](https://github.com/JHJ1848/session-memory-workflow/commit/12719442e87274417731c05b5a4378059e722f58)　修正递归拉起和参数截断　`17 files · +242 −29`
- 09-21 [`e404d70`](https://github.com/JHJ1848/session-memory-workflow/commit/e404d7026a63ab0dbaad40be79c030467e544fbf)　状态 v5、修订号与独立租约　`40 files · +4328 −414`
- 09-21 [`ee11949`](https://github.com/JHJ1848/session-memory-workflow/commit/ee11949167d4a24cd94f56d66f2bcdfa5e1fa92e)　隔离会话优先级测试　`5 files · +159 −44`
- 09-21 [`08e92bd`](https://github.com/JHJ1848/session-memory-workflow/commit/08e92bdc21d5be217390ef10adcef0aa9d97bd1f)　补齐跨平台路径用例　`13 files · +147 −41`
- 09-21 [`4a40ac6`](https://github.com/JHJ1848/session-memory-workflow/commit/4a40ac688a992789e47ee2949fba3ec40487f116)　调整市场目录并精简仓库　`85 files · +51 −9425`
- 09-21 [`1ba67a2`](https://github.com/JHJ1848/session-memory-workflow/commit/1ba67a24f323a97f1603e630007b8002708b886a)　修正 Claude 插件清单路径　`1 file · +1 −2`
- 09-21 [`d18fc7c`](https://github.com/JHJ1848/session-memory-workflow/commit/d18fc7cfa4b37578be4100a1577f258111de3347)　由适配层判定 Claude 身份　`10 files · +173 −35`
- 09-21 [`cd6feb2`](https://github.com/JHJ1848/session-memory-workflow/commit/cd6feb2b2ee36daf68d83da315f17ea3c6e2ce32)　恢复误删的测试套件　`62 files · +8066 −1`
- 09-21 [`55fcf71`](https://github.com/JHJ1848/session-memory-workflow/commit/55fcf71630c67da8e92bdfc56f43a452b3828fd3)　修复未接入项目的误拦截　`4 files · +264 −26`
- 09-21 [`7f866cd`](https://github.com/JHJ1848/session-memory-workflow/commit/7f866cddceca25a16a568cd01eb7779655bd7478)　加入 AGY 安装器　`3 files · +782 −22`
- 09-23 [`8324ac0`](https://github.com/JHJ1848/session-memory-workflow/commit/8324ac0c533ac93f588564e5fba7584e67e18519)　区分执行者自检和交付复核　`15 files · +1429 −551`
- 09-29 [`655e211`](https://github.com/JHJ1848/session-memory-workflow/commit/655e21122506f008a5d67801421c3d9b094dc552)　撤下单独展示的 Hook 技能　`11 files · +24 −234`
- 10-09 [`0b20756`](https://github.com/JHJ1848/session-memory-workflow/commit/0b2075690db9b2da7b660895ed8f8b12686a869d)　模型策略与固定型号解耦　`12 files · +280 −93`
- 10-09 [`ae503f9`](https://github.com/JHJ1848/session-memory-workflow/commit/ae503f9cac49b7857ee083d9d2c85130ae2916c2)　派单保留完整背景与限制　`6 files · +152 −16`
- 10-09 [`ec34511`](https://github.com/JHJ1848/session-memory-workflow/commit/ec3451155dbfeb7cf51261ac085aebd4f4efb91d)　独立任务并行与回报验收　`7 files · +399 −4`
- 10-09 [`b0cb75e`](https://github.com/JHJ1848/session-memory-workflow/commit/b0cb75e4d72318411bbc31c6bc4ffaa9ee3d0b6b)　对齐 v1.6.1 版本号　`6 files · +6 −6`
- 10-10 [`a879e9b`](https://github.com/JHJ1848/session-memory-workflow/commit/a879e9ba1da84f5e63010df5d4a528c944fa3fe3)　修正新会话标题优先级　`4 files · +625 −4`
- 10-10 [`eae7ca7`](https://github.com/JHJ1848/session-memory-workflow/commit/eae7ca7ff855b851e64694617003086d516e3b30)　长会话状态检查与轮换提示　`4 files · +150 −4`
- 10-29 [`82b8c4a`](https://github.com/JHJ1848/session-memory-workflow/commit/82b8c4a89468c6ce5b07f76545044492da3aefd9)　主会话维护文档和讨论入口　`27 files · +3115 −134`
- 11-04 [`d1ca1c8`](https://github.com/JHJ1848/session-memory-workflow/commit/d1ca1c86054bb1d892795ba94bc7afa80dce7679)　加入自动唤醒探测　`12 files · +600 −43`
- 11-09 [`f600788`](https://github.com/JHJ1848/session-memory-workflow/commit/f600788f1ce90fd2f4c90dfba8a135fab13a34c4)　明确任务边界，传递原话与配图　`7 files · +57 −11`
- 11-16 [`ae6d498`](https://github.com/JHJ1848/session-memory-workflow/commit/ae6d498a3d617837cc61024e9ef0cbaf77fb2d67)　Codex 接单提示　`5 files · +235 −0`
- 11-23 [`6b0a3c4`](https://github.com/JHJ1848/session-memory-workflow/commit/6b0a3c4c3045a284c43c1b38ce43e783f2015a6e)　记忆建档、检索与归档　`102 files · +8018 −2088`
- 12-04 [`827c169`](https://github.com/JHJ1848/session-memory-workflow/commit/827c1699090539ec4c73c21fd2aa37a2de69b209)　统一历史记录命名　`3 files · +9 −5`
- 12-07 [`335264e`](https://github.com/JHJ1848/session-memory-workflow/commit/335264e3e0ba456d7f43ca04747fa09c7484d45e)　重建 Codex 会话，适配 AGY 2　`35 files · +2256 −350`
- 12-11 [`9633dec`](https://github.com/JHJ1848/session-memory-workflow/commit/9633dec14bdc9ac7c967cf836ff7398004abfaeb)　统一工作流与过程评测　`72 files · +11186 −1837`
- 12-14 [`c654ca9`](https://github.com/JHJ1848/session-memory-workflow/commit/c654ca9646f12e4160ad419c2f2c238a1e6d4ee1)　改名并调整默认状态目录　`74 files · +445 −277`
- 12-14 [`92355aa`](https://github.com/JHJ1848/session-memory-workflow/commit/92355aa329da646e856a466c7bdae1915191112b)　修复安装器的名称检查　`2 files · +11 −11`
- 12-15 [`9654ca4`](https://github.com/JHJ1848/session-memory-workflow/commit/9654ca447900a87ab54c86170b997e7668b2d16a)　精简提示与升级保护　`63 files · +1308 −1815`
- 12-15 [`bc699e5`](https://github.com/JHJ1848/session-memory-workflow/commit/bc699e5b9eb628e6aab22dab502690ac58ce55ec)　按场景检索依据和替代关系　`8 files · +219 −35`
- 12-15 [`ee756ed`](https://github.com/JHJ1848/session-memory-workflow/commit/ee756ede5ef4e8ac95ba33ab305a40a5d0e9756a)　补充有证据的追问示例　`9 files · +38 −3`
- 12-15 [`0efd8bd`](https://github.com/JHJ1848/session-memory-workflow/commit/0efd8bd1781a4b7fd3b00d2f1dad1a564106c1c3)　对齐 rc.3 清单　`10 files · +10 −10`
- 12-15 [`f0fa613`](https://github.com/JHJ1848/session-memory-workflow/commit/f0fa6132f32d8faa631007632fda2440b12e70fa)　状态目录只读识别与冲突备份　`27 files · +374 −39`
- 12-15 [`d27439d`](https://github.com/JHJ1848/session-memory-workflow/commit/d27439df1848d36ac8d6597aa83e72798bab1dc8)　改为按需生成状态快照　`14 files · +242 −3710`
- 12-15 [`e4b91f8`](https://github.com/JHJ1848/session-memory-workflow/commit/e4b91f8095f815359cd13172b5745c265cf4b187)　对齐 rc.4 清单　`10 files · +10 −10`
- 12-15 [`da470bf`](https://github.com/JHJ1848/session-memory-workflow/commit/da470bf84b1ca470ff122b92b5e1fae8999286f2)　对齐 v1.8.0 清单　`10 files · +10 −10`
- 12-15 [`326444d`](https://github.com/JHJ1848/session-memory-workflow/commit/326444d8a1d0bdd0561fb6a979b6f34cb789200c)　移除生命周期 Hook，改进检索　`100 files · +1450 −13084`
- 12-22 [`cd528b6`](https://github.com/JHJ1848/session-memory-workflow/commit/cd528b63781d8ab81e7fbddf6f1acecddbd3d5c5)　圣诞回顾与下一阶段计划　`1 file · +181 −63`

</details>
