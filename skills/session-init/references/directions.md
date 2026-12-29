# 方向登记与写入核对

命令均使用 Node.js 18.3+，把下列参数接到 `node "<plugin-root>/scripts/directions.js"` 后。每条命令都带 `--workspace "<项目根>" --vendor <codex|antigravity|claude|zcode>`。目标是项目本地 `.agents/session-memory-workflow/directions.<vendor>.json`。不依赖 Main，不修改模块记忆、历史登记或宿主会话。只读模式下直接展示拟定方案，已有方案文件可预览。

仅有 `.agents/task-loop/` 或 `.codex/task-loop/` 旧状态时，预览返回 `blocked`，先按授权备份并核对合并，避免新目录遮蔽旧绑定。双目录并存时转达 `warning`，不得据此自动迁移或删除数据。

## 定义与查询

```json
{"directions":[
  {"key":"import","title":"数据接入","modules":["upload","schema"],"write":["src/import","tests/import"]},
  {"key":"quality","title":"质量校验","modules":["schema","validation"],"write":["src/validation","src/import/schema"]}
],"shared_writers":[{"path":"src/import/schema","direction":"import"}]}
```

- `list` 可组合 `--direction import`、`--module schema`、`--session <正式ID>`。空列表代表当前分区未登记匹配项。结果是登记记录，续接前另查宿主可用性。
- 初次接手用 `list --overview` 读取产品短文、去重后的关联模块总数和各方向角色。短文仅供查证。执行前按需单查相关方向。[月报](../../session-memory-workflow/references/activity.md)按需查询。
- `plan --file <方案.json>` 只按方向键新增或更新，保留原角色和未列出的方向。模块键取自项目实际索引，可跨模块复用。写范围是文件或目录的项目相对路径，用正斜线，不用通配符。空数组表示只读。
- `plan`、`bind`、`replace` 默认只预览。确认差异与授权后在原命令追加 `--apply --revision <此次预览的revision>`。每次只提交一份变更，冲突先重查。进程异常遗留锁时先确认写进程结束，获授权再处理该分区的 .lock。

## 角色与证据

```text
bind --direction import --role executor --session <正式ID>
replace --direction import --role director --session <新正式ID> --expected <旧正式ID>
```

两角色使用不同的独立顶层会话。按宿主核验正式 ID 与项目，同厂商内不复用一个 ID 兼任不同角色或方向。

- Codex 两条命令均须加 `--transcript <原生转录.jsonl>`，校验 Codex sessions 下的首条顶层元数据和项目或双向登记的工作树。
- Antigravity 在目标宿主中用 ConversationService 只读核对会话、项目路径与顶层深度。缺证据则保留待绑定状态，不借用其他宿主身份。
- Claude 读当前项目顶层原生会话文件。ZCode 用支持 `node:sqlite` 的 Node.js 只读查宿主库。无法核实就停在未绑定状态，禁止用标题、正文中的路径或排队回执推断。

## 任务边界

```text
check --direction import --session <执行人ID> --task-path src/import/parser --path src/import/parser/index.js
```

用宿主核实的当前会话 ID，任务白名单必须来自已获授权的任务。可重复传入 `--task-path` 和 `--path`。每个目标必须同时在任务与方向范围内。共享路径先在方向方案的 `shared_writers` 指定唯一写入方向。省略该字段保留原分配，传空数组清空分配。按文件核对，不能用父目录一次放行。只读任务、身份不明、总监、路径越界或链接均不得写入。总监尚未登记时普通授权任务仍可由执行人直办，`review_available` 为假时不能代称已独立复核。命令仅核对所给信息，不授予权限，不替代宿主门禁、实际写入前检查和交付差异复核。记忆归档另需明确授权。

比如两个方向都能查阅字段定义，只有登记的 import 执行人可通过以下预检。先用 `list` 查当前宿主的分配和版本。换手后必须重查。旧参数 `--owner` 只能确认一致性。

```bash
check --session <执行人ID> --task-path src/import/schema --path src/import/schema/map.js --revision <当前版本>
```

这只核对同一项目和宿主当前可见的登记。跨宿主共用物理工作区时，要另外确认唯一写入人及交接，脚本不加跨宿主锁。

## 后台监督

`review --session <执行人ID> --event <事件>` 仅在节点发生时查询。普通进展 `progress` 返回 `wake:false`。方案定界或越界 `scope`、高风险变更 `risk`、阻塞 `blocked`、验收 `acceptance`、失败 `failure`、需求改向 `redirect`、交接 `handoff` 返回独立总监的只读复核建议。命令不发消息、不启动后台进程。按授权经宿主核验并传递必要差异和证据，同一节点不重复通知。

## 历史兼容

仅明确指定旧项目维护时使用 `init_task_loop.{js,py} --workspace <根> --vendor <宿主> --dry-run`。核对旧分区与冲突，先备份。正式运行可能迁移旧目录，必须有相应授权并指定已核实的 `--main-session <ID>`，已有绑定不得以此换人。只有明确要求补齐历史专题才加 `--create-missing`。维护方向时不调用此命令。
