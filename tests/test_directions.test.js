'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { run, main } = require('../scripts/directions');

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-directions-'));
  t.after(() => require('../skills/project-memory/scripts/runtime/filesystem').removeOwnedDirectory(os.tmpdir(),tmp));
  const workspace = path.join(tmp, 'project');
  fs.mkdirSync(workspace);
  const home = path.join(tmp, 'codex');
  fs.mkdirSync(path.join(home, 'sessions'), { recursive: true });
  const prior = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  t.after(() => { if (prior) process.env.CODEX_HOME = prior; else delete process.env.CODEX_HOME; });
  const file = path.join(tmp, 'plan.json');
  const directions = [
    { key: 'import', title: '导入', modules: ['schema', 'upload'], write: ['src/import'] },
    { key: 'check', title: '校验', modules: ['schema'], write: ['src/check'] }
  ];
  fs.writeFileSync(file, JSON.stringify({ directions }));
  function call(action, args = {}) { return run(action, { workspace, vendor: 'codex', ...args }); }
  function apply(action, args) {
    const preview = call(action, args);
    return call(action, { ...args, apply: true, revision: String(preview.revision) });
  }
  function session(overrides) {
    const id = randomUUID();
    const transcript = path.join(home, 'sessions', id + '.jsonl');
    const payload = { session_id: id, thread_source: 'user', cwd: workspace, ...overrides };
    fs.writeFileSync(transcript, JSON.stringify({ type: 'session_meta', payload }) + '\n');
    return { session: id, transcript };
  }
  return { workspace, tmp, file, directions, call, apply, session };
}

test('shared files require one declared writer and redirects reach the current review pair', t => {
  const {workspace,file,directions,session,apply,call} = fixture(t);
  directions[1].write.push('src/import/shared');
  fs.writeFileSync(file,JSON.stringify({directions}));
  apply('plan',{file});
  const e = session();
  apply('bind',{...e,direction:'import',role:'executor'});
  apply('bind',{...session(),direction:'import',role:'director'});
  const job = {session:e.session,path:['src/import/shared/config.js'],'task-path':['src/import']};
  assert.throws(()=>call('check',job),/shared path/);
  assert.throws(()=>call('check',{...job,owner:'check'}),/shared path/);
  assert.throws(()=>call('check',{...job,owner:'import'}),/shared path/);
  const other = session();
  apply('bind',{...other,direction:'check',role:'executor'});
  const prefix='src/import/shared';
  const configure = (...writers) => {
    fs.writeFileSync(file,JSON.stringify({directions,shared_writers:writers.map(direction=>({path:prefix,direction}))}));
    return String(apply('plan',{file}).revision);
  };
  assert.throws(()=>configure('import','check'),/overlapping/);
  assert.throws(()=>configure('missing'),/shared writer/);
  const revision=configure('import');
  assert.throws(()=>call('check',{...job,owner:'import'}),/revision/);
  assert.deepEqual(call('check',{...job,revision}).shared,['check']);
  const args = ['check','--workspace',workspace,'--vendor','codex','--session',e.session,'--revision',revision,
    '--task-path','src/import','--path','src/import/shared/config.js'];
  assert.equal(main(args).allowed,true);
  assert.throws(()=>main([...args,'--path','src/import']),/below target/);
  assert.throws(()=>call('check',{...job,session:other.session,revision,owner:'check'}),/assigned/);
  const next=configure('check');
  assert.throws(()=>call('check',{...job,revision}),/revision/);
  assert.throws(()=>call('check',{...job,revision:next}),/assigned/);
  assert.equal(call('check',{...job,session:other.session,revision:next}).allowed,true);
  for (const event of ['redirect','handoff']) assert.equal(call('review',{session:e.session,event}).wake,true);
});

test('preview has no side effects, module lookup is many-to-many, no legacy migration', t => {
  const { workspace, file, directions, call, apply } = fixture(t);
  const modern = path.join(workspace, '.agents/session-memory-workflow');
  const args = ['plan', '--vendor', 'codex', '--workspace', workspace, '--file', file];
  assert.equal(main(args).revision, 0);
  assert.equal(fs.existsSync(modern), false);
  assert.equal(main([...args, '--apply', '--revision', '0']).revision, 1);
  assert.equal(call('list', { module: 'schema' }).directions.length, 2);
  const brief = call('list', { overview: true });
  assert.equal(brief.modules, 2);
  assert.equal(brief.product.status, 'missing');
  assert.equal(brief.directions[0].executor, false);
  assert.deepEqual(call('list', { vendor: 'antigravity' }).directions, []);
  assert.throws(() => main([...args, '--apply', '--revision', '0']), /revision/);
  assert.equal(apply('plan', { file }).changed, false);
  assert.deepEqual(fs.readdirSync(modern), ['directions.codex.json']);
  fs.writeFileSync(file, JSON.stringify({ directions: [{ ...directions[0], executor: {} }] }));
  assert.throws(() => apply('plan', { file }), /invalid/);
  assert.throws(() => main([...args, '--force']), /Unknown option/);
});

test('legacy-only projects keep their original reader and dual directories surface a warning', t => {
  for (const relative of ['.agents/task-loop', '.codex/task-loop']) {
    const { workspace, file, call, apply } = fixture(t);
    const old = path.join(workspace, relative);
    const modern = path.join(workspace, '.agents/session-memory-workflow');
    fs.mkdirSync(old, { recursive: true });
    fs.writeFileSync(path.join(old, 'sessions.json'), 'legacy unchanged');
    assert.equal(call('plan', { file }).blocked, true);
    assert.ok(call('list').warning.includes(relative));
    assert.throws(() => apply('plan', { file }), /合并/);
    assert.equal(fs.existsSync(modern), false);
    fs.mkdirSync(modern, { recursive: true });
    assert.match(apply('plan', { file }).warning, /并存/);
    assert.equal(fs.readFileSync(path.join(old, 'sessions.json'), 'utf8'), 'legacy unchanged');
  }
});

test('formal top-level project metadata, independent roles, scoped writes and checked replacement', t => {
  const { workspace, tmp, file, directions, call, apply, session } = fixture(t);
  apply('plan', { file });
  const executor = { direction: 'import', role: 'executor', ...session() };
  const director = { direction: 'import', role: 'director', ...session() };
  for (const spoof of [session({ thread_source: 'subagent' }), session({ cwd: tmp }),
    session({ parent_thread_id: randomUUID() }), { session: randomUUID() }, { session: 'clientThreadId' }]) {
    assert.throws(() => apply('bind', { ...executor, ...spoof }), /unverified|formal/);
  }
  apply('bind', executor);
  assert.equal(apply('bind', executor).changed, false);
  assert.throws(() => apply('bind', { ...executor, role: 'director' }), /reused/);
  const task = { session: executor.session, path: ['src/import/a/file.js'], 'task-path': ['src/import/a'] };
  assert.equal(call('check', task).review_available, false);
  assert.throws(() => call('review', {session: executor.session, event:'risk'}), /unverified/);
  apply('bind', director);
  const event = { session: executor.session, event: 'risk' };
  assert.equal(call('review', { ...event, event: 'progress' }).wake, false);
  assert.deepEqual(call('review', event).director, { session_id: director.session, id_kind: 'threadId' });
  assert.throws(() => call('review', { ...event, session: director.session }), /unverified/);
  assert.equal(call('check', task).allowed, true);
  assert.throws(() => call('check', { ...task, session: director.session }), /read-only/);
  for (const bad of ['src/import/ab', 'src/import/a/../../private', 'src/import/a/file:alt', 'C:/absolute']) {
    assert.throws(() => call('check', { ...task, path: [...task.path, bad] }), /invalid|outside/);
  }
  assert.throws(() => call('check', { ...task, 'task-path': ['src'], path: ['src/import-evil/a'] }), /outside/);
  fs.mkdirSync(path.join(workspace, 'src/import'), { recursive: true });
  fs.symlinkSync(tmp, path.join(workspace, 'src/import/a'), 'junction');
  assert.throws(() => call('check', task), /link/);
  const next = { ...executor, ...session() };
  assert.throws(() => apply('bind', next), /replace/);
  assert.throws(() => apply('replace', { ...next, expected: director.session }), /mismatch/);
  apply('replace', { ...next, expected: executor.session });
  assert.equal(call('list', { session: executor.session }).directions.length, 0);
  fs.writeFileSync(file, JSON.stringify({ directions: [{ ...directions[0], title: '新标题' }] }));
  const state = apply('plan', { file });
  assert.equal(state.directions.length, 2);
  assert.equal(state.directions[0].director.session_id, director.session);
  assert.equal(state.directions[0].executor.session_id, next.session);
});

test('vendor-specific native metadata isolates the same UUID across host partitions', t => {
  const { workspace, tmp, file, call, apply } = fixture(t);
  const session = randomUUID();
  const role = { direction: 'import', role: 'executor', session };
  const service = require('../scripts/providers/agy_conversation_service');
  const original = service.getConversationSync;
  t.after(() => { service.getConversationSync = original; });
  const metadata = { nestingDepth: 1, workspacePath: workspace };
  service.getConversationSync = id => ({ ok: true, conversation: { id, metadata } });
  apply('plan', { file, vendor: 'antigravity' });
  assert.throws(() => apply('bind', { ...role, vendor: 'antigravity' }), /top-level/);
  metadata.nestingDepth = 0;
  apply('bind', { ...role, vendor: 'antigravity' });
  const config = path.join(tmp, 'claude');
  const project = path.join(config, 'projects', workspace.replace(/[^A-Za-z0-9-]/g, '-'));
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, session + '.jsonl'),
    JSON.stringify({ sessionId: session, cwd: workspace, isSidechain: false }) + '\n');
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  t.after(() => { if (before) process.env.CLAUDE_CONFIG_DIR = before; else delete process.env.CLAUDE_CONFIG_DIR; });
  apply('plan', { file, vendor: 'claude' });
  apply('bind', { ...role, vendor: 'claude' });
  for (const [vendor, kind] of [['antigravity', 'conversationId'], ['claude', 'sessionId']]) {
    assert.equal(call('list', { vendor, session }).directions[0].executor.id_kind, kind);
  }
  assert.deepEqual(call('list', { session }).directions, []);
});

test('ZCode binds only root sessions from its read-only registry', t => {
  let DatabaseSync;
  try { ({ DatabaseSync } = require('node:sqlite')); }
  catch { return t.skip('node:sqlite unavailable'); }
  const { workspace, tmp, file, apply } = fixture(t);
  const prior = process.env.ZCODE_DB_PATH;
  process.env.ZCODE_DB_PATH = path.join(tmp, 'zcode.sqlite');
  t.after(() => { if (prior) process.env.ZCODE_DB_PATH = prior; else delete process.env.ZCODE_DB_PATH; });
  const db = new DatabaseSync(process.env.ZCODE_DB_PATH);
  const session = 'sess_' + randomUUID();
  const nested = 'sess_' + randomUUID();
  try {
    db.exec('CREATE TABLE session (id TEXT, parent_id TEXT, directory TEXT, path TEXT)');
    const stmt = db.prepare('INSERT INTO session VALUES (?, ?, ?, NULL)');
    stmt.run(session, null, workspace);
    stmt.run(nested, session, workspace);
  } finally { db.close(); }
  apply('plan', { file, vendor: 'zcode' });
  const role = { direction: 'import', role: 'executor', vendor: 'zcode' };
  assert.throws(() => apply('bind', { ...role, session: nested }), /unverified/);
  assert.equal(apply('bind', { ...role, session }).directions[0].executor.session_id, session);
});

test('legacy init never promotes callers or overwrites prior bindings (JS and Python)', t => {
  const { workspace, tmp } = fixture(t);
  const legacy = path.join(workspace, '.agents/task-loop');
  fs.mkdirSync(legacy, { recursive: true });
  const prior = randomUUID();
  const storage = path.join(legacy, 'sessions.json');
  const env = { ...process.env, CODEX_THREAD_ID: randomUUID(), HOME: tmp, USERPROFILE: tmp, PYTHONDONTWRITEBYTECODE: '1' };
  const prompts = [
    [process.execPath, ['-e', "const {initTaskLoop}=require('./scripts/init_task_loop');console.log(JSON.stringify(initTaskLoop({vendor:'codex',wsRoot:process.argv[1],dryRun:true}).chosen_main_session_id))"]],
    ['python', ['-B', '-c', "import json,sys;from scripts.init_task_loop import init_task_loop;print(json.dumps(init_task_loop({'vendor':'codex','ws_root':sys.argv[1],'dry_run':True})['chosen_main_session_id']))"]]
  ];
  for (const id of [null, prior]) {
    const text = JSON.stringify({ schema_version: 5, vendors: { codex: { main_thread_id: id, modules: {} } } });
    fs.writeFileSync(storage, text);
    for (const [cmd, args] of prompts) {
      const options = { cwd: path.resolve(__dirname, '..'), env, encoding: 'utf8' };
      const result = spawnSync(cmd, [...args, workspace], options);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(JSON.parse(result.stdout), id);
      const script = 'scripts/init_task_loop.' + (cmd === 'python' ? 'py' : 'js');
      const live = spawnSync(cmd, [script, '--vendor', 'codex', '--workspace', workspace, '--current-session', env.CODEX_THREAD_ID], options);
      assert.notEqual(live.status, 0);
      assert.equal(fs.readFileSync(storage, 'utf8'), text);
      assert.equal(fs.existsSync(path.join(workspace, '.agents/session-memory-workflow')), false);
    }
  }
});
