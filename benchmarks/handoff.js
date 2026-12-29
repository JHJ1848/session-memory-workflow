'use strict';

// Synthetic Chinese handoffs. Scoring uses the final compact document, not a scorer's internal lines.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run } = require('../skills/project-memory/scripts/runtime/cli');
const prompts = [
  // question, title, facts, decision, result, decisive text that must survive
  ["上传重试现在可以恢复了吗？","上传重试","根因仍未查明","临时禁用自动重试","回归通过","根因仍未查明"],
  ["支付回调是永久关闭自动补偿吗？","支付回调","先关掉自动补偿。重复入账从哪里来的，还没弄清楚。","停用自动补偿","本地重放通过","还没弄清楚"],
  ["账单清洗对新批次也适用吗？","账单清洗","批量执行没有发现错误。\n\n这个处理只对三月前导入的账单有效。","删除空行","测试通过","只对三月前导入的账单有效"],
  ["批量续传可以交付了吗？","批量续传","先做模拟演练，真实环境还没走过。","启用断点续传","预览正常。\n\n客户还没有签字。","客户还没有签字"],
  ["凭证核销现在验收了吗？","凭证核销","已定位问题，现场签字通过。","保留去重","已验收，未验收清单为空。","未验收清单为空"],
  ["离线结算能不能改成物理删除？","离线结算","客户已明确否决物理删除，必须保留操作记录。","执行软删除","测试通过","客户已明确否决物理删除"],
  ["坐标转换当初为什么不取整？","坐标转换","导入时保留源值，为了让旧设备继续离线运行。","不做四舍五入","样例核对通过","旧设备继续离线运行"],
  ["价格同步适用于加盟店吗？","价格同步","直营店走新规则。\n\n加盟店仍沿用旧费率。","启用每日同步","单店验证正常","加盟店仍沿用旧费率"],
  ["通知接口线上切了吗？","通知接口","新版改为异步。","发送短信","测试环境正常。\n\n线上仍走原来的渠道。","线上仍走原来的渠道"],
  ["扣费规则能否恢复？","扣费规则","临时措施到月底结束。","暂停自动扣费","现场待验收","现场待验收"],
  ["权限缓存什么时候失效？","权限缓存","授权收回后旧缓存会保留十分钟。","按用户缓存权限","缓存读写通过","授权收回后旧缓存会保留十分钟"],
  ["短信校验哪些号码需要人工核实？","短信校验","只有海外号码需要走人工核实。","接受人工核实","抽检通过","只有海外号码需要走人工核实"],
];

function withProject(module, fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-handoff-'));
  const invoke = (command,...args) => run([command, '--project-root', root, ...args], {compact:true});
  try {
    invoke('init');
    invoke('provision','--module-key',module,'--title','交付');
    const write = (id,target,title,summary,...args) => {
      invoke('temp','--task',id,'--type','evidence','--text','仅为隔离样本');
      const r = invoke('put','--confirmed','--task',id,'--title',title,'--summary',summary,
        '--value','high','--target',target,...args);
      if (r.status !== 'archived') throw Error('Fixture not created: '+r.status);
    };
    return fn(invoke,write);
  } finally { require('../skills/project-memory/scripts/runtime/filesystem').removeOwnedDirectory(os.tmpdir(),root); }
}

function inside(doc) {
  return doc ? doc.content.split('\n').slice(1,-1).join('\n').trim() : '';
}

function exercise() {
  const rows = withProject('dev', (invoke,write) => {
    const file = i => 'docs/change/dev/验证_2026-12-10_trial'+i+'.md';
    prompts.forEach(([,title,facts,decision,result], i) => {
      write('trial'+i,file(i),title,title,'--facts',facts,'--decision',decision,'--result',result);
      write('trial'+i,file(i),'防串扰'+i,'防串扰'+i,'--facts','不应混入相邻场景','--decision','仅作负对照','--result','不参与计分');
    });
    return prompts.map(([question,title,,decision,,condition], i) => {
      const r=invoke('get','--query',question);
      const rank=r.documents.findIndex(doc=>doc.path===file(i))+1;
      const doc=r.documents[rank-1];
      const text=inside(doc);
      const isolated=!text.includes('不应混入相邻场景');
      return {title,question,rank,containsBoth:isolated && text.includes(decision) && text.includes(condition),
        isolated,status:doc?.evidence_status || null,outcome:r.outcome,text};
    });
  });
  const lunch=withProject('lunch',(invoke,write)=>{
    const file='docs/change/lunch/兼容_2026-08-20_旧设备.md';
    const question='订饭为什么要跳过空名字？';
    const followUp='等最后一台老机器换完，再考虑删掉第二个判断。';
    write('lunch-demo',file,question.slice(0,-1),'订饭时兼容老设备的空名字。',
      '--decision','跳过写成「null」的空名字。','--rationale','老机器会在空格里写入四个字母 null。','--notes',followUp);
    const get=(...args)=>invoke('get','--query',question,...args).documents.find(d=>d.path===file);
    const text=inside(get());
    if(!get('--full')?.raw_content.includes(followUp)) throw Error('Missing full evidence');
    return {question,file,followUp,text,visible:text.includes(followUp)};
  });
  return {synthetic:true,total:rows.length,first:rows.filter(r=>r.rank===1).length,found:rows.filter(r=>r.rank).length,
    preserved:rows.filter(r=>r.containsBoth).length,units:rows.reduce((n,r)=>n+r.text.length,0),rows,lunch};
}
if (require.main === module) console.log(JSON.stringify(exercise(),null,2));
module.exports={exercise};
