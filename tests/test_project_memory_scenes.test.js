'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const cli = path.resolve(__dirname, '../skills/project-memory/scripts/project-memory.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-scenes-'));
const main = 'docs/MEMORY.md';
const topic = 'docs/memory/upload.md';
const detail = 'docs/change/upload/字段注册_2026-12-15_预览与上传.md';
const history = 'docs/change/upload/字段注册_2026-12-14_原约定.md';
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
function run(command, ...args) {
  return JSON.parse(execFileSync(process.execPath, [cli, command, '--project-root', root, ...args], { encoding: 'utf8' }));
}
function put(file, title, ...args) {
  return run('put', '--task', 'example', '--target', file, '--title', title, '--summary', title + '范围',
    '--value', 'high', '--confirmed', ...args);
}
try {
  run('init');
  run('provision', '--module-key', 'upload', '--title', '数据上传');
  // New scaffold and provisioned topic use plain Markdown headings without index HTML markers (keep main-index binding).
  assert.ok(read(main).includes('<!-- project-memory:main-index:start -->'));
  assert.ok(!/<!--\s*project-memory:(?:topics|changes|features|apis):/i.test(read(main)));
  assert.ok(!/<!--\s*project-memory:/i.test(read(topic)));
  // Simulate approved, curated current-state sections independently of the log.
  const update = (file, heading, body) => fs.writeFileSync(path.join(root, file),
    read(file).replace(heading, heading + '\n\n' + body));
  update(main, '## 当前状态与关键约束', '22 表预览通过，上传待验收。');
  update(topic, '## 已知缺口与待验收', '字段仍未注册，核对注册映射并重测上传。');
  update(topic, '## 专题变更索引', '人工维护说明：保留此段正文。');
  run('temp', '--task', 'example', '--type', 'evidence', '--text', '预览成功，上传待验收。');
  assert.equal(run('put', '--target', detail).status, 'requires_archive_confirmation');
  assert.ok(!fs.existsSync(path.join(root, detail)));
  put(history, '旧约定');
  const input = ['--facts', '接口返回成功。\n\n- 上传仍缺注册\n- 根因待确认', '--decision', '仅临时放行预览',
    '--notes', '本地修改，待验收', '--related', history];
  put(detail, '预览', ...input);
  put(detail, '上传');
  assert.ok(read(detail).includes(input[1]));
  assert.ok(read(detail).includes(input[3]) && read(detail).includes(input[5]));
  assert.ok(read(detail).includes('未提供测试结果。'));
  const snapshot = [main, topic, detail].map(read);
  assert.equal(put(detail, '预览', ...input).status, 'duplicate');
  assert.deepEqual([main, topic, detail].map(read), snapshot);
  assert.equal(put(detail, '预览', '--decision', '补充验证').status, 'requires_replace_confirmation');
  const replacement = ['--replace', '--change-record', history, '--facts', input[1], '--decision', '补充验证'];
  assert.equal(put(detail, '预览', ...replacement).action, 'replaced');
  assert.equal(put(detail, '预览', ...replacement).status, 'duplicate');
  assert.ok(read(detail).includes('历史关联: [字段注册_2026-12-14_原约定]'));
  assert.equal(read(detail).match(/^### 预览$/gm).length, 1);
  assert.ok(read(detail).includes('### 上传'));
  for (const file of [main, topic]) {
    assert.ok(read(file).includes('预览范围') && read(file).includes('上传范围'));
  }
  // put never injects index HTML markers, preserves user text, and never duplicates headings/entries on repeat.
  assert.ok(!/<!--\s*project-memory:(?:topics|changes|features|apis):/i.test(read(main)));
  assert.ok(!/<!--\s*project-memory:/i.test(read(topic)));
  assert.ok(!/<!--\s*project-memory:/i.test(read(detail)));
  assert.ok(read(topic).includes('人工维护说明：保留此段正文。'));
  assert.equal(read(topic).match(/^## 专题变更索引$/gm).length, 1);
  assert.equal(read(topic).match(/\]\(\.\.\/change\/upload\/字段注册_2026-12-15_预览与上传\.md\)/g).length, 2);
  // Existing complete markers are updated in-place and preserved; malformed markers, duplicate headings, and marker input fail before writing detail.
  const expectPutFail = (...args) => assert.throws(() => execFileSync(process.execPath, [cli, 'put', '--project-root', root, '--task', 'example', '--value', 'high', '--confirmed', ...args], { encoding: 'utf8', stdio: 'pipe' }));
  const badMarkerFile = 'docs/change/upload/非法标记_2026-12-15_拒写.md';
  expectPutFail('--target', badMarkerFile, '--title', '注入<!-- project-memory:changes:start -->', '--summary', 'x');
  expectPutFail('--target', badMarkerFile, '--title', '正常标题', '--summary', '带<!-- project-memory:topics:end -->');
  assert.ok(!fs.existsSync(path.join(root, badMarkerFile)));
  const savedTopic = read(topic);
  const orphan1 = 'docs/change/upload/歧义_2026-12-15_残缺标记.md';
  fs.writeFileSync(path.join(root, topic), savedTopic + '\n<!-- project-memory:changes:start -->\n');
  expectPutFail('--target', orphan1, '--title', '残缺', '--summary', '残缺');
  assert.ok(!fs.existsSync(path.join(root, orphan1)));
  fs.writeFileSync(path.join(root, topic), savedTopic + '\n## 专题变更索引\n\n重复节\n');
  expectPutFail('--target', orphan1, '--title', '重复', '--summary', '重复');
  assert.ok(!fs.existsSync(path.join(root, orphan1)));
  // Complete legacy markers stay intact when updated.
  const legacyMarked = savedTopic.replace('## 专题变更索引', '## 专题变更索引\n\n<!-- project-memory:changes:start -->\n<!-- project-memory:changes:end -->');
  fs.writeFileSync(path.join(root, topic), legacyMarked);
  const markedDetail = 'docs/change/upload/兼容_2026-12-15_保留标记.md';
  put(markedDetail, '保留旧标记');
  const afterLegacyPut = read(topic);
  assert.ok(afterLegacyPut.includes('<!-- project-memory:changes:start -->') && afterLegacyPut.includes('<!-- project-memory:changes:end -->'));
  assert.ok(afterLegacyPut.includes('保留旧标记'));
  // Restore clean plain-heading topic and remove temporary marked detail so subsequent assertions stay exact.
  fs.writeFileSync(path.join(root, topic), savedTopic);
  fs.unlinkSync(path.join(root, markedDetail));
  fs.writeFileSync(path.join(root, main), read(main).split(/\r?\n/).filter(l => !l.includes('兼容_2026-12-15_保留标记.md')).join('\n'));
  assert.deepEqual(run('inspect').integrity.errors, []);
  const hit = run('get', '--query', '数据是否做注册');
  assert.ok(hit.documents.some(d => d.content.includes('注册')));
  assert.ok(hit.documents.every(d => !('raw_content' in d)));
  assert.ok(run('get', '--query', '不存在关键词XYZ').unresolved_terms.length);
  assert.ok(run('get', '--query', '注册', '--full').documents[0].raw_content);
  const fresh = run('get', '--target', topic);
  assert.equal(fresh.documents.length, 2);
  const answer = JSON.stringify(fresh.documents);
  assert.ok(answer.includes('22 表预览通过') && answer.includes('核对注册映射并重测上传'));
  assert.ok(!answer.includes('仅临时放行预览') && !answer.includes('补充验证'));
  assert.ok(fresh.documents.every(doc => !('raw_content' in doc)));
  const choice = ['--decision', '只读兼容旧格式', '--rationale', '离线设备仍在使用旧格式',
    '--alternatives', '整批迁移尚未采纳', '--follow-up', '旧设备退役后复核',
    '--result', '仅测试环境通过', '--review-after', '2099-01-01'];
  put(detail, '离线设备', ...choice);
  assert.equal(put(detail, '离线设备', ...choice).status, 'duplicate');
  assert.equal(put(detail, '离线设备', ...choice, '--last-verified', '2026-12-14').status,
    'requires_replace_confirmation');
  put(detail, '旧版导出', '--decision', '离线设备强制转换', '--superseded-by', history);
  put(detail, '临时豁免', '--decision', '只放行试点', '--review-after', '2000-01-01');
  const current = run('get', '--query', '当时为什么保留旧格式？').documents.find(d => d.path === detail);
  assert.deepEqual(current.validity, ['active']);
  assert.ok(current.content.includes('离线设备仍在使用旧格式') && current.content.includes('旧设备退役后复核'));
  assert.ok(!current.content.includes('强制转换'));
  assert.ok(read(detail).includes('备选与取舍：整批迁移尚未采纳'));
  const both = run('get', '--query', '离线设备').documents.find(d => d.path === detail);
  assert.deepEqual(both.validity, ['active', 'superseded']);
  assert.ok(both.content.indexOf('[active]') < both.content.indexOf('[superseded]'));
  assert.ok(both.content.includes('替代记录') && both.content.includes('原约定'));
  const due = run('get', '--query', '试点').documents.find(d => d.path === detail);
  assert.deepEqual(due.validity, ['needs-review']);
  assert.ok(due.content.includes('复核日期 2000-01-01'));
  assert.ok(read(detail).includes('### 临时豁免\n\n- 摘要: 临时豁免范围'));
  assert.ok(run('get', '--query', '试点', '--full').documents.some(d => d.raw_content === read(detail)));
  assert.ok(current.content.includes('仅测试环境通过'));
  put(detail, '过往方案', '--validity', 'superseded');
  const past = run('get', '--query', '过往方案', '--limit', '1');
  assert.deepEqual(past.documents[0].validity, ['superseded']);
  assert.equal(past.outcome, 'history_only');
  assert.equal(past.documents[0].evidence_status, 'superseded');
  assert.equal(past.documents[0].path, detail);
  assert.ok(past.next_step);
  // Stop-word-only explicit query returns no_match; omitted query still reads main memory.
  const stopOnly = run('get', '--query', '是否');
  assert.equal(stopOnly.outcome, 'no_match');
  assert.equal(stopOnly.documents.length, 0);
  assert.ok(stopOnly.unresolved_terms.length > 0);
  assert.equal(run('get').outcome, 'direct_read');
  // Partial coverage (object hits, key condition misses) must report partial & unresolved_terms in compact and --full.
  const partial = run('get', '--query', '数据上传是否支持跨境汇款？');
  assert.equal(partial.outcome, 'partial');
  assert.ok(partial.documents.length > 0 && partial.documents.every(d => !('_eval' in d)));
  assert.ok(partial.unresolved_terms.some(t => t.includes('跨境') || t.includes('汇款')));
  const partialFull = run('get', '--query', '数据上传是否支持跨境汇款？', '--full');
  assert.equal(partialFull.outcome, 'partial');
  assert.ok(partialFull.documents.every(d => !('_eval' in d) && 'raw_content' in d));
  assert.ok(partialFull.unresolved_terms.some(t => t.includes('跨境') || t.includes('汇款')));
  // User --alias supplements recall without forcing full coverage.
  assert.equal(run('get', '--query', '注册', '--alias', '不存在别名XYZ').outcome, 'matched');
  // Natural Chinese status query, full/compact parity, tree/target outcomes, and zero false positive on unrelated query.
  const natural = run('get', '--query', '现在离线设备还会保留旧格式吗？');
  assert.equal(natural.status, 'retrieved');
  assert.equal(natural.outcome, 'matched');
  assert.equal(natural.evidence_basis.intent, 'status_check');
  assert.ok(natural.documents.some(d => d.path === detail && d.content.includes('离线设备仍在使用旧格式')));
  const naturalFull = run('get', '--query', '现在离线设备还会保留旧格式吗？', '--full');
  assert.equal(naturalFull.outcome, 'matched');
  assert.ok(naturalFull.documents.some(d => d.path === detail && d.raw_content === read(detail)));
  assert.equal(run('get', '--target', topic).outcome, 'direct_read');
  assert.equal(run('get', '--tree', '--query', '数据上传').outcome, 'matched');
  const unrelated = run('get', '--query', '火星旅游项目的签证配置流程怎么办理？');
  assert.equal(unrelated.status, 'retrieved');
  assert.equal(unrelated.outcome, 'no_match');
  assert.equal(unrelated.documents.length, 0);
  assert.equal(unrelated.files.length, 0);
  assert.ok(unrelated.unresolved_terms.length > 0);
  const unrelatedFull = run('get', '--query', '火星旅游项目的签证配置流程怎么办理？', '--full');
  assert.equal(unrelatedFull.outcome, 'no_match');
  assert.equal(unrelatedFull.documents.length, 0);
  put(detail, '外部建议', '--trust-level', 'external_untrusted', '--facts', '未核实的假设');
  assert.equal(run('get', '--query', '外部建议').documents[0].trust_level, 'external_untrusted');
  const files = [main, topic, detail, history];
  const beforeReview = files.map(read);
  assert.equal(run('inspect').review, undefined);
  const review = run('inspect', '--review').review;
  assert.equal(review.total, 2);
  assert.deepEqual(review.findings.map(item => item.reasons), [['review_due'], ['missing_successor']]);
  assert.ok(review.findings.every(item => item.path === detail && item.line > 0));
  assert.deepEqual(files.map(read), beforeReview);
  assert.ok(!JSON.stringify(review).includes('只放行试点'));
  const legacyChange = 'docs/change/legacy-sync-history.md';
  fs.writeFileSync(path.join(root, legacyChange), '# 历史同步\n旧版全量轮询已停用，早期曾用于自动同步字段映射，仅作历史记录。\n');
  fs.writeFileSync(path.join(root, topic), read(topic) + '\n\n当前专题说明：自动同步字段映射仍需人工核对。\n');
  fs.writeFileSync(path.join(root, main), [
    '# 旧索引',
    '[上传](memory/upload.md#现状)',
    '[历史同步](change/legacy-sync-history.md)',
    '```json',
    JSON.stringify([{ topic_key: 'upload', standard_title: '数据上传', doc_path: topic, summary: '上传与字段映射', keywords: ['field_map'] }]),
    '```',
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# rules\n');
  const old = run('get', '--mode', 'keep', '--query', '是否做注册');
  assert.equal(run('inspect', '--review').review.status, 'not_ready');
  assert.ok(old.files.includes(topic));
  assert.equal(old.outcome, 'legacy_unmanaged');
  assert.ok(old.documents.length <= 3 && old.documents.every(d => d.evidence_status !== 'active' && !('_eval' in d)));
  assert.ok(run('get', '--mode', 'keep', '--alias', '注册').files.includes(topic));
  const oldNatural = run('get', '--mode', 'keep', '--query', '当前系统是否还会自动同步字段映射？');
  assert.equal(oldNatural.outcome, 'legacy_unmanaged');
  assert.equal(oldNatural.documents[0].path, topic);
  assert.equal(oldNatural.documents[0].evidence_status, 'legacy_unmanaged');
  assert.ok(oldNatural.documents[0].content.includes('[旧框架未受管]'));
  const oldHistoryOnly = run('get', '--mode', 'keep', '--query', '旧版全量轮询是否已停用？');
  assert.equal(oldHistoryOnly.outcome, 'history_only');
  assert.equal(oldHistoryOnly.evidence_basis.framework, 'kept_legacy_memory');
  assert.equal(oldHistoryOnly.documents[0].path, legacyChange);
  assert.equal(oldHistoryOnly.documents[0].evidence_status, 'legacy_history');
  assert.ok(oldHistoryOnly.documents[0].content.includes('[旧框架历史变更]'));
  const oldUnrelated = run('get', '--mode', 'keep', '--query', '火星旅游签证怎么办理');
  assert.equal(oldUnrelated.outcome, 'no_match');
  assert.equal(oldUnrelated.documents.length, 0);
  console.log('Project memory scene regression passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
