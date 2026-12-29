'use strict';

// On-demand local reporting. Explicit receipts remain compatible with older projects.
const { fs, path, readText, writeJsonAtomic, assertSafeExistingDirectory, assertSafeProjectFile,
  ensureSafeDirectory } = require('./filesystem');
const { withLock } = require('./lock');
const { secretKinds } = require('./secret-inspection');

const MODES = { smw: '专业方向', fresh: '临时会话', long: '单一长会话', subagent: '子代理' };
const FINAL = ['accepted', 'failed', 'cancelled'];
const FIELDS = ['tokens', 'reworks', 'handoffs', 'reviews', 'corrections', 'review_tokens', 'recurrences', 'reuses'];
const MIN_SAMPLE = 3;
const base = root => path.join(root, '.agents', 'session-memory-workflow', 'activity');

function read(root, file) {
  assertSafeProjectFile(root, file, true);
  if (fs.statSync(file).size > 8192) throw Error('任务收据过大。');
  return JSON.parse(readText(file));
}

// No collection daemon. Every read is project-local and side-effect free.
const { createHash } = require('node:crypto');
const { runtimePaths } = require('./filesystem');
const { queueState } = require('../../../../scripts/queue_state');
const { readTaskManifest, isSafeTaskId, taskPathForManagedFile } = require('./tasks');
const { isDate } = require('./scenes');
const digest = id => createHash('sha256').update(id).digest('hex');
const monthly = root => path.join(runtimePaths(root).runtime, 'usage');
const monthFile = /^\d{4}-(?:0[1-9]|1[0-2])\.json$/;
function readBucket(root, file, onlyId) {
  assertSafeProjectFile(root, file, true);
  const text = readText(file);
  // The writer always serializes the 64 hex digits literally. Check escaped JSON
  // normally. This shortcut is for duplicate lookup only, never for disposal.
  if (onlyId && !text.includes(onlyId) && !text.includes('\\u')) return {rows:[]};
  const data = JSON.parse(text);
  if (data.kind !== 'smw-usage-v1' || !Array.isArray(data.rows)) throw Error('未知月度记录。');
  return data;
}

function bucket(root, file, onlyId) {
  const data = readBucket(root,file,onlyId);
  const seen = new Set();
  for (const r of data.rows) {
    if (typeof r.id !== 'string' || !/^[a-f0-9]{64}$/.test(r.id) || seen.has(r.id) ||
        timestamp(r.at).slice(0,7) !== path.basename(file,'.json')) throw Error('月度记录格式异常。');
    seen.add(r.id);
    key(r.module,'module');
    if (r.delivery) {
      const item = validate({ ...r.delivery, task: r.id });
      if (typeof r.delivery.timed !== 'boolean' || timestamp(r.delivery.created) > r.at || item.ended !== r.at || item.module !== r.module) throw Error('交付记录不匹配。');
    }
  }
  return data;
}

function monthFiles(root) {
  const dir = monthly(root);
  if (!fs.existsSync(dir)) return [];
  assertSafeExistingDirectory(root, dir);
  return fs.readdirSync(dir).filter(f => monthFile.test(f)).sort().map(f => path.join(dir,f));
}

function priorDelivery(root, id, currentFile) {
  return monthFiles(root).some(f => f !== currentFile &&
    bucket(root,f,id).rows.some(row => row.id === id && row.delivery));
}

// Compatibility receipts and monthly deliveries must check the other store and
// publish under the same lock. Otherwise two concurrent writers can both win.
function withUsageLock(root, callback) {
  const dir = ensureSafeDirectory(root, monthly(root));
  assertSafeExistingDirectory(root,dir);
  const lock = assertSafeProjectFile(root,path.join(dir,'usage.lock'),false);
  return withLock(lock,callback,{staleTimeout:30*60*1000});
}

// One row per task per month. A put is evidence of documentation, never proof of acceptance.
function noteArchive(root, result, options, now = new Date()) {
  const at = now.toISOString(), id = digest(result.task);
  const parts = result.target.split('/');
  const module = key(options.module || (parts.length === 4 ? parts[2] :
    parts[1] === 'memory' ? path.basename(parts[2],'.md') : 'unknown'), 'module');
  const file = path.join(monthly(root),at.slice(0,7)+'.json');
  return withUsageLock(root, () => {
    const data = fs.existsSync(file) ? bucket(root,file) : {kind:'smw-usage-v1',rows:[]};
    const maintenance = !data.rows.some(r => r.at.slice(0,10) === at.slice(0,10));
    let row = data.rows.find(r => r.id === id);
    const completedNow = options['task-result'] && !row?.delivery;
    if (!row) {
      row = {id, at, module};
      data.rows.push(row);
    }
    if (options['task-result']) {
      const earlier = priorDelivery(root,id,file);
      if (earlier || fs.existsSync(path.join(base(root),'tasks','task-'+result.task+'.json'))) throw Error('任务已有交付或旧收据。');
      const stamp = row.delivery ? row.at : at;
      const created = timestamp(readTaskManifest(root,result.task).created_at);
      const started = options.started ? timestamp(options.started) : created;
      const { task, ...entry } = identity({task:id, module:row.module, direction:options.direction || 'unknown',
        mode:options.mode || 'smw', group:options.group});
      const delivery = { ...entry, source:'live', created, timed:Boolean(options.started), started, ...outcome({...options,result:options['task-result']},started,stamp) };
      if (row.delivery && JSON.stringify(row.delivery) !== JSON.stringify(delivery)) throw Error('交付状态冲突。');
      Object.assign(row,{at:stamp,delivery});
    }
    writeJsonAtomic(file,data);
    return {kind:row.delivery ? 'delivery' : 'archive', maintenance, completedNow};
  });
}

function queue(root, diagnostics) {
  const all = [];
  for (const relative of ['.agents/session-memory-workflow','.agents/task-loop','.codex/task-loop']) {
    const file = path.join(root,relative,'todo.json');
    if (!fs.existsSync(file)) continue;
    try {
      assertSafeProjectFile(root,file,true);
      const {items} = JSON.parse(readText(file));
      if (!Array.isArray(items)) throw Error('无效队列。');
      for (const item of items) all.push(item);
    } catch (error) {
      if (!diagnostics) throw error; // Disposal requires a complete view of every queue.
      diagnostics.unreadable++;
    }
  }
  return all;
}

// A project can contain many drafts without a single confirmed delivery.
// Only rule out tasks here. An actual candidate still needs full validation.
function retirementCandidates(root) {
  const possible = new Set();
  for (const file of monthFiles(root)) {
    for (const row of readBucket(root,file).rows) {
      if (row.delivery && ['accepted','cancelled'].includes(row.delivery.result)) possible.add(row.id);
    }
  }
  let verify;
  return (id,manifest) => {
    if (!possible.has(digest(id))) return false;
    verify ??= retirement(root);
    return verify(id,manifest);
  };
}

// Fail closed if completion, provenance, or continued use is uncertain.
function retirement(root) {
  const closed = new Map();
  for (const file of monthFiles(root)) {
    for (const row of bucket(root,file).rows) {
      if (!row.delivery) continue;
      if (closed.has(row.id)) throw Error('跨月收尾冲突，保留临时证据。');
      closed.set(row.id,row.delivery);
    }
  }
  const pending = new Set();
  for (const item of queue(root)) {
    if (typeof item?.id !== 'string' || !item.id || item.id !== item.id.trim()) throw Error('未知任务，保留临时证据。');
    const result = closed.get(digest(item.id))?.result;
    if (!result || queueState(item) !== (result === 'accepted' ? 'done' : 'cancelled')) pending.add(item.id);
  }
  return (id, manifest) => {
    const row = closed.get(digest(id));
    if (!row || !['accepted','cancelled'].includes(row.result) || pending.has(id) || fs.existsSync(path.join(base(root),'tasks','task-'+id+'.json'))) return false;
    if (manifest && (row.created !== manifest.created_at || row.ended < manifest.last_activity_at)) return false;
    return Date.parse(row.ended) <= Date.now() - 7 * 86400000;
  };
}

function queueSummary(root, period, tracked, now) {
  const summary = { in_progress:0, blocked:0, done:0, failed:0, cancelled:0, undated:0,
    duplicate:0, conflict:0, linked:0, unreadable:0, modules:[] };
  const states = new Map(), counts = new Map();
  for (const item of queue(root,summary)) {
    if (typeof item?.id !== 'string' || !item.id || item.id.trim() !== item.id) { summary.conflict++; continue; }
    const status = queueState(item), module = item.module || item.module_key;
    let ended;
    if (['done','failed','cancelled'].includes(status)) {
      try { ended = timestamp(item.completed_at || item.finished_at || item.ended_at); }
      catch { /* No reliable reporting month. */ }
    }
    const prev = states.get(item.id);
    if (!prev) states.set(item.id,{status,module,ended});
    else {
      summary.duplicate++;
      if (prev.status !== status || prev.module !== module || prev.ended !== ended) prev.status = 'conflict';
    }
  }
  for (const [id,{status,module,ended}] of states) {
    if (status === 'conflict' || status === 'unknown') { summary.conflict++; continue; }
    const result = tracked.get(digest(id));
    if (status === 'blocked') summary.blocked++;
    if (['in_progress','verifying','dispatched','ready'].includes(status)) summary.in_progress++;
    if (result) {
      summary.linked++;
      if (result !== 'open' && status !== (result === 'accepted' ? 'done' : result)) summary.conflict++;
      if (result !== 'open') continue;
    }
    if (!['done','failed','cancelled'].includes(status)) continue;
    if (!ended) { summary.undated++; continue; }
    if (ended > now) { summary.conflict++; continue; }
    if (ended < period.from || ended >= period.until) continue;
    summary[status]++;
    let name;
    try { name = key(module,'module'); } catch { name = 'unknown'; }
    if (!counts.has(name)) counts.set(name,{key:name,done:0,failed:0,cancelled:0});
    counts.get(name)[status]++;
  }
  summary.modules = [...counts.values()];
  return summary;
}

// Inventory only files explicitly owned by a valid task manifest. Never read draft contents.
function storage(root) {
  const {temp} = runtimePaths(root);
  const totals = { managed:0, bytes:0, unverified:0 };
  if (!fs.existsSync(temp)) return totals;
  assertSafeExistingDirectory(root,temp);
  for (const d of fs.readdirSync(temp,{withFileTypes:true})) {
    if (d.name === 'archives') continue;
    try {
      if (!isSafeTaskId(d.name) || d.isSymbolicLink() || !d.isDirectory()) { totals.unverified++; continue; }
      const dir = assertSafeExistingDirectory(root,path.join(temp,d.name));
      const task = readTaskManifest(root,d.name);
      if (!task) { totals.unverified++; continue; }
      let bytes = 0;
      for (const file of task.managed_files) {
        const target = assertSafeProjectFile(root,taskPathForManagedFile(dir,file),true);
        bytes += fs.statSync(target).size;
      }
      totals.managed++;
      totals.bytes += bytes;
    } catch { totals.unverified++; }
  }
  return totals;
}

function sources(root) {
  const dirs = ['.agents/session-memory-workflow/activity/tasks','.agents/project-memory/usage',
    '.agents/session-memory-workflow/todo.json','.agents/task-loop/todo.json','.codex/task-loop/todo.json','docs/change'];
  return {sources:dirs.filter(d => fs.existsSync(path.join(root,d))), storage:storage(root), read_only:true};
}

// Historical filenames express the date of a change, not completion of a task.
function changes(root,period,cutoff) {
  const dir = path.join(root,'docs','change');
  const counts = new Map();
  const coverage = {files:0, legacy:0, undated:0, ignored:0};
  const from = period.from.slice(0,10);
  const through = new Date(Math.min(Date.parse(period.until)-1,Date.parse(cutoff))).toISOString().slice(0,10);
  function accept(entry, module) {
    if (!entry.isFile() || !/\.md$/i.test(entry.name)) return;
    // Read flat YYYY-MM-DD-slug and old unprefixed files without renaming them.
    const match = entry.name.match(/^(?:[^_]+_)?(\d{4}-\d\d-\d\d)([_-]).+\.md$/i);
    if (!match || !isDate(match[1])) { coverage.undated++; return; }
    if (match[1] < from || match[1] > through) return;
    if (!module || match[2] === '-' || entry.name.startsWith(match[1])) coverage.legacy++;
    coverage.files++;
    const name = module || 'unknown';
    counts.set(name,(counts.get(name) || 0) + 1);
  }
  if (fs.existsSync(dir)) {
    assertSafeExistingDirectory(root,dir);
    for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      if (entry.isFile()) { accept(entry); continue; }
      if (!entry.isDirectory() || entry.isSymbolicLink()) { coverage.ignored++; continue; }
      let name;
      try { name = key(entry.name,'module'); } catch { coverage.ignored++; continue; }
      const folder = assertSafeExistingDirectory(root,path.join(dir,entry.name));
      for (const f of fs.readdirSync(folder,{withFileTypes:true})) accept(f,name);
    }
  }
  return {files:[...counts].map(([key,files]) => ({key,files})),coverage};
}

function key(value, field) {
  if (typeof value !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,63}$/u.test(value)
    || secretKinds(value).length) throw Error('请提供脱敏短标识 --' + field);
  return value;
}

function timestamp(value) {
  const format = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:[0-5]\d)$/;
  if (typeof value !== 'string' || !format.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10)) {
    throw Error('时间需要带时区的 ISO 8601 日期时间。');
  }
  return new Date(value).toISOString();
}

function identity(input) {
  if (typeof input.mode !== 'string' || !Object.hasOwn(MODES, input.mode)) throw Error('需要 --mode smw|fresh|long|subagent。');
  return { schema: 1, task: key(input.task, 'task'), module: key(input.module, 'module'),
    direction: key(input.direction, 'direction'), mode: input.mode,
    ...(input.group ? { group: key(input.group, 'group') } : {}) };
}

function outcome(input, started, ended) {
  const status = input.result;
  if (!FINAL.includes(status)) throw Error('需要 --result accepted|failed|cancelled。未验收时保持在途。');
  if (ended < started) throw Error('结束时间早于开始。');
  const data = { result: status, ended };
  if (status === 'accepted') {
    if (!['test', 'review', 'user', 'field'].includes(input.proof)) throw Error('验收须指定依据 --proof test|review|user|field。');
    data.proof = input.proof;
  }
  for (const name of FIELDS) {
    if (input[name] === undefined) continue;
    const n = Number(input[name]);
    if (!/^\d+$/.test(String(input[name])) || !Number.isSafeInteger(n)) throw Error('无效指标 --' + name);
    data[name] = n;
  }
  if (data.corrections !== undefined && !(data.reviews >= data.corrections)) throw Error('纠偏次数不能超过复核次数。');
  return data;
}

function validate(row) {
  if (row.schema !== 1 || !['live','backfill'].includes(row.source)) throw Error('未知收据版本。');
  const started = timestamp(row.started);
  const item = { ...identity(row), source: row.source, started, ...(row.timed === false && { timed:false }) };
  if (row.result !== undefined) Object.assign(item, outcome(row, started, timestamp(row.ended)));
  else if (row.source !== 'live' || row.ended) throw Error('无效收据。');
  return item;
}

function record(root, command, input) {
  if (!['start', 'finish', 'record'].includes(command)) throw Error('未知统计操作。');
  if (!fs.existsSync(path.dirname(base(root))) && ['.agents/task-loop','.codex/task-loop'].some(p => fs.existsSync(path.join(root,p)))) throw Error('先核对旧目录，避免遮蔽登记。');
  const task = key(input.task, 'task');
  const directory = ensureSafeDirectory(root, path.join(base(root), 'tasks'));
  assertSafeExistingDirectory(root, directory);
  const file = path.join(directory, 'task-' + task + '.json');
  assertSafeProjectFile(root, file + '.lock', false);
  return withUsageLock(root, () => withLock(file + '.lock', () => {
    assertSafeProjectFile(root, file, false);
    const old = fs.existsSync(file) ? validate(read(root, file)) : null;
    if (!old && priorDelivery(root,digest(task))) throw Error('该任务已有月度交付记录，未重复登记。');
    if (old && old.task !== task) throw Error('任务标识冲突。');
    const now = new Date().toISOString();
    let next;
    if (command === 'finish') {
      if (!old) throw Error('没有开始收据。补录需 record 并提供真实起止时间。');
      if (old.source !== 'live') throw Error('不接受对补录收据执行 finish。');
      next = { ...identity(old), source: old.source, started: old.started, ...outcome(input, old.started, old.ended || now) };
    } else {
      next = { ...identity(input), source: command === 'start' ? 'live' : 'backfill',
        started: command === 'start' ? old?.started || now : timestamp(input.started) };
      if (command === 'record') Object.assign(next, outcome(input, next.started, timestamp(input.ended)));
      if (command === 'start' && old?.ended) throw Error('任务已关闭，新任务请用新编号。');
    }
    if (old && (old.ended || command === 'start')) {
      if (JSON.stringify(old) !== JSON.stringify(next)) throw Error('同一任务已存在不同收据，未覆盖。');
      return { status: 'unchanged', task };
    }
    if (next.ended > now) throw Error('不能记录未来完成的任务。');
    writeJsonAtomic(file, next);
    return { status: next.result || 'started', task };
  }));
}

const round = n => Math.round(n * 10) / 10;
const percent = (count, total) => total ? round(100 * count / total) : null;
function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return (sorted[half] + sorted[sorted.length - 1 - half]) / 2;
}

function stats(items) {
  const accepted = items.filter(row => row.result === 'accepted');
  const known = name => accepted.map(row => row[name]).filter(Number.isFinite);
  const durations = accepted.filter(r => r.timed !== false).map(row => Date.parse(row.ended) - Date.parse(row.started)).sort((a,b) => a - b);
  const attempts = known('reworks');
  const failed = items.filter(r => r.result === 'failed').length;
  return {
    accepted: accepted.length, smw_accepted: accepted.filter(r => r.mode === 'smw').length,
    proof: Object.fromEntries(['test', 'review', 'user', 'field'].map(p => [p, accepted.filter(r => r.proof === p).length])),
    failed, cancelled: items.length - accepted.length - failed,
    accepted_pct: percent(accepted.length, accepted.length + failed),
    first_pass_pct: percent(attempts.filter(n => n === 0).length, attempts.length), first_pass_n: attempts.length,
    rework_pct: percent(attempts.filter(n => n > 0).length, attempts.length),
    observations: Object.fromEntries(FIELDS.map(name => {
      const values = items.map(r => r[name]).filter(Number.isFinite);
      return [name, {n: values.length, sum: values.length ? values.reduce((a,b) => a+b,0) : null}];
    })),
    timed_n: durations.length, median_ms: median(durations), p90_ms: durations[Math.ceil(durations.length * 0.9) - 1] ?? null,
    median_tokens: median(known('tokens')), tokens_n: known('tokens').length,
    median_handoffs: median(known('handoffs')), handoffs_n: known('handoffs').length,
    backfilled: items.filter(r => r.source === 'backfill').length,
  };
}

function by(items, field) {
  const map = new Map();
  for (const item of items) {
    if (!map.has(item[field])) map.set(item[field], []);
    map.get(item[field]).push(item);
  }
  return map;
}

function grouped(rows, field) {
  return Array.from(by(rows, field), ([key, items]) => ({ key, ...stats(items) }))
    .sort((a,b) => b.accepted - a.accepted || a.key.localeCompare(b.key));
}

// Show each comparable stratum. Never pool unrelated work or extrapolate an unobserved baseline.
function comparisons(rows) {
  const out = [];
  const reduction = (value, ref) => ref > 0 && value !== null ? round((1 - value / ref) * 100) : null;
  for (const [module, tasks] of by(rows.filter(row => row.group), 'module')) {
    for (const [group, set] of by(tasks, 'group')) {
      const modes = by(set, 'mode');
      const smw = stats(modes.get('smw') || []);
      for (const mode of ['fresh', 'long', 'subagent']) {
        if (!modes.has(mode) || !modes.has('smw')) continue;
        const baseline = stats(modes.get(mode) || []);
        const enough = (field) => Math.min(smw[field], baseline[field]) >= MIN_SAMPLE;
        out.push({ module, group, mode, smw, baseline,
          time_reduction_pct: enough('timed_n') ? reduction(smw.median_ms, baseline.median_ms) : null,
          token_reduction_pct: enough('tokens_n') ? reduction(smw.median_tokens, baseline.median_tokens) : null,
          first_pass_delta_pp: enough('first_pass_n') ? round(smw.first_pass_pct - baseline.first_pass_pct) : null });
      }
    }
  }
  return out;
}

function range(month, now) {
  if (month !== undefined) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw Error('月份使用 YYYY-MM。');
    const start = new Date(month + '-01T00:00:00Z');
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1);
    return { label: month, from: start.toISOString(), until: end.toISOString() };
  }
  return { label: '近30天', from: new Date(now.getTime() - 30 * 86400000).toISOString(), until: new Date(now.getTime() + 1).toISOString() };
}

function report(root, month, now = new Date()) {
  const period = range(month, now);
  const tracked = new Map(), documented = new Map(), finished = new Set();
  const cutoff = now.toISOString();
  let queueData = null, changeFiles = null, changeCoverage = null;
  const dir = path.join(base(root), 'tasks');
  const rows = [];
  let invalid = 0, open = 0;
  if (fs.existsSync(dir)) {
    assertSafeExistingDirectory(root, dir);
    for (const file of fs.readdirSync(dir).sort()) {
      if (!file.startsWith('task-') || !file.endsWith('.json')) continue;
      try {
        const row = validate(read(root, path.join(dir, file)));
        if (file !== 'task-' + row.task + '.json' || row.ended > now.toISOString()) throw Error('invalid');
        tracked.set(digest(row.task),row.result || 'open');
        if (!row.ended) open++;
        else if (row.ended >= period.from && row.ended < period.until) {
          rows.push(row);
          finished.add(digest(row.task));
        }
      } catch { invalid++; }
    }
  }
  const lastMonth = new Date(Date.parse(period.until)-1).toISOString().slice(0,7);
  for (const file of monthFiles(root)) {
    const ym = path.basename(file,'.json');
    if (ym < period.from.slice(0,7) || ym > lastMonth) continue;
    try {
      for (const r of bucket(root,file).rows) {
        if (r.at > cutoff) { invalid++; continue; }
        if (r.at < period.from || r.at >= period.until) continue;
        documented.set(r.id,r.module);
        if (r.delivery && tracked.has(r.id)) invalid++;
        if (r.delivery && !tracked.has(r.id)) {
          rows.push(validate({...r.delivery,task:r.id}));
          tracked.set(r.id,r.delivery.result);
          finished.add(r.id);
        }
      }
    } catch { invalid++; }
  }
  queueData = queueSummary(root,period,tracked,cutoff);
  invalid += queueData.unreadable;
  try { ({files:changeFiles,coverage:changeCoverage} = changes(root,period,cutoff)); } catch { invalid++; }
  const coverage = {documented:documented.size, with_outcome:[...documented.keys()].filter(id=>finished.has(id)).length,
    changes:changeCoverage};
  const archives = Array.from(by([...documented.values()].map(module=>({module})),'module'),
    ([key,list]) => ({key, tasks:list.length}));
  return { period, invalid, open, coverage, queue:queueData, changes:changeFiles, archives,
    total: stats(rows), modules: grouped(rows, 'module'),
    directions: grouped(rows, 'direction'), modes: Object.keys(MODES).map(key =>
      ({ key, ...stats(rows.filter(r => r.mode === key)) })), comparisons: comparisons(rows),
    ungrouped: rows.filter(r => !r.group).length, minimum_n: MIN_SAMPLE };
}

module.exports = { retirementCandidates, retirement, sources, noteArchive, record, report, MODES, FIELDS };
