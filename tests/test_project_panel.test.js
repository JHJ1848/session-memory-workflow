'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { panel } = require('../scripts/project_panel');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-panel-'));
function put(name, value) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
}
try {
  assert.match(panel(root), /尚未建立主记忆/);
  assert.deepEqual(fs.readdirSync(root), []);
  const queue = '.agents/task-loop/todo.json';
  put(queue, {items: [
    {id:'1', title:'历史条目', status:'done'},
    {id:'2', title:'待处理的任务', status:'pending'},
    {id:'3', title:'阻塞的任务', status:'blocked', blocker:'token=private123'},
  ]});
  const task = '.agents/project-memory/temp/check/path.json';
  const now = new Date().toISOString();
  put(task, {schema:1, kind:'project-memory-path', task_id:'check', created_at:now, updated_at:now,
    nodes:[{id:'n', summary:'确认现场验收结果', parent:null, status:'待确认', evidence:[], conclusion:''}]});
  put('docs/MEMORY.md', '<!-- project-memory:topics:start -->\n- [专题](memory/x.md)\n- [失效](memory/y.md)\n<!-- project-memory:topics:end -->');
  put('docs/memory/x.md', '<!-- project-memory:features:start -->\n- [功能](x/a.md)\n<!-- project-memory:features:end -->');
  put('docs/memory/x/a.md', '正文不应复制');
  const file = panel(root,true);
  const view = fs.readFileSync(file,'utf8');
  assert.match(view,/需要迁移/);
  assert.ok(!fs.existsSync(path.join(root,'.agents/session-memory-workflow')));
  assert.match(view,/确认现场验收结果/);
  assert.match(view,/链接失效/);
  assert.match(view,/\[功能\]\(\.\.\/\.\.\/docs\/memory\/x\/a.md\)/);
  assert.doesNotMatch(view,/历史条目|private123|正文不应复制/);
  assert.ok(view.includes('阻塞的任务') && view.indexOf('阻塞的任务') < view.indexOf('待处理的任务'));
  put(queue, {items:[]});
  put(task, {schema:1, nodes:[]});
  assert.equal(panel(root,true),file);
  assert.match(fs.readFileSync(file,'utf8'),/暂无任务。[\s\S]+排查记录无法读取/);
  fs.writeFileSync(file,'用户文件');
  assert.throws(()=>panel(root,true), /非插件生成/);
  console.log('Project panel passed');
} finally {
  fs.rmSync(root, {recursive:true,force:true});
}
