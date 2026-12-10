---
name: explore
description: "只读确认代码问题、梳理业务逻辑、对照实现或结合代码核查查询与数据。"
---

# 只读探索

1. 按问题选择[取证场景](references/exploration-playbook.md)。先确定要回答的具体问题，再从真实入口、分支或查询查起。在证据够回答时收束。
2. 说明已确认的行为与依据。比较 A 和 B 时，逐项说明各自怎么实现。把源码可推导的行为、实际观察到的结果和未核实事项分开。证据不足时，只给一个最直接的验证点。
3. 全程只读。涉及历史决策或项目约束时再读 [memory-get](../memory-get/SKILL.md)。经范围和授权确认后，实施交给 [bugfix-dev](../bugfix-dev/SKILL.md)。

默认简答。多模块结果需交接时，可用[报告卡](references/exploration-report-card.md)。跨专题编排或任务分流见 [session-memory-workflow](../session-memory-workflow/SKILL.md)。
