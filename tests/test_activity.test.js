'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { main, render } = require('../scripts/activity');
const { run } = require('../skills/project-memory/scripts/runtime/cli');
const { removeOwnedDirectory } = require('../skills/project-memory/scripts/runtime/filesystem');
const { panel } = require('../scripts/project_panel');
const { createDispatchPacket } = require('../scripts/new_task_loop_dispatch_packet');
const { releaseLease } = require('../scripts/release_task_loop_lease');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-activity-'));
const call = (cmd, ...args) => main([cmd, '--workspace', root, ...args]);
const memory = (cmd, ...args) => run([cmd, '--project-root', root, ...args]);
const report = () => call('report', '--json', '--month', '2025-04');
const text = '帮助项目成员找到长期决定。已支持上传，现场验收未完成。';
try {
  assert.equal(memory('product').status, 'missing');
  assert.deepEqual(call('status').sources, []);
  assert.equal(report().total.accepted, 0);
  assert.throws(() => call('enable'), /用法/);
  assert.deepEqual(fs.readdirSync(root), []);
  const parent = path.join(root,'中文路径 有空格'), child = path.join(parent,'临时证据');
  fs.mkdirSync(child,{recursive:true});
  fs.writeFileSync(path.join(child,'evidence.md'),'fixture');
  fs.writeFileSync(path.join(child,'handwritten.md'),'keep');
  assert.throws(()=>removeOwnedDirectory(root,child),/直接子目录/);
  assert.throws(()=>removeOwnedDirectory(parent,child,['evidence.md']),/保留原件/);
  assert.deepEqual(fs.readdirSync(child).sort(),['evidence.md','handwritten.md']);
  removeOwnedDirectory(parent,child,['evidence.md','handwritten.md']);
  fs.rmdirSync(parent);
  assert.throws(() => memory('init', '--product', 'password=secret'), /凭据/);
  assert.deepEqual(fs.readdirSync(root), []);
  const init = memory('init', '--product', text);
  assert.equal(init.product.summary, text);
  assert.equal(memory('init', '--product', '覆盖').product.summary, text);
  assert.ok(panel(root).includes(text));
  const update = ['--summary', '产品已支持导入。', '--revision', init.product.revision];
  assert.throws(() => memory('product', ...update), /confirmed/);
  assert.equal(memory('product', ...update, '--confirmed').summary, '产品已支持导入。');
  assert.throws(() => memory('product', ...update, '--confirmed'), /版本/);
  const product = path.join(root, 'docs', 'PRODUCT.md');
  fs.writeFileSync(product, '# 自定义需求\n\n保留\n');
  assert.equal(memory('init').product.status, 'manual');
  assert.equal(fs.readFileSync(product, 'utf8'), '# 自定义需求\n\n保留\n');

  const common = ['--module', 'upload', '--direction', 'dev', '--group', 'fix-S-1'];
  const live = ['--task', 'job01', '--mode', 'smw', ...common];
  assert.equal(call('start', ...live).status, 'started');
  assert.equal(call('start', ...live).status, 'unchanged');
  assert.equal(report().open, 1);
  assert.throws(() => call('start', '--task', '../../oops', '--mode', 'smw', ...common));
  const done = ['--task', 'job01', '--result', 'accepted'];
  assert.throws(() => call('finish', ...done), /proof/);
  call('finish', ...done, '--proof', 'test');
  assert.equal(call('finish', ...done, '--proof', 'test').status, 'unchanged');
  assert.throws(() => call('finish', ...done, '--proof', 'user'), /未覆盖/);
  assert.equal(call('report', '--json').total.accepted, 1);
  assert.ok(panel(root).includes('近 30 天'));

  function example(mode, i, end, tokens) {
    return ['--task', mode + i, ...common, '--mode', mode, '--started', '2025-04-04T01:00:00Z',
      '--ended', '2025-04-04T01:' + end + ':00Z', '--result', 'accepted', '--proof', 'review',
      '--reworks', String(i === 2 && mode === 'fresh' ? 1 : 0),
      ...(tokens ? ['--tokens', String(tokens)] : [])];
  }
  for (let i=0; i<3; i++) {
    call('record', ...example('smw', i, '10', 300));
    call('record', ...example('fresh', i, '20', 400));
    call('record', ...example('long', i, '05'));
    if (i === 0) call('record', ...example('subagent', i, '15', 250));
  }
  assert.equal(call('record', ...example('fresh', 1, '20', 400)).status, 'unchanged');
  const extra = (task, ended, result) => call('record', '--task', task, '--direction', 'dev', '--module', 'other',
    '--group', 'fix-S-1', '--mode', 'fresh', '--started', '2025-03-31T13:01:11Z', '--ended', ended, '--result', result);
  extra('outside', '2025-04-01T01:00:00+08:00', 'failed');
  extra('fail', '2025-04-01T08:00:00+08:00', 'failed');
  extra('cancel', '2025-04-12T02:00:00Z', 'cancelled');
  assert.throws(() => extra('bad', '2025-04-31T12:00:00Z', 'failed'));
  const stats = report();
  assert.deepEqual([stats.total.accepted, stats.total.cancelled, stats.total.failed], [10,1,1]);
  assert.equal(stats.total.smw_accepted, 3);
  assert.equal(stats.total.proof.review, 10);
  assert.equal(stats.modules.length, 2);
  assert.equal(stats.directions.length, 1);
  const [fresh, long, sub] = stats.comparisons;
  assert.equal(fresh.time_reduction_pct, 50);
  assert.equal(fresh.token_reduction_pct, 25);
  assert.equal(fresh.first_pass_delta_pp, 33.3);
  assert.equal(long.time_reduction_pct, -100);
  assert.equal(long.token_reduction_pct, null);
  assert.equal(sub.time_reduction_pct, null);
  assert.match(render(stats), /\+50%/);
  const output = call('report', '--month', '2025-04', '--write');
  assert.equal(fs.readFileSync(output, 'utf8'), render(stats));
  fs.writeFileSync(output, 'user');
  assert.throws(() => call('report', '--month', '2025-04', '--write'), /未覆盖/);
  const store = path.join(root, '.agents/session-memory-workflow');
  fs.writeFileSync(path.join(store, 'activity/tasks/task-corrupt.json'), '{');
  assert.equal(report().invalid, 1);
  assert.throws(() => call('disable'), /用法/);
  assert.equal(report().total.accepted, 10);
  assert.throws(() => call('start', ...live), /关闭/);

  // Real put, queue and month boundaries. No separate start or finish required.
  memory('provision','--module-key','upload','--title','数据上传');
  const put = (id,...rest) => memory('put','--task',id,'--target','docs/change/upload/复核_2025-04-13_验收.md',
    '--title',id,'--summary','仅供回归','--value','high','--confirmed',...rest);
  const temp = id => memory('temp','--task',id,'--type','evidence','--text','未公开内容');
  const detail = ['--task-result','accepted','--proof','test','--direction','dev','--reviews','2',
    '--corrections','1','--review_tokens','30','--reuses','3'];
  temp('checked');
  temp('draft-only');
  assert.equal(put('checked',...detail).usage,'delivery');
  assert.equal(put('checked',...detail).status,'duplicate');
  assert.equal(put('draft-only').usage,'archive');
  const current = call('report','--json');
  assert.equal(current.total.accepted,2);
  assert.equal(current.total.timed_n,1);
  assert.equal(current.total.observations.corrections.sum,1);
  assert.deepEqual(current.archives,[{key:'upload',tasks:2}]);
  assert.equal(current.coverage.documented,2);
  assert.equal(current.coverage.with_outcome,1);
  assert.match(render(current),/其余 1 项状态未知/);
  assert.throws(()=>call('start','--task','checked','--mode','smw',...common),/月度交付/);
  const inventory = call('status').storage;
  assert.equal(inventory.managed,2);
  assert.ok(inventory.bytes > Buffer.byteLength('未公开内容')*2);
  assert.equal(inventory.unverified,0);
  assert.equal(report().changes.find(m=>m.key==='upload').files,1);
  const dir = path.join(root,'docs','change');
  const fixtures = ['2025-04-14-v1.md','2025-02-29-wrong.md','upload/2025-04-29_v2.md',
    'upload/2025-05-01-not-this-month.md','2025-03-31-old.md','9998-12-12-future.md'];
  const prior = report().coverage.changes;
  for(const f of fixtures) fs.writeFileSync(path.join(dir,f),'');
  const legacy = report();
  assert.deepEqual(legacy.coverage.changes,{...prior,files:prior.files+2,legacy:prior.legacy+2,undated:prior.undated+1});
  assert.equal(legacy.changes.find(m=>m.key==='unknown').files,1);
  assert.equal(legacy.changes.find(m=>m.key==='upload').files,2);
  assert.equal(legacy.total.accepted,10);
  assert.equal(call('report','--json','--month','9998-12').coverage.changes.files,0);
  const history = path.join(root,'.agents/project-memory/usage');
  const month = path.join(history, fs.readdirSync(history)[0]);
  assert.doesNotMatch(fs.readFileSync(month,'utf8'),/未公开内容|draft-only|checked/);
  const item = {id:'t2', status:'done',module_key:'upload',completed_at:'2025-05-01T02:00:00+08:00'};
  fs.writeFileSync(path.join(store,'todo.json'),JSON.stringify({items:[item,item,
    {id:'blocked',status:'blocked'},{id:'unknown',status:'done'},{...item,id:'smw1'},
    {...item,id:'late',completed_at:'2025-05-01T00:00:00Z'}]}));
  const q = report().queue;
  assert.deepEqual([q.done,q.undated,q.duplicate,q.linked,q.blocked],[1,1,1,1,1]);
  assert.equal(call('report','--json','--month','2025-05').queue.done,1);
  const legacyPath = path.join(root,'.agents/task-loop/todo.json');
  const olderPath = path.join(root,'.codex/task-loop/todo.json');
  for (const f of [legacyPath,olderPath]) fs.mkdirSync(path.dirname(f),{recursive:true});
  fs.writeFileSync(legacyPath,JSON.stringify({items:[
    {id:'t2',state:'done',module:'upload',ended_at:'2025-04-30T18:00:00Z'},
    {...item,id:'t3'},{id:'checked',state:'blocked'},{id:'blocked',state:'ready'}
  ]}));
  fs.writeFileSync(olderPath,'{"items":');
  const merged = call('report','--json');
  assert.equal(merged.queue.blocked,1); // reopened, even when a delivery is on file
  assert.equal(merged.queue.unreadable,1);
  assert.match(render(merged),/仅列出可核实的部分/);
  const overlap = report().queue;
  assert.deepEqual([overlap.done,overlap.conflict,overlap.duplicate],[2,1,3]);
  for (const file of [legacyPath,olderPath,path.join(store,'todo.json')]) fs.writeFileSync(file,'{"items":[]}');

  // Age the isolated fixture. A terminal task can roll, an untouched open draft cannot.
  const oldTime = new Date(Date.now()-70*86400000).toISOString();
  const docs = path.join(root,'.agents/project-memory/temp');
  for(const id of ['checked','draft-only']) {
    const dir = path.join(docs,id);
    const manifest = path.join(dir,'task.json');
    const data = JSON.parse(fs.readFileSync(manifest));
    Object.assign(data,{created_at:oldTime,last_activity_at:oldTime,updated_at:oldTime});
    fs.writeFileSync(manifest,JSON.stringify(data));
    fs.utimesSync(path.join(dir,'evidence.md'),new Date(oldTime),new Date(oldTime));
  }
  const entries = JSON.parse(fs.readFileSync(month));
  for (const r of entries.rows) {
    r.at = oldTime;
    if(r.delivery) Object.assign(r.delivery,{started:oldTime,created:oldTime,ended:oldTime});
  }
  fs.renameSync(month,month+'.original');
  fs.writeFileSync(path.join(history,oldTime.slice(0,7)+'.json'),JSON.stringify(entries));
  fs.writeFileSync(path.join(store,'todo.json'),'{"items":[{"id":"checked","status":"in_progress"}]}');
  assert.equal(memory('rotate').status,'nothing_to_rotate');
  fs.writeFileSync(path.join(store,'todo.json'),'{"items":[]}');
  fs.writeFileSync(olderPath,'{"items":[{"id":"checked","state":"cancelled"}]}');
  assert.equal(memory('rotate').status,'nothing_to_rotate');
  fs.writeFileSync(olderPath,'{"items":[{"id":"checked","state":"in_progress"}]}');
  assert.equal(memory('rotate').status,'nothing_to_rotate');
  fs.writeFileSync(olderPath,'{"items":[]}');
  const before = call('report','--json','--month',oldTime.slice(0,7));
  assert.equal(before.total.accepted,1);
  if(process.platform==='win32'){
    // An invalid older week sorts before the eligible task. Preserve it and
    // still allow at most one successful rotation on a normal put.
    const archive = path.join(docs,'archives');
    const blockedWeek = path.join(archive,'2021-W02');
    fs.mkdirSync(blockedWeek,{recursive:true});
    fs.writeFileSync(path.join(blockedWeek,'manual.txt'),'keep');
    const older = '2021-01-12T08:00:00.000Z';
    const stalled = 'a-stalled';
    const copy = path.join(docs,stalled);
    fs.cpSync(path.join(docs,'checked'),copy,{recursive:true,filter:()=>true});
    const metaPath = path.join(copy,'task.json');
    const task = JSON.parse(fs.readFileSync(metaPath));
    Object.assign(task,{task_id:stalled,created_at:older,last_activity_at:older,updated_at:older});
    fs.writeFileSync(metaPath,JSON.stringify(task));
    fs.utimesSync(path.join(copy,'evidence.md'),new Date(older),new Date(older));
    const hash = require('node:crypto').createHash('sha256').update(stalled).digest('hex');
    const delivery = {...entries.rows.find(r=>r.delivery).delivery,started:older,created:older,ended:older};
    fs.writeFileSync(path.join(history,'2021-01.json'),JSON.stringify({kind:entries.kind,
      rows:[{id:hash,module:delivery.module,at:older,delivery}]}));
    temp('next');
    const saved = put('next');
    assert.equal(saved.retention.rotated,1,JSON.stringify(saved.retention));
    assert.equal(fs.existsSync(path.join(docs,'checked')),false);
    assert.ok(memory('rotate').skipped.some(s=>s.task===stalled && s.reason==='unknown_or_incomplete_archive_bucket'));
    assert.equal(fs.readFileSync(path.join(blockedWeek,'manual.txt'),'utf8'),'keep');
    assert.ok(fs.existsSync(path.join(copy,'evidence.md')));
    // Use the verified ZIP as a fixture to exercise the seven-bucket boundary.
    const week = fs.readdirSync(archive).find(name=>/^\d{4}-W/.test(name) && name!=='2021-W02');
    const from = path.join(archive,week);
    const file = 'project-memory-archive.json';
    for (let i=1;i<=7;i++) {
      const label = '2020-W0'+i;
      const dir = path.join(archive,label);
      const meta = JSON.parse(fs.readFileSync(path.join(from,file)));
      fs.mkdirSync(dir);
      const source = path.join(from,meta.zip.name);
      meta.week=label;
      meta.zip.name='project-memory-'+label+'.zip';
      meta.tasks[0].archived_at=oldTime;
      fs.copyFileSync(source,path.join(dir,meta.zip.name));
      fs.writeFileSync(path.join(dir,file),JSON.stringify(meta));
    }
    const oldest = path.join(archive,'2020-W01');
    const manual = path.join(oldest,'user.txt');
    fs.writeFileSync(manual,'manual');
    assert.equal(memory('cleanup').deleted.length,0);
    assert.equal(fs.readFileSync(manual,'utf8'),'manual');
    fs.unlinkSync(manual);
    assert.equal(memory('cleanup').deleted.length,1);
    assert.equal(fs.existsSync(oldest),false);
    assert.equal(memory('cleanup').deleted.length,0);
  }
  assert.ok(fs.existsSync(path.join(docs,'draft-only/evidence.md')));
  assert.deepEqual(call('report','--json','--month',oldTime.slice(0,7)).total,before.total);

  // Compatibility mode must not silently reopen a closed task or grant broad writes.
  fs.writeFileSync(path.join(store, 'sessions.json'), '{}');
  const queue = path.join(store,'todo.json');
  const dispatch = row => {
    fs.writeFileSync(queue, JSON.stringify({items:[{ id:'one', confirmation:'approved', ...row }]}));
    return createDispatchPacket(root, 'test-queue', 't');
  };
  assert.equal(dispatch({status:'done'}).action,'NOOP');
  assert.equal(dispatch({status:'ready', state:'done'}).action,'INVALID');
  assert.equal(dispatch({state:'ready', allowlist:['*']}).action,'INVALID');
  const prepared = dispatch({status:'ready'});
  const packet = JSON.parse(fs.readFileSync(path.join(root, prepared.packet_path)));
  assert.deepEqual(packet.allowlist, []);
  assert.equal(packet.authorization.change_intent,'read_only');
  assert.equal(packet.authorization.commit_policy,'no_commit');
  releaseLease(path.join(store, 'lease.json'), 'test-queue');
  console.log('Product brief, local activity, matched baselines and queue compatibility passed');
} finally {
  removeOwnedDirectory(os.tmpdir(),root);
}
