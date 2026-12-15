# 宿主会话接口

按当前宿主查阅 [Codex](codex.md)、[AGY](agy.md)、[Claude](claude.md) 或 [ZCode](zcode.md)。会话身份与生命周期操作见[会话接口](session.md)，需要用户输入时见[交互说明](question.md)。

插件只在请求相关操作时读取项目状态。厂商身份独立，缺少正式会话 ID 时先核对，不能用其他厂商的 ID 代替。宿主负责权限管理。
