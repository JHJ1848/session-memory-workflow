#!/usr/bin/env node
'use strict';

// Local direction registry. Never import, migrate or rewrite legacy topic state.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { parseArgs } = require('node:util');
const { randomUUID } = require('node:crypto');
const { readTopLevelMeta, sharedWorktreeRoot } = require('./codex_session_meta');

const kinds = new Map([
  ['codex', 'threadId'], ['antigravity', 'conversationId'],
  ['claude', 'sessionId'], ['zcode', 'sessionId']
]);
const roles = ['executor', 'director'];
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const key = /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,95}$/u;
function ensure(condition, message) {
  if (!condition) throw new Error(message);
}
function read(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}
function noLinks(root, relative) {
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat) break;
    ensure(!stat.isSymbolicLink() && (!stat.isFile() || stat.nlink === 1), 'link in path');
  }
  return path.join(root, relative);
}
function scope(value) {
  ensure(typeof value === 'string' && !/[\\:*?"<>|\x00-\x1f]/.test(value) &&
    value.split('/').every(part => part && !/[. ]$/.test(part) &&
      !/^\.(?:git|agents)$/i.test(part)), 'invalid relative scope');
  return value;
}
function validId(vendor, id) {
  return typeof id === 'string' && (vendor === 'zcode' ? id.startsWith('sess_') && uuid.test(id.slice(5)) : uuid.test(id));
}
function validate(items, vendor, plan = false) {
  ensure(Array.isArray(items) && (!plan || items.length), 'directions array required');
  const keys = new Set();
  const ids = new Set();
  for (const d of items) {
    const fields = ['key', 'title', 'modules', 'write', ...(plan ? [] : roles)];
    ensure(d && Object.keys(d).every(k => fields.includes(k)) &&
      typeof d.key === 'string' && key.test(d.key) && !keys.has(d.key) &&
      typeof d.title === 'string' && d.title.trim() && !/[\r\n]/.test(d.title), 'invalid or duplicate direction');
    keys.add(d.key);
    ensure(Array.isArray(d.modules) && d.modules.length && d.modules.every(m => typeof m === 'string' && key.test(m)) &&
      new Set(d.modules).size === d.modules.length, 'invalid module keys');
    ensure(Array.isArray(d.write), 'write array required');
    d.write.forEach(scope);
    if (plan) continue;
    for (const role of roles) {
      const b = d[role];
      if (b === null) continue;
      ensure(b && b.id_kind === kinds.get(vendor) && validId(vendor, b.session_id) &&
        !ids.has(b.session_id), 'invalid or reused session');
      ids.add(b.session_id);
    }
  }
}

function sameProject(root, cwd) {
  if (!cwd || !path.isAbsolute(cwd)) return false;
  const actual = fs.realpathSync(cwd);
  if (!path.relative(root, actual)) return true;
  if (!fs.existsSync(path.join(actual, '.git'))) return false;
  const primary = sharedWorktreeRoot(actual);
  return primary && !path.relative(root, fs.realpathSync(primary));
}

// Read native metadata only on an explicit bind/replace. Never match text, titles or env IDs.
function verify(root, vendor, id, transcript) {
  ensure(validId(vendor, id), 'formal session ID required');
  let cwd;
  if (vendor === 'codex') {
    const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    const logs = fs.realpathSync(path.join(home, 'sessions'));
    ensure(transcript, '--transcript required');
    const file = fs.realpathSync(transcript);
    const rel = path.relative(logs, file);
    ensure(!path.isAbsolute(rel) && !rel.startsWith('..') && file.endsWith('.jsonl'), 'invalid Codex transcript');
    cwd = readTopLevelMeta(file, id)?.cwd;
  } else if (vendor === 'antigravity') {
    const service = require('./providers/agy_conversation_service');
    const result = service.getConversationSync(id, { timeoutMs: 2500 });
    const c = result.ok && result.conversation;
    const m = c?.metadata;
    ensure(c?.id === id && m && !c.annotations?.archived && !m.parentConversationId &&
      !c.parentConversationId && (m.nestingDepth ?? c.nestingDepth) === 0, 'unverified AGY top-level conversation');
    cwd = m.workspacePath || m.projectRoot || m.cwd || m.workspace;
  } else if (vendor === 'claude') {
    const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    const project = path.resolve(root).replace(/[^A-Za-z0-9-]/g, '-');
    const file = noLinks(home, 'projects/' + project + '/' + id + '.jsonl');
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(256 * 1024);
      const text = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, 0));
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        const entry = JSON.parse(line);
        if (!entry.sessionId || !entry.cwd) continue;
        ensure(entry.sessionId === id && entry.isSidechain === false && !entry.agentId, 'invalid Claude session');
        cwd = entry.cwd;
        break;
      }
    } finally { fs.closeSync(fd); }
  } else {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.env.ZCODE_DB_PATH || path.join(os.homedir(), '.zcode/cli/db/db.sqlite'), { readOnly: true });
    try {
      const row = db.prepare('SELECT parent_id, path, directory FROM session WHERE id = ?').get(id);
      if (row && !row.parent_id) cwd = row.path || row.directory;
    } finally { db.close(); }
  }
  ensure(sameProject(root, cwd), 'unverified project or top-level session');
  return { session_id: id, id_kind: kinds.get(vendor) };
}

function matches(d, opts) {
  return (opts.direction === undefined || opts.direction === d.key) &&
    (opts.module === undefined || d.modules.includes(opts.module)) &&
    (opts.session === undefined || roles.some(r => d[r]?.session_id === opts.session));
}

// Shared prefixes come from the same revisioned registry as the direction scopes.
// A caller's --owner is only a consistency check, never the source of authority.
const within = (file, prefix) => file === prefix || file.startsWith(prefix + '/');
const collisionKey = p => process.platform === 'win32' || process.platform === 'darwin'
  ? p.normalize('NFC').toLowerCase() : p;
const overlapsFile = (file,prefix) => within(collisionKey(file),collisionKey(prefix));

function validateWriters(state) {
  const writers = state.shared_writers;
  if (writers === undefined) return;
  ensure(Array.isArray(writers),'shared_writers must be an array');
  for (const [i,rule] of writers.entries()) {
    ensure(rule && typeof rule === 'object' && Object.keys(rule).every(k => k === 'path' || k === 'direction'),
      'invalid writer rule');
    const prefix = scope(rule.path);
    const candidates = state.directions.filter(d => d.write.some(p => overlapsFile(prefix,p)));
    ensure(candidates.length > 1 && candidates.some(d => d.key === rule.direction &&
      d.write.some(p => within(prefix,p))), 'shared writer must be in both plan and write scope');
    ensure(!writers.slice(0,i).some(other => overlapsFile(other.path,prefix) || overlapsFile(prefix,other.path)),
      'overlapping writer rules');
  }
}

function checkWrite(root, state, opts) {
  const items = state.directions;
  ensure(opts.session && opts.path?.length && opts['task-path']?.length, 'session, path and task-path required');
  const d = items.find(item => matches(item, opts));
  ensure(d?.executor?.session_id === opts.session, 'read-only or unverified executor');
  const task = opts['task-path'].map(scope);
  const shared = new Set();
  if (opts.revision !== undefined) ensure(opts.revision === String(state.revision), 'revision mismatch, refresh before writing');
  if (opts.owner !== undefined) ensure(opts.owner === d.key, 'shared path owner mismatch');
  for (const target of opts.path) {
    noLinks(root, scope(target));
    ensure(task.some(p => within(target,p)) && d.write.some(p => within(target,p)), 'outside task or direction');
    const others = items.filter(other => other !== d && other.write.some(p => overlapsFile(target,p)));
    ensure(!items.some(other => other !== d && other.write.some(p => collisionKey(p).startsWith(collisionKey(target)+'/'))),
      'shared path below target: check individual files');
    if (!others.length) continue;
    const owner = state.shared_writers?.find(rule => overlapsFile(target,rule.path));
    ensure(owner, 'shared path: no registered writer; agree on shared_writers in the direction plan');
    ensure(owner.direction === d.key, 'shared path assigned to ' + owner.direction);
    ensure(opts.revision === String(state.revision), 'shared path: current --revision required');
    for (const other of others) shared.add(other.key);
  }
  return { allowed:true, direction:d.key, revision:state.revision, role:'executor',
    review_available:Boolean(d.director), shared:[...shared] };
}

// One event in, one read-only routing decision out. The host owns notifications.
function review(items, opts) {
  const d = items.find(item => matches(item, opts));
  ensure(opts.session && d?.executor?.session_id === opts.session && d.director, 'unverified review pair');
  const wake = ['scope', 'risk', 'blocked', 'acceptance', 'failure', 'redirect', 'handoff'].includes(opts.event);
  ensure(wake || opts.event === 'progress', 'invalid review event');
  return { direction: d.key, event: opts.event, wake, read_only: true, director: wake ? d.director : null };
}

function update(root, state, action, opts) {
  const items = state.directions;
  if (action === 'plan') {
    ensure(opts.file, '--file required');
    const plan = read(opts.file);
    validate(plan.directions, state.vendor, true);
    if (Object.hasOwn(plan,'shared_writers')) state.shared_writers = plan.shared_writers;
    for (const d of plan.directions) {
      d.write.forEach(prefix => noLinks(root, prefix));
      const prior = items.find(item => item.key === d.key);
      if (prior) Object.assign(prior, d);
      else items.push({ ...d, executor: null, director: null });
    }
  } else {
    const d = items.find(item => item.key === opts.direction);
    const role = opts.role;
    ensure(d && roles.includes(role), 'direction and role required');
    const previous = d[role]?.session_id;
    if (action === 'replace') {
      ensure(previous && opts.expected === previous && previous !== opts.session, 'old session mismatch');
    } else {
      ensure(!previous || previous === opts.session, 'use replace with expected old session');
    }
    d[role] = verify(root, state.vendor, opts.session, opts.transcript);
  }
  validate(items, state.vendor);
}

function legacyNotice(root, primary) {
  // Legacy readers select a directory by existence, even if it contains no sessions.
  const old = ['.agents/task-loop', '.codex/task-loop'].filter(relative => {
    const dir = noLinks(root, relative);
    return fs.existsSync(dir) && fs.readdirSync(dir).some(name =>
      /^(?:(?:sessions|topics|todo|policy|lease)(?:\.[\w-]+)?\.json|run-journal\.jsonl|dispatch)$/i.test(name));
  });
  if (!old.length) return {};
  const blocked = !fs.existsSync(primary);
  const warning = old.join(', ') + (blocked
    ? ' 有旧状态。先经授权备份、核对并合并到 .agents/session-memory-workflow/，避免遮蔽旧登记。'
    : ' 与新版目录并存。请核对两处登记，方向命令不合并、不删除旧数据。');
  return { warning, blocked };
}

function run(action, opts) {
  const vendor = opts.vendor;
  ensure(kinds.has(vendor) && opts.workspace, 'explicit vendor and workspace required');
  const root = fs.realpathSync(opts.workspace);
  ensure(fs.statSync(root).isDirectory(), 'invalid workspace');
  const file = noLinks(root, '.agents/session-memory-workflow/directions.' + vendor + '.json');
  const notice = legacyNotice(root, path.dirname(file));
  const writable = ['plan', 'bind', 'replace'].includes(action);
  ensure(writable || (['list', 'check', 'review'].includes(action) && !opts.apply), 'invalid command or --apply');
  function load() {
    const state = fs.existsSync(file) ? read(file) : { schema_version: 1, vendor, revision: 0, directions: [] };
    ensure(state.schema_version === 1 && state.vendor === vendor && Number.isSafeInteger(state.revision) &&
      state.revision >= 0, 'invalid registry');
    validate(state.directions, vendor);
    validateWriters(state);
    return state;
  }
  const state = load();
  if (action === 'list') {
    const entries = state.directions.filter(d => matches(d, opts));
    if (!opts.overview) return { ...state, ...notice, directions: entries };
    const { readProduct } = require('../skills/project-memory/scripts/runtime/product');
    return { vendor, revision: state.revision, ...notice, product: readProduct(root),
      modules: new Set(entries.flatMap(d => d.modules)).size,
      directions: entries.map(d => ({ key: d.key, title: d.title, modules: d.modules.length,
        executor: Boolean(d.executor), director: Boolean(d.director) })) };
  }
  if (action === 'check') return { ...checkWrite(root, state, opts), ...notice };
  if (action === 'review') return { ...review(state.directions, opts), ...notice };
  const before = JSON.stringify(state);
  update(root, state, action, opts);
  validateWriters(state);
  for (const rule of state.shared_writers || []) noLinks(root,rule.path);
  const changed = before !== JSON.stringify(state);
  if (!opts.apply) return { ...state, ...notice, preview: true, changed };
  ensure(!notice.blocked, notice.warning);
  ensure(opts.revision === String(state.revision), 'revision mismatch, preview again');
  if (changed) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const lock = file + '.lock';
    const temp = file + '.' + randomUUID() + '.tmp';
    const fd = fs.openSync(lock, 'wx', 0o600);
    try {
      ensure(JSON.stringify(load()) === before, 'concurrent update, preview again');
      state.revision++;
      fs.writeFileSync(temp, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      fs.renameSync(temp, file);
    } finally {
      fs.closeSync(fd);
      fs.unlinkSync(lock);
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
  }
  return { ...state, ...notice, preview: false, changed };
}

function main(argv) {
  const [action, ...args] = argv;
  const fields = {
    list: ['direction', 'module', 'session'], plan: ['file'], bind: ['direction', 'role', 'session', 'transcript'],
    replace: ['direction', 'role', 'session', 'transcript', 'expected'], check: ['direction', 'session', 'module'],
    review: ['direction', 'session', 'event']
  };
  ensure(Object.hasOwn(fields, action), 'expected list | plan | bind | replace | check | review');
  const strings = ['workspace', 'vendor', ...fields[action]];
  const options = Object.fromEntries(strings.map(name => [name, { type: 'string' }]));
  if (action === 'list') options.overview = { type: 'boolean' };
  if (action === 'check') options.owner = options.revision = { type: 'string' };
  if (action === 'check') options.path = options['task-path'] = { type: 'string', multiple: true };
  if (['plan', 'bind', 'replace'].includes(action)) {
    options.apply = { type: 'boolean' };
    options.revision = { type: 'string' };
  }
  const { values } = parseArgs({ args, options });
  return run(action, values);
}

if (require.main === module) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)))); }
  catch (error) {
    console.error(JSON.stringify({ allowed: false, error: error instanceof SyntaxError ? 'invalid JSON' : error.message }));
    process.exitCode = 1;
  }
}
module.exports = { run, main };
