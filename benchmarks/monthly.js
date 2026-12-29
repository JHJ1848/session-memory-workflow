'use strict';

// Isolated workload for comparing two local source trees. No real task history or timers.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');

function exercise(source = path.join(__dirname,'..'), drafts = 0) {
  assert.ok(Number.isSafeInteger(drafts) && drafts >= 0);
  const runtime = path.join(path.resolve(source),'skills/project-memory/scripts/runtime');
  const { report } = require(path.join(runtime,'activity'));
  const { run } = require(path.join(runtime,'cli'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'smw-month-synthetic-'));
  const call = (cmd,...args) => run([cmd,'--project-root',root,...args]);
  try {
    const dir = path.join(root,'.agents/project-memory/usage');
    fs.mkdirSync(dir,{recursive:true});
    let bytes = 0;
    for (let i=1;i<=12;i++) {
      const ym = '2025-' + String(i).padStart(2,'0');
      const at = ym+'-14T10:30:00.000Z', created = ym+'-14T10:00:00.000Z';
      const rows = Array.from({length:1000},(_,j)=>{
        const module = 'm'+j%40;
        return {id:createHash('sha256').update(ym+'-'+j).digest('hex'),at,module,
          delivery:{schema:1,module,direction:'dev',source:'live',mode:'smw',created,
            started:created,timed:true,ended:at,result:'accepted',proof:'test'}};
      });
      const data = JSON.stringify({kind:'smw-usage-v1',rows},null,2);
      bytes += Buffer.byteLength(data);
      fs.writeFileSync(path.join(dir,ym+'.json'),data);
    }
    call('init');
    call('provision','--module-key','review','--title','Review');
    // A valid old draft has no delivery. The maintenance pass must preserve it.
    if (drafts) {
      const temp = path.join(root,'.agents/project-memory/temp');
      const old = '2025-08-11T00:00:00.000Z';
      call('temp','--task','d0','--type','evidence','--text','sample');
      const original = JSON.parse(fs.readFileSync(path.join(temp,'d0/task.json')));
      for (let i=0;i<drafts;i++) {
        const id = 'd'+i, folder = path.join(temp,id);
        if (i) fs.cpSync(path.join(temp,'d0'),folder,{recursive:true,filter:()=>true});
        fs.writeFileSync(path.join(folder,'task.json'),JSON.stringify({...original,task_id:id,
          created_at:old,updated_at:old,last_activity_at:old}));
        fs.utimesSync(path.join(folder,'evidence.md'),new Date(old),new Date(old));
      }
    }
    const puts = [], reads = [];
    for (let i=0;i<(drafts ? 4 : 5);i++) {
      const id = 'write'+i;
      call('temp','--task',id,'--text','synthetic','--type','evidence');
      const start = performance.now();
      const result = call('put','--task',id,'--confirmed','--target','docs/change/review/Regression_2026-12-29_Note.md',
        '--title',id,'--summary',id,'--value','high','--task-result','accepted','--proof','test');
      puts.push(Math.round(performance.now()-start));
      assert.equal(result.usage,'delivery');
      assert.ok(!result.retention?.warning);
      assert.equal(result.retention.rotated,0);
      assert.equal(result.retention.preserved,drafts);
    }
    for (let i=0;i<7;i++) {
      const start = performance.now();
      const r = report(root,'2025-08');
      reads.push(Math.round(performance.now()-start));
      assert.equal(r.total.accepted,1000);
      assert.equal(r.modules.length,40);
      assert.equal(r.invalid,0);
      assert.equal(r.total.median_ms,1800000);
    }
    return {synthetic:true, history:12000, drafts, bytes, puts, reads};
  } finally { require('../skills/project-memory/scripts/runtime/filesystem').removeOwnedDirectory(os.tmpdir(),root); }
}
if (require.main === module) console.log(JSON.stringify(exercise(process.argv[2],Number(process.argv[3] || 0))));
module.exports = { exercise };
