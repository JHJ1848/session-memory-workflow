'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {prepare, current, legacy} = require('../scripts/state_directory');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-dir-中文 项目-'));
const old = path.join(root, '.agents', legacy);
const dest = path.join(root, '.agents', current);
const write = (base, file, data) => {
  fs.mkdirSync(path.dirname(path.join(base, file)), {recursive:true});
  fs.writeFileSync(path.join(base, file), JSON.stringify(data));
};
const read = (base, file) => JSON.parse(fs.readFileSync(path.join(base, file), 'utf8'));
const cli = path.resolve(__dirname, '../skills/project-memory/scripts/project-memory.js');
const memory = cmd => JSON.parse(execFileSync(process.execPath, [cli, cmd, '--project-root', root]));
try {
  assert.equal(memory('inspect').state_directory.action, 'create');
  assert.deepEqual(fs.readdirSync(root), []);
  assert.equal(memory('init').state_directory.action, 'create');
  assert.deepEqual(fs.readdirSync(dest), []);
  fs.renameSync(dest, old);
  write(old, 'todo.json', {items:[{id:'one', status:'done'}]});
  assert.equal(memory('get').state_directory.action, 'migrate');
  assert.ok(!fs.existsSync(dest));
  assert.equal(prepare(root,true).action, 'migrate');
  assert.ok(!fs.existsSync(old));
  write(old, 'todo.json', {items:[{id:'one', status:'pending'}, {id:'two'}]});
  write(old, 'dispatch/task.json', {id:'two'});
  write(dest, 'sessions.json', {schema_version:5,vendors:{codex:{main_thread_id:'A',modules:{a:{session_id:'x'}}}}});
  write(old, 'sessions.json', {schema_version:5,vendors:{
    codex:{main_thread_id:'B',modules:{a:{session_id:'old'},b:{session_id:'y'}},
      sessions:[{session_id:'B',is_main:true},{session_id:'old',module_key:'a'},{session_id:'y',module_key:'b'}]},
    antigravity:{main_thread_id:'C'}
  }});
  write(old, 'sessions.json.lock', {});
  assert.throws(()=>prepare(root,true), /状态锁/);
  assert.ok(fs.existsSync(old));
  fs.unlinkSync(path.join(old, 'sessions.json.lock'));
  assert.equal(prepare(root).action, 'merge');
  const result = prepare(root,true);
  assert.deepEqual(result.conflicts.sort(), ['sessions.json','todo.json']);
  assert.deepEqual(read(dest, 'todo.json').items, [{id:'one',status:'done'},{id:'two'}]);
  assert.equal(read(dest, 'dispatch/task.json').id, 'two');
  const {codex,antigravity} = read(dest, 'sessions.json').vendors;
  assert.equal(codex.main_thread_id,'A');
  assert.equal(antigravity.main_thread_id,'C');
  assert.equal(codex.modules.a.session_id,'x');
  assert.equal(codex.modules.b.session_id,'y');
  assert.deepEqual(codex.sessions.map(row=>row.session_id),['y']);
  assert.equal(read(path.join(root,result.backup,legacy),'todo.json').items[0].status,'pending');
  assert.equal(read(path.join(root,result.backup,current),'todo.json').items.length,1);
  assert.ok(!fs.existsSync(old));
  assert.equal(prepare(root,true).action,'ready');
  assert.ok(!fs.existsSync(path.join(root,'todo.json')));
  console.log('Directory preview, creation, migration, conflict backup and repeat passed');
} finally {
  fs.rmSync(root,{recursive:true,force:true});
}
