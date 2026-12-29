---
name: session-memory-workflow
description: "[session-memory-workflow] 按专业方向协作、查看项目状态、跟踪任务或比较月度交付效率。"
---

# 项目协作

仅在明确启用时使用。接手时用 `node <PLUGIN_ROOT>/scripts/directions.js list --workspace <项目根> --vendor <宿主> --overview` 看 `docs/PRODUCT.md`和各方向，变动时再读。缺失时从 `docs/MEMORY.md` 和证据核对。可在授权内跨模块查阅、指出风险，写入限方向与本次任务的交集。只读不写。无 Hook、轮询或自动归档。

用户可直接找执行人或总监。接单者负责交付，简单工作就地完成。按需使用[方向登记](../session-init/SKILL.md)、[绑定](../new-session/SKILL.md)、[换代](../rebuild-session/SKILL.md)。按[协作手册](references/dispatch-runtime.md)核对范围与证据，跨方向只传必要差异。总监独立只读，在高风险节点复核。

项目状态和月报见[侧栏视图](references/project-panel.md)。用户问进度或[提效](references/activity.md)时直接运行 `node <PLUGIN_ROOT>/scripts/activity.js report --workspace <项目根>`，自然月加 `--month YYYY-MM`。归档不等于验收。按真实方式分组，无依据的指标留空。未获写授权的任务不落盘。检索基准见[本地评测](../../references/longmemeval.md)。

查现状用 [memory-get](../memory-get/SKILL.md)，建档用 [memory-init](../memory-init/SKILL.md)。收尾仅在有实质差异时提醒一次，经确认由一人用 [memory-put](../memory-put/SKILL.md) 归档。旧状态用 `node <PLUGIN_ROOT>/scripts/state_directory.js <项目根>` 只读检查，提醒一次，授权后再迁移。
