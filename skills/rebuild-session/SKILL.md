---
name: rebuild-session
description: "[session-memory-workflow] 明确要求换代方向执行人、总监或已登记的旧版 Codex 会话时使用。"
---

# 会话换代

1. 用[方向登记](../session-init/references/directions.md)的 `list --session <旧ID>` 核对唯一方向、角色、宿主与项目。检查未提交改动、在途任务及工作树。先安排停写，再提炼交接，写清状态、未验收项、边界和模块入口。
2. 按 [new-session](../new-session/SKILL.md) 核验同项目独立新会话。先让新角色只读确认交接，保留创建回执，不重复创建。
3. 将绑定命令的 `bind` 换为 `replace` 并加 `--expected <旧ID>`。核对新 ID，预览后按版本提交。冲突则重查，已成功则复用结果。再次核对新旧 ID、另一角色和任务范围，单独获授权后才归档旧会话。总监换代不转移执行人写权限。

仅明确要求重建旧版 Main 或专题时使用[历史 Codex 操作手册](references/rebuild-codex.md)。未命中方向时不自动回退或迁移。
