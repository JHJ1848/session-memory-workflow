# LongMemEval 本地检索评测

从 [LongMemEval 官方仓库](https://github.com/xiaowu0162/LongMemEval)选择同一份数据。推荐 [LongMemEval-S cleaned](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned)。脚本读取本地文件，无须联网、模型或第三方包。仅输出汇总，不输出原文、回答或会话 ID。

```text
node scripts/longmemeval.js "<数据目录>/longmemeval_s_cleaned.json" --top-k 5 --json
node scripts/longmemeval.js "<小样本.jsonl>" --limit 20 --top-k 3
node scripts/longmemeval.js "<数据目录>/longmemeval_s_cleaned.json" --top-k 5 --baseline "<上次报告.json>"
```

把上次运行的 `--json` 汇总以 UTF-8 保存。再次运行时传入 `--baseline`，数据指纹、题量、会话数和 top-k 一致时才展示差值。两次均须采用同一评分程序。

## 早期源码对照

LongMemEval-S cleaned 共 500 题，23,867 个候选会话。两组复用同一评测脚本和 Node.js 24.11.1，分别载入 v1.9.0（326444d）与本轮开发版的查询分析和文档评分函数。数据文件 SHA-256 为 `d6f21ea9d60a0d56f34a05b609c79c88a451d2ae03597821ea3d5a9678c3a442`。每题在自己的历史中检索，前 5 名参与召回评分。

- v1.9.0 的证据召回率为 81.47%，找全证据 345/470，MRR 为 0.8125。
- 上一轮开发版的证据召回率为 86.57%，找全证据 368/470，MRR 为 0.8637。
- 同一数据集上多 23 题找全证据，平均召回率增加 5.10 个百分点。另 30 道无答案题只统计检索行为，未判定回答能力。

## 本轮源码对照

同一批 S 题复跑，前五平均证据召回率 92.13%，找全 398/470，MRR 为 0.9000。与上一轮比，33 题新找全、3 题退步。基准、未命中、成本及限制见仓库中的 `benchmarks/2026-12-29-convergence.md`。这些数字不表示模型的最终回答正确率。

M 完整输入含 500 题、237,655 个候选会话。仅对 470 道有答案题计分，平均证据召回率从上一轮源码的 68.57% 提升至 77.29%，找全 273 → 317 题。前 20 题的结果不代表全量。数据口径和原文件校验值收录在仓库的 `benchmarks/results/2026-12-29-convergence.json`。

## 口径

以 `question` 为查询，对 `haystack_sessions` 的角色、内容与时间运行项目的 `analyzeQuery`、`evaluateDocument` 和 `rankCandidates`。仅对已有词项命中的候选融合词面和 BM25 排名。排序完成后才用 `answer_session_ids` 统计命中。忽略答案和轮次的 `has_answer` 标记。文件按题流式读取。`--limit` 只限制评分，仍扫描整个文件以核对指纹和题量。JSON 数组和每行一条的 JSONL 文件均可，传 `--format json|jsonl` 可显式指定。仅包含证据的 oracle 数据适合检查管线，不能与 S 或 M 横比。

- Recall@k 是逐题计算找回的正确证据比例后求平均。找全率要求全部证据进入前 k 名。MRR 按首条正确证据在完整命中列表中的名次取倒数，未命中计零。
- `_abs` 题单列，非无答案题缺少证据标注时另列。平均和 P95 查询延迟不含加载文件的时间。证据长度按 JS 字符串长度统计。
- 本评测只覆盖会话级文本检索。Markdown 的场景有效期、索引关系和依据选择还有独立项目测试。最终问答准确率与项目实际工期均须分开验证。

## 追查摘录遗漏

源码仓库的 `benchmarks/2026-12-29.md` 记录了成对复测。独立程序 `benchmarks/retrieval.js` 在排序结束后才用轮次标注核查摘录，另支持 LoCoMo、BEAM 和流式读取 LongMemEval-M。原有单版报告的 `--baseline` 参数仍接收 JSON 报告，成对程序则使用可信的旧源码目录或 `--lexical`，后者在本版关闭融合重排作对照。两种输出不能混用。
