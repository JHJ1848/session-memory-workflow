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
  // Simulate approved, curated current-state sections independently of the log.
  const update = (file, heading, body) => fs.writeFileSync(path.join(root, file),
    read(file).replace(heading, heading + '\n\n' + body));
  update(main, '## 当前状态与关键约束', '22 表预览通过，上传待验收。');
  update(topic, '## 已知缺口与待验收', '字段仍未注册，核对注册映射并重测上传。');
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
  fs.writeFileSync(path.join(root, main), '# 旧索引\n[上传](memory/upload.md#现状)\n');
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# rules\n');
  const old = run('get', '--mode', 'keep', '--query', '是否做注册');
  assert.equal(run('inspect', '--review').review.status, 'not_ready');
  assert.ok(old.files.includes(topic));
  assert.ok(run('get', '--mode', 'keep', '--alias', '注册').files.includes(topic));
  console.log('Project memory scene regression passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
