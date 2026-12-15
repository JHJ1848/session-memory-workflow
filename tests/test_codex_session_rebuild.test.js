const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const rebuild = require('../scripts/rebuild_codex_session');
const stateStore = require('../scripts/task_loop_state');

const OLD = '10000000-0000-4000-8000-000000000001';
const NEW = '20000000-0000-4000-8000-000000000002';
const OTHER = '30000000-0000-4000-8000-000000000003';
const OPERATION = '40000000-0000-4000-8000-000000000004';
const NEXT_OPERATION = '50000000-0000-4000-8000-000000000005';
const ALTERNATE = '60000000-0000-4000-8000-000000000006';
const CLI = path.resolve(__dirname, '../scripts/rebuild_codex_session.js');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));

function fixture(t, moduleKey = 'topic') {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'codex rebuild '));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, '项目 A');
  const dir = path.join(root, '.agents/task-loop');
  const home = path.join(base, 'codex');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(home, 'sessions/2026/11'), { recursive: true });
  const memoryDoc = moduleKey === 'main' ? 'docs/MEMORY.md' : 'docs/memory/topic.md';
  fs.mkdirSync(path.dirname(path.join(root, memoryDoc)), { recursive: true });
  fs.writeFileSync(path.join(root, memoryDoc), '# 既有记忆\n业务正文\n');
  const binding = {
    session_id: OLD, title: moduleKey === 'main' ? '[Main] 项目 A' : '[专题] 原有功能 & 记忆',
    memory_doc: memoryDoc, id_kind: 'threadId', vendor: 'codex', resumable: true,
    lifecycle_status: 'BOUND', is_main: moduleKey === 'main', tags: ['retained'],
    model_config: { model: 'existing-model', thinking: 'xhigh' }, custom: { keep: true }
  };
  const codex = {
    vendor: 'codex', custom_partition: { keep: true },
    main_thread_id: moduleKey === 'main' ? OLD : OTHER,
    modules: { [moduleKey]: binding },
    sessions: [{
      ...binding, memory_doc: undefined, module_key: moduleKey,
      memory_docs: [memoryDoc, 'docs/extra.md'], row_extra: 'keep'
    }]
  };
  const sessions = path.join(dir, 'sessions.json');
  const topics = path.join(dir, 'topics.json');
  const data = {
    schema_version: 5, revision: 4, root_extra: 'keep',
    vendors: { codex, claude: { sessions: [{ session_id: OLD }], arbitrary: true } }
  };
  write(sessions, data);
  write(topics, {
    schema_version: 5, revision: 8, root_extra: 'keep',
    vendors: { codex: { custom_topic_partition: true, topics: moduleKey === 'main' ? [] :
      [{ topic_key: moduleKey, session_id: OLD, custom_topic: 'keep' }] },
    claude: { topics: ['keep'] } }
  });
  const transcript = path.join(home, 'sessions/2026/11/rollout-old.jsonl');
  const meta = { id: OLD, session_id: OLD, thread_source: 'user', cwd: root };
  fs.writeFileSync(transcript, JSON.stringify({ type: 'session_meta', payload: meta }) + '\n');
  const options = {
    workspace: root, module: moduleKey, memoryDoc, oldSessionPath: transcript, codexHome: home,
    expectedOldThreadId: OLD, newThreadId: NEW, idKind: 'threadId', operationId: OPERATION
  };
  return { base, root, dir, sessions, topics, transcript, data, binding, meta, options };
}

function snapshot(root) {
  return Object.fromEntries(fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(root, entry.name);
    return entry.isDirectory()
      ? Object.entries(snapshot(file)).map(([key, content]) => [entry.name + '/' + key, content])
      : [[entry.name, fs.readFileSync(file).toString('base64')]];
  }));
}

function args(options) {
  return [CLI, 'commit', ...Object.entries({
    workspace: options.workspace, module: options.module, 'memory-doc': options.memoryDoc,
    'old-session-path': options.oldSessionPath, 'codex-home': options.codexHome,
    'expected-old-thread-id': options.expectedOldThreadId, 'new-thread-id': options.newThreadId,
    'id-kind': options.idKind, 'operation-id': options.operationId, title: options.title,
    'allow-missing-worktree': options.allowMissingWorktree === undefined ? undefined : String(options.allowMissingWorktree)
  }).filter(([, value]) => value !== undefined).flatMap(([key, value]) => ['--' + key, value])];
}

for (const moduleKey of ['main', 'topic']) {
  test(moduleKey + ' preflight is read-only and replacement preserves unrelated state', t => {
    const f = fixture(t, moduleKey);
    const before = snapshot(f.base);
    const ready = rebuild.preflight(f.options);
    assert.equal(ready.status, 'ready');
    assert.equal(ready.old_thread_id, OLD);
    assert.equal(ready.title, f.binding.title);
    assert.deepEqual(snapshot(f.base), before);
    const result = rebuild.commit(f.options);
    assert.equal(result.status, 'committed');
    assert.equal(result.archive_old_thread_id, OLD);
    assert.equal(result.mirrors_verified, true);
    const state = read(f.sessions);
    const partition = state.vendors.codex;
    assert.equal(partition.modules[moduleKey].session_id, NEW);
    assert.equal(partition.sessions[0].session_id, NEW);
    assert.equal(partition.main_thread_id, moduleKey === 'main' ? NEW : OTHER);
    assert.deepEqual(partition.modules[moduleKey].custom, { keep: true });
    assert.deepEqual(partition.modules[moduleKey].model_config, f.binding.model_config);
    assert.deepEqual(partition.sessions[0].memory_docs, [f.options.memoryDoc, 'docs/extra.md']);
    assert.equal(partition.sessions[0].row_extra, 'keep');
    assert.deepEqual(state.vendors.claude, f.data.vendors.claude);
    assert.equal(state.root_extra, 'keep');
    const topics = read(f.topics);
    assert.deepEqual(topics.vendors.claude, { topics: ['keep'] });
    assert.equal(topics.vendors.codex.topics[0].session_id, NEW);
    if (moduleKey === 'topic') assert.equal(topics.vendors.codex.topics[0].custom_topic, 'keep');
    assert.deepEqual(read(path.join(f.dir, 'sessions.codex.json')).modules, partition.modules);
    assert.deepEqual(read(path.join(f.dir, 'topics.codex.json')).topics, topics.vendors.codex.topics);
    assert.equal(fs.readFileSync(path.join(f.root, f.options.memoryDoc), 'utf8'), '# 既有记忆\n业务正文\n');
    assert.equal(read(f.transcript).payload.id, OLD);
  });
}

test('same operation retries and repairs a partially written mirror', t => {
  const f = fixture(t);
  const atomicWrite = stateStore.atomicWriteJson;
  stateStore.atomicWriteJson = (file, document) => {
    if (file === path.join(f.dir, 'sessions.codex.json')) throw new Error('simulated mirror failure');
    return atomicWrite(file, document);
  };
  try {
    assert.throws(() => rebuild.commit(f.options), /simulated mirror failure/);
  } finally {
    stateStore.atomicWriteJson = atomicWrite;
  }
  assert.equal(read(f.sessions).vendors.codex.modules.topic.session_id, NEW);
  const revision = read(f.sessions).revision;
  assert.equal(rebuild.commit(f.options).status, 'already_committed');
  const afterRepair = snapshot(f.base);
  assert.equal(rebuild.commit(f.options).status, 'already_committed');
  assert.deepEqual(snapshot(f.base), afterRepair);
  assert.equal(read(f.sessions).revision, revision);
  assert.throws(() => rebuild.commit({ ...f.options, operationId: NEXT_OPERATION, newThreadId: OTHER }),
    { code: 'TL_REBUILD_BINDING_CONFLICT' });
});

test('wrong IDs and queued identifiers fail without writes', t => {
  const f = fixture(t);
  const before = snapshot(f.base);
  for (const change of [
    { expectedOldThreadId: OTHER }, { newThreadId: 'clientThreadId' },
    { idKind: 'clientThreadId' }, { newThreadId: OLD }, { operationId: 'queued' }
  ]) assert.throws(() => rebuild.commit({ ...f.options, ...change }));
  assert.deepEqual(snapshot(f.base), before);
});

test('legacy state and mismatched module/document/project are rejected', t => {
  const f = fixture(t);
  const before = snapshot(f.base);
  assert.throws(() => rebuild.preflight({ ...f.options, module: 'wrong' }));
  assert.throws(() => rebuild.preflight({ ...f.options, memoryDoc: '../docs/memory/topic.md' }));
  assert.throws(() => rebuild.preflight({ ...f.options, oldSessionPath: f.sessions }));
  assert.deepEqual(snapshot(f.base), before);
  write(f.sessions, { schema_version: 3, ...f.data.vendors.codex });
  assert.throws(() => rebuild.preflight(f.options), { code: 'TL_REBUILD_LEGACY_STATE' });
  write(f.sessions, f.data);
  write(f.transcript, { type: 'session_meta', payload: { ...f.meta, cwd: f.base } });
  fs.appendFileSync(f.transcript, '\n');
  assert.throws(() => rebuild.preflight(f.options), { code: 'TL_REBUILD_PROJECT' });
});

test('nested metadata and conflicting physical IDs are rejected', t => {
  const f = fixture(t);
  for (const change of [{ thread_source: 'subagent' }, { parent_thread_id: OTHER }, { session_id: OTHER }]) {
    fs.writeFileSync(f.transcript, JSON.stringify({ type: 'session_meta', payload: { ...f.meta, ...change } }) + '\n');
    assert.throws(() => rebuild.preflight(f.options));
  }
});

test('symlink escape is rejected', t => {
  const f = fixture(t);
  const outside = path.join(f.base, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'topic.md'), '# Other project');
  fs.symlinkSync(outside, path.join(f.root, 'docs/memory/linked'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => rebuild.preflight({ ...f.options, memoryDoc: 'docs/memory/linked/topic.md' }), { code: 'TL_REBUILD_MEMORY' });
});

test('an already registered new thread ID cannot be reused', t => {
  const f = fixture(t);
  const document = read(f.sessions);
  document.vendors.codex.sessions.push({ module_key: 'other', session_id: NEW });
  write(f.sessions, document);
  assert.throws(() => rebuild.commit(f.options), { code: 'TL_REBUILD_NEW_ID' });
});

test('a Main pointer without a module row still reserves its thread ID', t => {
  const f = fixture(t);
  const before = snapshot(f.base);
  assert.throws(() => rebuild.commit({ ...f.options, newThreadId: OTHER }), { code: 'TL_REBUILD_NEW_ID' });
  assert.deepEqual(snapshot(f.base), before);
});

test('verified linked worktree is accepted through commit and retry', t => {
  const f = fixture(t);
  const admin = path.join(f.root, '.git/worktrees/linked');
  const worktree = path.join(f.base, 'linked-worktree');
  fs.mkdirSync(admin, { recursive: true });
  fs.mkdirSync(worktree);
  fs.writeFileSync(path.join(worktree, '.git'), 'gitdir: ' + admin + '\n');
  fs.writeFileSync(path.join(admin, 'commondir'), '../..\n');
  fs.writeFileSync(path.join(admin, 'gitdir'), path.join(worktree, '.git') + '\n');
  fs.writeFileSync(f.transcript, JSON.stringify({ type: 'session_meta', payload: { ...f.meta, cwd: worktree } }) + '\n');
  assert.equal(rebuild.preflight(f.options).old_thread_id, OLD);
  const title = '[专题] Desktop 实际旧标题';
  assert.equal(rebuild.commit({ ...f.options, title }).title, title);
  assert.equal(read(f.sessions).vendors.codex.sessions[0].title, title);
  assert.equal(read(f.topics).vendors.codex.topics[0].name, title);
  const beforeRetry = snapshot(f.base);
  assert.equal(rebuild.commit({ ...f.options, title }).status, 'already_committed');
  assert.deepEqual(snapshot(f.base), beforeRetry);
  assert.throws(() => rebuild.commit({ ...f.options, title: 'Different' }), { code: 'TL_REBUILD_OPERATION_CONFLICT' });
  fs.writeFileSync(path.join(admin, 'gitdir'), path.join(f.base, 'wrong-pointer'));
  assert.throws(() => rebuild.preflight(f.options), { code: 'TL_REBUILD_PROJECT' });
});

test('explicit missing-worktree recovery stays inside the selected Codex home', t => {
  const f = fixture(t);
  const missing = path.join(f.options.codexHome, 'worktrees/removed/project');
  const saveCwd = cwd => fs.writeFileSync(f.transcript, JSON.stringify({
    type: 'session_meta', payload: { ...f.meta, cwd }
  }) + '\n');
  saveCwd(missing);
  const before = snapshot(f.base);
  assert.throws(() => rebuild.preflight(f.options), { code: 'TL_REBUILD_PROJECT' });
  assert.deepEqual(snapshot(f.base), before);
  const options = { ...f.options, allowMissingWorktree: true };
  assert.equal(rebuild.preflight(options).old_worktree_missing, true);
  assert.equal(rebuild.main(['preflight', ...args(options).slice(2)]).old_worktree_missing, true);
  assert.throws(() => rebuild.preflight({ ...options, allowMissingWorktree: 'false' }), { code: 'TL_REBUILD_PROJECT' });
  assert.throws(() => rebuild.commit(f.options), { code: 'TL_REBUILD_PROJECT' });
  assert.equal(rebuild.commit(options).old_worktree_missing, true);
  assert.equal(rebuild.commit({ ...options, allowMissingWorktree: 'true' }).status, 'already_committed');
  for (const cwd of [path.join(f.base, 'unrelated-missing'), 'worktrees/relative', path.join(f.options.codexHome, 'worktrees')]) {
    saveCwd(cwd);
    assert.throws(() => rebuild.preflight(options), { code: 'TL_REBUILD_PROJECT' });
  }
  fs.mkdirSync(missing, { recursive: true });
  saveCwd(missing);
  assert.throws(() => rebuild.preflight(options), { code: 'TL_REBUILD_PROJECT' });
});

test('missing-worktree recovery rejects ancestor junction escape', t => {
  const f = fixture(t);
  const outside = path.join(f.base, 'outside');
  const worktrees = path.join(f.options.codexHome, 'worktrees');
  fs.mkdirSync(outside);
  fs.mkdirSync(worktrees);
  fs.symlinkSync(outside, path.join(worktrees, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  fs.writeFileSync(f.transcript, JSON.stringify({
    type: 'session_meta', payload: { ...f.meta, cwd: path.join(worktrees, 'linked/deleted') }
  }) + '\n');
  const before = snapshot(f.root);
  assert.throws(() => rebuild.preflight({ ...f.options, allowMissingWorktree: true }), { code: 'TL_REBUILD_PROJECT' });
  assert.deepEqual(snapshot(f.root), before);
});

test('lock contention prevents both rebuild and StateStore writes', t => {
  const f = fixture(t);
  const before = snapshot(f.base);
  stateStore.withStateLock(f.sessions, () => {
    assert.equal(read(f.sessions + '.lock').pid, process.pid);
    assert.throws(() => rebuild.commit(f.options), { code: 'TL_STATE_LOCKED' });
    assert.throws(() => stateStore.writePartition(f.sessions, 'codex', {}), { code: 'TL_STATE_LOCKED' });
  });
  assert.deepEqual(snapshot(f.base), before);
});

test('crash-leftover locks identify their owner and mirror repair resumes after verified cleanup', t => {
  const f = fixture(t);
  const child = spawnSync(process.execPath, ['-e', `
    const state = require(process.argv[1]);
    const original = state.atomicWriteJson;
    const options = JSON.parse(process.argv[3]);
    state.atomicWriteJson = (file, data) => {
      original(file, data);
      if (file.endsWith('sessions.json')) process.exit(88);
    };
    require(process.argv[2]).commit(options);
  `, path.resolve(__dirname, '../scripts/task_loop_state.js'), CLI, JSON.stringify(f.options)], { encoding: 'utf8' });
  assert.equal(child.status, 88, child.stderr);
  assert.equal(read(f.sessions).vendors.codex.modules.topic.session_id, NEW);
  for (const file of [f.sessions, f.topics]) {
    const owner = read(file + '.lock');
    assert.equal(owner.pid, child.pid);
    assert.ok(owner.created_at);
  }
  assert.throws(() => rebuild.commit(f.options), { code: 'TL_STATE_LOCKED' });
  // spawnSync has observed process termination. Remove only this isolated child's exact lock files.
  fs.unlinkSync(f.sessions + '.lock');
  fs.unlinkSync(f.topics + '.lock');
  assert.equal(rebuild.commit(f.options).status, 'already_committed');
});

test('concurrent CLI replacements have exactly one winner', async t => {
  const f = fixture(t);
  const run = options => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args(options));
    let output = '';
    let errors = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { errors += chunk; });
    child.on('error', reject);
    child.on('close', code => {
      try { resolve({ code, output: JSON.parse(output) }); } catch { reject(new Error(output + errors)); }
    });
  });
  const results = await Promise.all([
    run(f.options), run({ ...f.options, newThreadId: ALTERNATE, operationId: NEXT_OPERATION })
  ]);
  assert.equal(results.filter(result => result.code === 0).length, 1);
  const winner = results.find(result => result.code === 0).output;
  assert.equal(read(f.sessions).vendors.codex.modules.topic.session_id, winner.new_thread_id);
  assert.ok(['TL_STATE_LOCKED', 'TL_REBUILD_BINDING_CONFLICT'].includes(results.find(result => result.code !== 0).output.code));
});

test('Codex Main title is consistent in JS and Python initialization', t => {
  const f = fixture(t, 'main');
  const { initTaskLoop } = require('../scripts/init_task_loop');
  const result = initTaskLoop({ wsRoot: f.root, dryRun: true, vendor: 'codex', currentSessionId: OLD, projectName: '显示名称' });
  assert.equal(result.main_title, '[Main] 显示名称');
  assert.equal(result.topic_mapping_suggestions.find(item => item.suggested_module_key === 'main').suggested_topic_name, result.main_title);
  assert.equal(result.state_directory.action, 'migrate');
  assert.ok(fs.existsSync(f.sessions));
  initTaskLoop({ wsRoot: f.root, dryRun: false, vendor: 'codex', currentSessionId: OLD, projectName: '显示名称' });
  const migrated = path.join(f.root, '.agents/session-memory-workflow/sessions.json');
  assert.ok(!fs.existsSync(f.sessions));
  assert.equal(read(migrated).vendors.codex.modules.main.title, result.main_title);
  const python = spawnSync('python', ['-B', '-c',
    "import sys,json; from scripts.init_task_loop import init_task_loop; r=init_task_loop({'ws_root':sys.argv[1],'dry_run':False,'vendor':'codex','current_session':sys.argv[2],'project_name':'显示名称'}); print(json.dumps(r['main_title']))",
    f.root, OLD], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' });
  assert.equal(python.status, 0, python.stderr);
  assert.equal(JSON.parse(python.stdout), result.main_title);
  assert.equal(read(migrated).vendors.codex.modules.main.title, result.main_title);
  assert.equal(initTaskLoop({ wsRoot: f.root, dryRun: true, vendor: 'codex', currentSessionId: OLD }).main_title, result.main_title);
});
