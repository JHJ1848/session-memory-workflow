# Session Memory Workflow · SMW

**让 AI 接着上次的话题干活，也能说清当初为什么这么做。**

SMW 是一款 AI 会话管理与项目记忆插件，适用于 Codex、Antigravity、Claude Code 和 ZCode。原来的会话还能用，就回到上次停下的地方。换了搭档，也能从项目里的 Markdown 找到决定、理由和还没验收的部分。

[下载 2.0.0](https://github.com/JHJ1848/session-memory-workflow/releases/tag/v2.0.0) · [安装与更新](#安装与更新) · [第一次交接](#第一次交接) · [工程演进](showcase/history.md) · [评测记录](#用同一批问题复测) · [完整手册](showcase/guide.md)

[![SMW · AI 会话管理插件。上次聊到哪，今天接着做。](showcase/cover.png)](https://github.com/JHJ1848/session-memory-workflow/releases/download/v2.0.0/smw.mp4)

**[看 1 分 36 秒短片](https://github.com/JHJ1848/session-memory-workflow/releases/download/v2.0.0/smw.mp4)**　周一打开电脑，十几个对话窗口还挂着。我只想接着测上周那张旧表。我用一个插件找回进度，用另一个查到这张表为什么要多检查一次。后来，我把它们合成了 SMW。

[8 秒动图](showcase/session.gif) · [分章逐字稿](showcase/transcript.md) · [中文字幕](showcase/smw.zh-CN.srt) · [2.0.0 样例实测](showcase/session-demo.json) · [制作与素材](showcase/credits.md)

## 2.0.0 有哪些变化

- **按专业方向协作。** 用户直接找执行人或总监。业务模块继续各自保存知识，不用给每个模块开一个会话，也无需统一的主会话转发。
- **只读需要的片段。** 先看目录，按标题、地区和日期找依据。查询旧决定时保留历史，查现状时可以沿明确的替代关系追到新记录。
- **月底直接看交付。** 归档、队列完成、验收通过分别统计。无须预先开启，不访问宿主聊天或账单。
- **按需更新。** 一次检查已安装的 Codex 和 AGY 插件。保留 8 个通用 Skill，没有生命周期 Hook、定时轮询或后台服务。

## 快速开始

### 安装与更新

**已经安装**　Windows 在完整仓库或桌面插件目录双击 [SMW-Update.cmd](scripts/SMW-Update.cmd)，确认后更新已启用的 Codex 和 AGY。也可以在目录里直接运行以下命令。

```bash
node scripts/update_plugin.js --check
node scripts/update_plugin.js --update
```

仅更新一端可加 `--host codex` 或 `--host agy`。脚本依赖 Git、Node.js 和对应的宿主 CLI。来源不符或受管副本被手改时会保留现状并给出提示。

**首次安装 Codex 版**　从项目的 GitHub 市场安装。

```bash
codex plugin marketplace add https://github.com/JHJ1848/session-memory-workflow.git
codex plugin add session-memory-workflow@session-memory-workflow --json
codex plugin list --marketplace session-memory-workflow --json
```

Antigravity 和 ZCode 可在源码根目录分别运行 `node scripts/install_agy_plugin.js`、`node scripts/install_zcode_plugin.js`。Claude Code 通过插件市场安装 `session-memory-workflow@session-memory-workflow`。建议 Node.js 20+，ZCode 本地核验还需 `node:sqlite` 支持。

[安装、更新与回滚](showcase/guide.md#安装与更新) · [各宿主会话能力](references/sdk/README.md) · [产品现状](docs/PRODUCT.md)

### 第一次交接

找个空的练习目录，开一个新对话。每一步先点名要用的工具，再说要做什么。下面用一个[能运行的订饭例子](showcase/lunch.md)演示。

1. **建档**　`memory-init`　「检查这个项目有没有记忆入口。已有资料先列出来，缺少的部分给我建档建议。」
2. **留下决定**　`memory-put`　「老机器会把空名字写成四个字母 null。先保留第二道检查，等最后一台换完再评估。帮我记下来，先给我看草稿。」核对后再确认归档。
3. **换会话查证**　`memory-get`　「订饭时为什么检查了两遍名字？什么情况下能重新考虑？请附上笔记出处，只查，不改代码。」

项目里已经登记过长期会话时，可以请 `session-control` 帮忙。「帮我找订饭的原对话。能接着聊就回去，找不到就告诉我，先别新建。」续接依赖当前软件提供的会话能力。

用 `session-memory-workflow` 查看项目状态。`session-init`、`new-session` 和 `rebuild-session` 分别用于登记、创建与重建长期会话。[查看八个入口](SKILL.md)

<details>
<summary>从源码只读查询已有记忆</summary>

在插件根目录运行，将 `<项目根>` 替换为已经建档的工作区。首次检查不会迁移旧目录。

```bash
node skills/project-memory/scripts/project-memory.js inspect --project-root "<项目根>" --review
node skills/project-memory/scripts/project-memory.js get --project-root "<项目根>" --query "字段注册" --limit 3
node skills/project-memory/scripts/project-memory.js get --project-root "<项目根>" --query "上传重试" --full
```

简版默认最多展示三份文档的局部证据。遇到省略，搭配 `--target "<路径>" --scene "<完整标题>"` 单独展开对应场景。用 `--tree` 只看相关目录，`--full` 可读完整原文。旧项目先[检查状态目录](showcase/guide.md#当前用法)，迁移前保留备份。

</details>

## 从 Skill 到 Plugin

Skill 像一张给 AI 的操作小抄，写明遇到什么事、去哪里查、按哪几步做。Plugin 是能装进软件的插件，可以把几张小抄、执行脚本和设置一起交给使用者。

有两套工具各自走了一段路。`jiaohuan-dev` 里的项目记忆负责“为什么这么做”，`task-loop` 负责“这件事上次跟谁做到哪儿了”。两个插件在 11 月[开始合并](references/session-memory-workflow-migration.md)，12 月[统一入口](https://github.com/JHJ1848/session-memory-workflow/commit/9633dec14bdc9ac7c967cf836ff7398004abfaeb)，随后[改名为 SMW](https://github.com/JHJ1848/session-memory-workflow/commit/c654ca9646f12e4160ad419c2f2c238a1e6d4ee1)。

![项目笔记和长期会话从两条路线汇入 SMW，随后用同样的问题复测](showcase/evolution.svg)

- **8 月，把约定写进工具。** [第一版](https://github.com/JHJ1848/session-memory-workflow/commit/bd21410f9732cdec6926250e499b7d337f6f87fa)用任务单和租约记录谁能改哪里。四天后，[五个 Skill 和 Hook](https://github.com/JHJ1848/session-memory-workflow/commit/1d0b16a36515cc34a79d041b5edbda7b6e261e90)把身份识别和写入检查放到了调用现场。
- **9 月，先问规则管到哪里。** 重扫曾经把可续接会话换成只读历史，后来[优先保留有效绑定](https://github.com/JHJ1848/session-memory-workflow/commit/7f35edded24bf2289b0b89cdc53f6354c2619198)。另一处门禁甚至挡住了未接入的项目，[修复时先检查它是否适用](https://github.com/JHJ1848/session-memory-workflow/commit/55fcf71630c67da8e92bdfc56f43a452b3828fd3)。
- **10 月到 11 月，把原话交给接手的人。** [独立任务开始并行](https://github.com/JHJ1848/session-memory-workflow/commit/ec3451155dbfeb7cf51261ac085aebd4f4efb91d)。为了避免转述时丢掉限制，交接约定加入[用户原话与相关配图](https://github.com/JHJ1848/session-memory-workflow/commit/f600788f1ce90fd2f4c90dfba8a135fab13a34c4)。[项目记忆](https://github.com/JHJ1848/session-memory-workflow/commit/6b0a3c4c3045a284c43c1b38ce43e783f2015a6e)让决定和依据可以跨会话保存。
- **12 月，收回过多的自动干预。** [网页看板改为按需快照](https://github.com/JHJ1848/session-memory-workflow/commit/d27439df1848d36ac8d6597aa83e72798bab1dc8)，[v1.9.0 移除生命周期 Hook](https://github.com/JHJ1848/session-memory-workflow/commit/326444d8a1d0bdd0561fb6a979b6f34cb789200c)。文件和命令权限交给宿主，插件帮助查证、交接和复核。约定的修改范围不会替代宿主的权限控制。

**消息送达、代码改完、问题解决，各自需要不同的证据。** [读完整演进史](showcase/history.md)

### 项目里究竟留下了什么

```text
docs/
  MEMORY.md   项目现状、约束和导航
  memory/     按模块维护的现行约定
  change/     决定、理由和验收记录
  PRODUCT.md  产品现状与主要限制
```

归档前先确认，读取时按需展开。不同工具可以读同一份项目文件，各自的会话登记留在本地。克隆插件源码不会恢复你的私有项目记忆。把记录放进团队仓库前，先检查客户资料、内部地址和凭据。[数据归属与换机说明](showcase/guide.md#当前用法)

## 同一个项目，两个问题

查今天的做法和查当年的原因，应该先看到不同的材料。下面把订饭的比方换成一个软件项目。我们在有 40 个模拟模块的测试项目里，向同一批记录提了两个问题。

- 问 **「字段注册现状」**，前四条都指向现行约定，字段注册要求统一映射。
- 问 **「旧版字段注册为什么这样设计？」**，同一份历史记录从第五位移到第一位。离线终端缺少列标识，所以当时要兼容旧格式。沿关联文档还能找到设备清单。

现在知道该查什么了。先核对还有哪些终端在用旧格式，再决定能不能删。历史记录能解释当时的决定，今天的设备状态仍要另查。

[查看两次查询的输出节选](showcase/replay.json) · [查看工程样例](benchmarks/project.js) · [查看时间与范围回归测试](tests/test_project_memory_temporal.test.js)

## 用同一批问题复测

订饭样例中的记录，早先的简版能找到当年的原因，却漏了“等最后一台老机器换完”。看到这句，接手的人才知道下一步该问谁。

为检查类似的遗漏，我们另挑了 **12 条容易丢条件的短记录**。改动前后，正确的文档都排在前三。简版能同时保留处理办法和指定条件的，从 **4 条增至 12 条**。代价是平均多留了 9 个 UTF-16 代码单元。这是开发版两次快照之间的定向检查，订饭例子单列。[逐项看结果](showcase/lunch.md) · [检查脚本](benchmarks/handoff.js)

### 换成更大的公开题库

四套数据使用同一组排序参数。以下结果对比 2.0.0 开发期间的两次源码快照。先算每道题的前五个候选会话找回了多少比例的标注证据，再对所有计分题取平均，得到 Recall@5。

- **LongMemEval-S**　86.57% → **92.13%**。470 道有答案题中，找全依据的从 368 题增至 398 题，新增 33 题，退步 3 题。
- **LongMemEval-M**　68.57% → **77.29%**。前 20 题一度全部找齐。跑完 500 题，单列 30 道无答案题，余下 470 题中有 317 题找齐依据。
- **LoCoMo**　83.47% → **85.62%**，共 1,527 道计分题。
- **BEAM**　43.21% → **46.88%**，共 352 道计分题。事件排序和总结仍然没有一道题能在前五条中找齐全部证据。

40 个模块的目录输出从 21,236 字节减至 6,344 字节，保留全部模块路径。这个数字衡量输出字节。公开问题参与过参数选择，不能从这些成绩推算模型最终回答正确率、Token 或工时节省。

[完整实验和失败案例](benchmarks/2026-12-29-convergence.md) · [数据与源码指纹](benchmarks/results/2026-12-29-convergence.json) · [与 1.9.0 的早期对照](benchmarks/2026-12-29-followup.md) · [单版检索评测](references/longmemeval.md)

## 月底直接问「这个月做了什么？」

开发、测试和运维可以读同一份模块记录，只在各自职责与本次授权的交集内写入。简单任务就地完成，跨方向交接保留原话和证据。月报不用预先开启，也不用每天填表。

直接问 AI，或在源码根运行 `node scripts/activity.js report --workspace "<项目根>" --month 2026-12`。默认只读。队列完成、文档归档和已有验收依据的交付分开列。正式归档时可附上实际验收、复核与用量信息。无日期、无记录和缺少可比样本时，报告会说明局限。不会翻查宿主聊天或估算账单。

临时证据随正常归档分批整理。已确认结束且满足留存条件的任务回读周包校验成功后才移除原件，月度统计与项目知识继续保留。下一步用难度、权限和验收口径相近的真实任务验证交接是否减少了返工。

[派单前的五个问题](showcase/guide.md#派单前的五个问题) · [方向登记](skills/session-init/references/directions.md) · [协作月报](skills/session-memory-workflow/references/activity.md) · [2026 年圣诞题记](showcase/guide.md#旧版首页题记)

## 许可

项目代码使用 [MIT License](LICENSE)。
