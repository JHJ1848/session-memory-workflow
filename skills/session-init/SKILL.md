---
name: session-init
description: "[session-memory-workflow] 明确启用后，规划、预览或登记项目方向及其职责范围。"
---

# 方向规划

无需 Main。先核对项目、宿主、授权范围，读可访问的 `docs/PRODUCT.md`、主记忆与相关模块，确认现有方向。

```text
node "<plugin-root>/scripts/directions.js" list --workspace "<项目根>" --vendor codex --overview
```

1. 按产品能力与协作边界提出方向，通常 4～6 个，小项目可更少。模块记忆仍逐条保留，方向与模块多对多，不按文件名建会话。
2. 每方向一名执行人和一名独立总监，用户可直达任一角色。明确职责、关联模块和可写路径，列出交叉区域与未覆盖项。
3. 按[登记说明](references/directions.md)用 `plan --file <JSON>` 预览，获授权再加 `--apply --revision <预览版本>`。只读任务不落盘。用 [new-session](../new-session/SKILL.md) 分别核验和绑定两个角色。未授权不创建、不派单。
4. 旧项目保留原绑定。仅明确维护旧登记时使用兼容命令，不自动迁移或补齐专题。
