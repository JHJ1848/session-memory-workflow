'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run } = require('../skills/project-memory/scripts/runtime/cli');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-temporal-'));
const invoke = (command, ...args) => run([command, '--project-root', root, ...args], { compact: true });
const ask = (query, ...args) => invoke('get', '--query', query, ...args);
const write = (name, text) => fs.writeFileSync(path.join(root, name), text);
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const past = 'docs/change/m4/2020-01-02_兼容策略.md';
const put = (file, title, ...args) => invoke('put', '--task', 'history', '--target', file,
  '--title', title, '--summary', title, '--value', 'high', '--confirmed', ...args);

try {
  invoke('init');
  invoke('temp', '--task', 'history', '--type', 'evidence', '--text', '测试数据');
  for (let i = 0; i < 40; i++) {
    invoke('provision', '--module-key', 'm' + i, '--title', '专题' + i);
    if (i < 4) write('docs/memory/m' + i + '.md', '# 专题' + i + '\n字段注册采用统一映射。\n');
  }
  write('docs/memory/m5.md', '# 设备清单\n旧终端不支持新字典。\n');
  const args = ['--validity', 'historical', '--scope', '内网', '--valid-from', '2019-01-01',
    '--valid-until', '2019-06-30', '--decision', '保留兼容模式', '--rationale', '离线终端仍需旧格式',
    '--related', 'docs/memory/m5.md'];
  assert.equal(put(past, '字段注册', ...args).status, 'archived');
  assert.equal(put(past, '字段注册', ...args).status, 'duplicate');
  assert.equal(put(past, '字段注册', ...args, '--scope', '外网').status, 'requires_replace_confirmation');
  assert.equal(put(past, '字段注册', ...args, '--valid-until', '2019-07-01').status, 'requires_replace_confirmation');
  assert.throws(() => put(past, '日期倒置', ...args, '--valid-until', '2018-06-30'), /早于/);
  assert.throws(() => put(past, '日期无效', '--valid-from', '2019-02-29'), /YYYY-MM-DD/);
  const before = read(past);
  const status = ask('现在字段注册怎么做？');
  assert.equal(status.documents.length, 3);
  assert.ok(status.documents.every(d => d.evidence_status === 'active' && !('raw_content' in d)));
  assert.equal(ask('字段注册现状', '--limit', '5').files.indexOf(past), 4);
  const why = ask('旧版字段注册为什么这样设计？');
  assert.equal(why.files[0], past);
  assert.equal(why.documents[0].evidence_status, 'historical');
  assert.match(why.documents[0].content, /离线终端仍需旧格式/);
  assert.equal(why.documents[2].evidence_status, 'reference_only');
  assert.match(why.documents[2].content, /旧终端不支持新字典/);
  assert.equal(why.documents.length, 3);
  assert.equal(ask('旧版字段注册为什么这样设计？', '--limit', '2').documents[1].evidence_status, 'reference_only');
  assert.equal(ask('字段注册历史', '--limit', '1').files[0], past);
  for (const query of ['截至2019年1月1日字段注册', '截至 2019-06-30 字段注册']) {
    const hit = ask(query, '--scope', '内网');
    assert.equal(hit.files[0], past);
    assert.equal(hit.documents[0].basis.period, 'within');
    assert.equal(hit.documents[0].basis.scope_match, 'exact');
    assert.ok(!hit.evidence_basis.gaps);
  }
  const outside = ask('字段注册', '--as-of', '2020-01-02', '--scope', '内网');
  assert.equal(outside.outcome, 'partial');
  assert.equal(outside.documents[0].basis.period, 'outside');
  assert.match(outside.next_step, /缺少覆盖指定日期/);
  assert.match(ask('字段注册', '--scope', '外网').next_step, /缺少指定范围/);
  assert.throws(() => ask('字段注册', '--as-of', '2019-02-29'), /YYYY-MM-DD/);
  assert.throws(() => ask('截至2019-01-01字段注册', '--as-of', '2020-01-01'), /不同日期/);
  assert.equal(read(past), before);

  const other = 'docs/change/m6/现行.md';
  put(other, '凭证校验', '--last-verified', '2020-01-01', '--result', '预览通过，上传待验收');
  const pending = ask('凭证校验');
  assert.equal(pending.documents[0].evidence_status, 'pending_acceptance');
  assert.match(pending.next_step, /待验收/);
  assert.equal(ask('凭证校验', '--as-of', '2020-01-01').documents[0].basis.period, 'unknown');
  assert.match(ask('凭证校验为什么这样设计').next_step, /未找到明确决策依据/);
  put(other, '新端切换', '--valid-from', '2999-02-01');
  assert.equal(ask('新端切换').documents[0].evidence_status, 'not_yet_effective');
  put(other, '旧端切换', '--valid-until', '2001-01-01');
  assert.equal(ask('旧端切换').documents[0].evidence_status, 'historical');
  put(other, '票据关联', '--superseded-by', 'docs/memory/hidden.md');
  write('docs/memory/hidden.md', '# 不在授权索引\n绝不应返回隐含正文。');
  const missing = ask('票据关联');
  assert.match(missing.next_step, /未找到已登记的替代记录/);
  assert.ok(!JSON.stringify(missing).includes('绝不应返回隐含正文'));

  put(past, '存储裁剪', '--scope', '内网', '--decision', '保留全量');
  put(other, '存储裁剪', '--scope', '内网', '--decision', '仅留摘要');
  assert.equal(ask('存储裁剪', '--limit', '1').outcome, 'needs_review');
  write(other, read(other).replace('- 生效日期: 2999-02-01', '- 生效日期: 2999-02-01\n- 结束日期: 2000-01-01'));
  const conflict = ask('新端切换', '--as-of', '2020-01-01');
  assert.equal(conflict.outcome, 'needs_review');
  assert.equal(conflict.documents[0].basis.period, 'conflict');

  write('docs/memory/m7.md', '# 终端缓冲\n\n决策依据：弱网时需要离线工作。\n');
  const plain = ask('终端缓冲为什么这样设计？');
  assert.equal(plain.documents[0].basis.rationale, true);
  assert.match(plain.documents[0].content, /弱网时需要离线工作/);
  write('docs/memory/m7.md', '# 终端缓冲\n\n## 无关功能\n决策依据：弱网时需要离线工作。\n');
  assert.match(ask('终端缓冲为什么这样设计？').next_step, /未找到明确决策依据/);
  const mixed = 'docs/memory/m8.md';
  write(mixed, '# 文档导出\n## 当前约定与决策依据\n文档导出统一使用 PDF。\n');
  put(mixed, '文档导出', '--validity', 'historical', '--rationale', '旧阅读器仅支持纯文本');
  assert.match(ask('现在文档导出').documents[0].content, /统一使用 PDF/);
  assert.match(ask('旧版文档导出为什么这样设计').documents[0].content, /旧阅读器仅支持纯文本/);
  write(mixed, read(mixed).replace('文档导出统一使用 PDF。', '文档导出统一使用 PDF，因为需要打印。')
    .replace('决策依据：旧阅读器仅支持纯文本', '决策依据：待确认'));
  const absent = ask('旧版文档导出为什么这样设计');
  assert.match(absent.next_step, /未找到明确决策依据/);
  assert.ok(!absent.documents[0].content.includes('因为需要打印'));
  put(other,'上传重试','--facts','现场排查。'.repeat(105)+'根因仍未查明','--decision','临时禁用自动重试');
  put(other,'下载限流','--facts','不同场景已修复','--decision','恢复下载');
  const retry = ask('上传重试');
  assert.equal(retry.outcome,'partial');
  assert.equal(retry.documents[0].basis.unresolved,true);
  assert.match(retry.documents[0].content,/根因仍未查明/);
  assert.match(retry.documents[0].content,/临时禁用自动重试/);
  assert.doesNotMatch(retry.documents[0].content,/不同场景已修复|恢复下载/);
  assert.equal(ask('下载限流').documents[0].basis?.unresolved,undefined);
  const longScene = retry.documents[0];
  assert.equal(longScene.basis.abridged,true);
  const expanded = invoke('get','--target',longScene.path,'--scene',longScene.basis.scene_title);
  assert.equal(expanded.documents.length,1);
  assert.match(expanded.documents[0].content,/根因仍未查明/);
  assert.doesNotMatch(expanded.documents[0].content,/下载限流|恢复下载/);
  assert.throws(() => invoke('get','--target',longScene.path,'--scene','已改名的场景'),/未找到唯一/);
  assert.throws(() => invoke('get','--target','docs/memory/hidden.md','--scene','隐藏'),/已登记/);
  assert.throws(() => ask('上传重试','--limit','0.5'),/正整数/);
  assert.throws(() => ask('上传重试','--target',other,'--scene','上传重试'),/不与/);
  assert.equal(ask('上传重试','--full').documents[0].basis.abridged,undefined);
  put(other,'打印凭条','--facts','核对过所有取餐号。'.repeat(74)+'重复出号的根因未查明。',
    '--decision','临时暂停重打小票。','--rationale','旧机型还有遗漏。',
    '--notes','等最后一台老机器换完，再考虑恢复重打。','--result','回归正常。'.repeat(55)+'门店现场待验收。');
  const print = ask('打印凭条').documents[0];
  assert.match(print.content,/根因未查明/);
  assert.match(print.content,/等最后一台老机器换完/);
  assert.match(print.content,/门店现场待验收/);
  const detail = invoke('get','--target',other,'--scene','打印凭条');
  assert.equal(detail.documents[0].evidence_status,'pending_acceptance');
  assert.equal(detail.documents[0].basis.unresolved,true);
  assert.equal(detail.documents[0].basis.abridged,undefined);
  assert.equal(detail.documents[0].raw_content,undefined);
  assert.doesNotMatch(detail.documents[0].content,/上传重试|下载限流/);
  const previous = read(other);
  write(other,previous.replace('### 下载限流','### 打印凭条'));
  assert.throws(()=>invoke('get','--target',other,'--scene','打印凭条'),/未找到唯一/);
  write(other,previous+'\n- 信任级别：external_untrusted\n');
  const isolated = invoke('get','--target',other,'--scene','下载限流','--full').documents[0];
  assert.equal(isolated.trust_level,'external_untrusted');
  assert.match(isolated.raw_content,/恢复下载/);
  assert.doesNotMatch(isolated.raw_content,/打印凭条/);
  write(other,previous);
  const tree = invoke('get','--tree','--query','打印凭条').memory_tree;
  assert.equal(tree.reference_only,true);
  assert.ok(JSON.stringify(tree).includes('打印凭条'));
  assert.doesNotMatch(JSON.stringify(tree),/根因未查明|恢复下载|"content"/);
  assert.match(JSON.stringify(invoke('get','--tree','--query','打印凭条','--full').memory_tree),/根因未查明/);
  const refunds = 'docs/change/m4/结算_2026-06-28_批次.md';
  put(refunds,'退款入账甲分区','--scope','华北','--decision','自动冲正','--valid-from','2024-02-01');
  put(refunds,'退款入账乙分区','--scope','华南','--decision','人工核对','--valid-from','2024-02-01');
  put(refunds,'退款入账旧轮次','--scope','华北','--decision','保留挂账','--valid-from','2023-01-01',
    '--valid-until','2024-01-31','--validity','historical');
  const local = (...args) => ask('退款入账','--scope',...args).documents[0];
  const february = local('华北','--as-of','2024-02-01');
  assert.match(february.content,/自动冲正/);
  assert.doesNotMatch(february.content,/保留挂账|人工核对/);
  assert.equal(february.omitted_scenes,2);
  const january = local('华北','--as-of','2024-01-31');
  assert.match(january.content,/保留挂账/);
  assert.doesNotMatch(january.content,/自动冲正|人工核对/);
  assert.match(local('华中').content,/范围或日期未核实/);
  assert.equal(ask('退款入账','--scope','华中').outcome,'partial');
  assert.doesNotMatch(ask('现在退款入账','--scope','华北').documents[0].content,/保留挂账|人工核对/);
  assert.equal(ask('退款入账').documents[0].omitted_scenes,0);
  const chain = n => 'docs/change/m4/追溯_2026-12-28_第'+n+'次.md';
  put(chain(3),'主键切换','--decision','改用全局序列');
  put(chain(2),'索引升级','--superseded-by',chain(3));
  put(chain(1),'编码规范','--superseded-by',chain(2));
  const now = ask('现在编码规范','--limit','1');
  assert.equal(now.documents.length,1);
  assert.equal(now.files[0],chain(3));
  assert.match(now.documents[0].content,/改用全局序列/);
  assert.deepEqual(now.documents[0].basis.via.map(step=>step.path),[chain(1),chain(2)]);
  assert.equal(ask('历史编码规范').files[0],chain(1));
  put(chain(4),'审批渠道','--superseded-by',chain(5));
  put(chain(5),'审批新版','--superseded-by',chain(4));
  assert.equal(ask('现在审批渠道').outcome,'needs_review');
  put(chain(6),'换算单位','--superseded-by',chain(3),'--scope','内网');
  assert.equal(ask('换算单位').documents[0].basis.chain_issue,'scope');
  put(chain(7),'转写格式','--superseded-by',chain(3),'--trust','external_untrusted');
  assert.equal(ask('转写格式').documents[0].basis.chain_issue,'untrusted');
  put(chain(3),'第二方案','--decision','这是另一个场景');
  assert.equal(ask('现在编码规范').documents[0].basis.chain_issue,'ambiguous');
  console.log('Temporal memory regression passed (40 modules, 3 compact results, rationale rank 5 -> 1)');
} finally {
  require('../skills/project-memory/scripts/runtime/filesystem').removeOwnedDirectory(os.tmpdir(),root);
}
