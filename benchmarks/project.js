'use strict';

// Synthetic project. Exercise actual Markdown writes and compact reads without a host or model.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { run } = require('../skills/project-memory/scripts/runtime/cli');
const cli = path.resolve(__dirname, '../skills/project-memory/scripts/project-memory.js');

// Simulate a replacement using only synthetic host metadata inside the fixture.
function replaceExecutor(root) {
  const { randomUUID } = require('node:crypto');
  const home = path.join(root, 'mock-host');
  const dir = path.join(home, 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(home, 'plan.json');
  fs.writeFileSync(file, JSON.stringify({directions:[
    { key:'dev', title:'开发', modules:['m8'], write:['src/upload'] }
  ]}));
  const script = path.resolve(__dirname, '../scripts/directions.js');
  const call = (op,...args) => JSON.parse(execFileSync(process.execPath,
    [script, op, '--workspace', root, '--vendor', 'codex', ...args],
    { encoding:'utf8', env:{...process.env, CODEX_HOME:home} }));
  call('plan','--file',file,'--apply','--revision','0');
  function assign(op, id, revision, ...extra) {
    const transcript = path.join(dir, id + '.jsonl');
    fs.writeFileSync(transcript, JSON.stringify({ type:'session_meta', payload:{
      cwd:root, session_id:id, thread_source:'user' } }) + '\n');
    call(op,'--direction','dev','--role','executor','--session',id,'--transcript',transcript,
      '--apply','--revision',revision,...extra);
  }
  const previous = randomUUID(), next = randomUUID();
  assign('bind', previous, '1');
  assign('replace', next, '2', '--expected', previous);
  return !call('list','--session',previous).directions.length &&
    call('list','--session',next).directions[0]?.modules.includes('m8');
}

function exercise() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-evidence-'));
  const results = [];
  const invoke = (cmd, ...args) => run([cmd, '--project-root', root, ...args], {compact:true});
  const put = (key, title, ...args) => {
    const receipt = invoke('put', '--task', 'sample', '--target', 'docs/change/' + key + '/兼容_2025-03-01_校验.md',
      '--title', title, '--summary', title, '--value', 'high', '--confirmed', ...args);
    if (receipt.status !== 'archived') throw Error(receipt.status);
  };
  const query = (label, question, verify, ...args) => {
    // Each query uses a fresh process, so no previous answer can carry over.
    const data = JSON.parse(execFileSync(process.execPath, [cli, 'get', '--project-root', root,
      '--query', question, ...args], {encoding: 'utf8'}));
    const text = data.documents.map(doc => doc.content).join('\n');
    results.push({ label, outcome: data.outcome, documents: data.documents.length,
      passed: Boolean(verify(text, data)) });
  };
  try {
    invoke('init', '--product', '离线采集系统支持本地预览。上传仍需核验登记信息。');
    invoke('temp', '--task', 'sample', '--type', 'evidence', '--text', '隔离评测数据');
    for (let i = 0; i < 40; i++) {
      invoke('provision', '--module-key', 'm' + i, '--title', '业务模块' + i);
      if (i < 4) fs.writeFileSync(path.join(root, 'docs/memory/m' + i + '.md'), '# 现行约定\n字段注册要求统一映射。\n');
    }
    fs.writeFileSync(path.join(root, 'docs/memory/m5.md'), '# 设备清单\n旧终端不支持新字典。\n');
    put('m4', '字段注册', '--decision', '兼容旧格式', '--rationale', '离线终端缺少列标识',
      '--validity', 'historical', '--valid-from','2024-01-01','--valid-until','2024-12-31',
      '--scope', '内网', '--related', 'docs/memory/m5.md');
    put('m6', '注销账户', '--decision', '用户否决物理删除，保留停用。',
      '--rationale', '审计需要保留历史操作人。');
    put('m7', '上传重试', '--decision', '临时禁用自动重试', '--facts', '根因仍未查明',
      '--notes', '查明重复提交来源后再恢复。');
    put('m8', '凭证校验', '--result', '预览通过，上传待验收');
    put('m9', '设备校验', '--decision', '旧终端登记用设备号，后改为列标识兼容方案。', '--superseded-by', 'docs/change/m4/兼容_2025-03-01_校验.md');

    query('现行口径', '现在字段注册怎么做？', (s,r) => s.includes('统一映射') && !s.includes('兼容旧格式') && r.documents[0].evidence_status === 'active');
    query('历史兼容与跨模块依据', '旧版字段注册为什么这样设计？', (s,r) =>
      s.includes('离线终端缺少列标识') && s.includes('旧终端不支持新字典') &&
      r.documents.some(d => d.evidence_status === 'reference_only'));
    query('适用时间', '截至2024-12-31字段注册', (_,r) =>
      r.documents[0]?.basis?.period === 'within' && r.documents[0]?.basis?.scope_match === 'exact', '--scope','内网');
    query('超出适用期', '字段注册', (_,r) => r.outcome === 'partial' &&
      r.evidence_basis.gaps.some(g => g.includes('日期')), '--as-of', '2025-01-01');
    query('用户否决', '注销账户为什么不能物理删除？', s => s.includes('用户否决物理删除') && s.includes('历史操作人'));
    const caveat = '根因仍未查明';
    const full = invoke('get', '--query', '上传重试', '--full', '--limit', '3');
    const proof = full.documents.find(d => d.raw_content.includes(caveat));
    if (!proof) throw Error('Invalid fixture: source evidence missing from full retrieval.');
    let diagnostic;
    query('临时处理与根因', '上传重试', (s,r) => {
      const doc = r.documents.find(d => d.path === proof.path);
      diagnostic = { fullHasCaveat: true, sameDocument: !!doc,
        includesAction: !!doc?.content.includes('临时禁用自动重试'), includesCaveat: !!doc?.content.includes(caveat) };
      return diagnostic.includesAction && diagnostic.includesCaveat;
    });
    query('预览通过与现场验收', '凭证校验', (s,r) => s.includes('上传待验收') &&
      r.documents[0].evidence_status === 'pending_acceptance');
    query('旧决定已替代', '设备校验', (_,r) => r.documents[0]?.evidence_status === 'superseded'
      && r.documents.some(d => d.path.includes('/m4/')));
    query('缺少依据', '火星航线报价', (_,r) => r.outcome === 'no_match' && !r.documents.length);
    const changed = replaceExecutor(root);
    query('角色换代后读取待办', '凭证校验', (s,r) => changed && s.includes('上传待验收')
      && r.documents[0]?.evidence_status === 'pending_acceptance');
    const navigation = {};
    for (const variant of ['compact','full']) {
      const data = invoke('get','--tree','--query','业务模块',...(variant === 'full' ? ['--full'] : []));
      const children = data.memory_tree.children;
      navigation[variant] = { branches:children.length, topics:new Set(children.filter(x=>x.kind==='topic').map(x=>x.path)).size,
        utf8:Buffer.byteLength(JSON.stringify(data,null,2)), includesBody:JSON.stringify(data).includes('字段注册要求统一映射') };
    }
    put('m10','退款入账甲分区','--scope','华北','--decision','自动冲正','--valid-from','2024-02-01');
    put('m10','退款入账乙分区','--scope','华南','--decision','人工核对','--valid-from','2024-02-01');
    put('m10','退款入账旧轮次','--scope','华北','--decision','保留挂账','--valid-from','2023-01-01',
      '--valid-until','2024-01-31','--validity','historical');
    const scope = [
      ['华北','2024-02-03','自动冲正'], ['华北','2023-11-11','保留挂账'], ['华南','2024-02-03','人工核对'],
      ['华中','2024-02-03',null], ['华北','2018-01-01',null],
    ].map(([region,date,expected])=>{
      const data = invoke('get','--query','退款入账','--scope',region,'--as-of',date);
      const text = data.documents.map(doc=>doc.content).join('\n');
      const actions = ['保留挂账','自动冲正','人工核对'].filter(s=>text.includes(s));
      const passed = expected ? actions.length===1 && actions[0]===expected
        : data.outcome==='partial' && text.includes('仅供定位');
      return {region,date,expected,outcome:data.outcome,passed};
    });
    return { synthetic: true, modules:40, checks:results, diagnostic, navigation, scope };
  } finally {
    require('../skills/project-memory/scripts/runtime/filesystem').removeOwnedDirectory(os.tmpdir(),root);
  }
}
if (require.main === module) console.log(JSON.stringify(exercise(), null, 2));
module.exports = { exercise };
