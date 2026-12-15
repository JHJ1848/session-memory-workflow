'use strict';

const fs = require('node:fs');
const path = require('node:path');

const current = 'session-memory-workflow';
const legacy = 'task-loop';
const messages = {
  create: '未发现项目状态目录，需要新建 .agents/session-memory-workflow/。',
  migrate: '发现旧目录 .agents/task-loop/，需要迁移到 .agents/session-memory-workflow/。',
  merge: '发现新旧两套状态目录，需要合并到 .agents/session-memory-workflow/。冲突保留新版，旧版另存备份。',
};
function status(old, primary) {
  const action = old ? (primary ? 'merge' : 'migrate') : (primary ? 'ready' : 'create');
  return { action, message: messages[action] || '' };
}

function equal(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function mergeFile(name, primary, old, conflicts) {
  if (!primary) return old;
  if (equal(primary, old)) return primary;
  if (!/^(todo|sessions|topics)(\.[\w-]+)?\.json$/.test(name)) {
    conflicts.add(name);
    return primary;
  }
  const parse = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const next = parse(primary);
  const previous = parse(old);
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!object(next) || !object(previous)) throw Error('无效状态文件 ' + name);
  if (name === 'todo.json' && (!Array.isArray(next.items) || !Array.isArray(previous.items)))
    throw Error('任务清单格式异常，已保留原文件');
  const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const ids = { items: 'id', sessions: 'session_id', topics: 'module_key' };
  function merge(dst, src, level) {
    for (const [key, value] of Object.entries(src)) {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) throw Error('无效状态键');
      // Keep a single Main and never revive a superseded binding for a module.
      if (key === 'sessions' && Array.isArray(value) && !own(dst, key)) dst[key] = [];
      if (!own(dst, key)) {
        dst[key] = value;
        continue;
      }
      const active = dst[key];
      if (JSON.stringify(active) === JSON.stringify(value)) continue;
      if (object(active) && object(value) &&
          (level === 'vendors' || ['vendors', 'modules'].includes(key))) {
        merge(active, value, key);
      } else if (own(ids, key) && Array.isArray(active) && Array.isArray(value)) {
        const id = ids[key];
        const seen = new Map(active.map(row => [row?.[id], row]));
        for (const row of value) {
          const identity = row?.[id];
          if (key === 'sessions') {
            const bound = row?.module_key && dst.modules?.[row.module_key]?.session_id;
            if ((row?.is_main && dst.main_thread_id && identity !== dst.main_thread_id) ||
                (bound && bound !== identity)) {
              conflicts.add(name);
              continue;
            }
          }
          if (identity != null && identity !== '' && !seen.has(identity)) {
            active.push(row);
            seen.set(identity, row);
          } else if (!identity || JSON.stringify(seen.get(identity)) !== JSON.stringify(row)) {
            conflicts.add(name);
          }
        }
      } else if (!['updated_at', 'revision', 'schema_version'].includes(key)) conflicts.add(name);
    }
  }
  if (/^(sessions|topics)\.json$/.test(name) && (!!next.vendors !== !!previous.vendors)) {
    const flat = next.vendors ? previous : next;
    const vendor = flat.vendor || flat.current_vendor;
    if (!vendor || typeof vendor !== 'string') {
      conflicts.add(name);
      return primary;
    }
    const wrapped = { schema_version: 5, vendors: { [vendor]: flat } };
    if (!next.vendors) {
      merge(wrapped, previous);
      return encode(wrapped);
    }
    merge(next, wrapped);
  } else if (!next.vendors && !previous.vendors && (next.vendor || next.current_vendor) &&
      (previous.vendor || previous.current_vendor) && (next.vendor || next.current_vendor) !== (previous.vendor || previous.current_vendor)) {
    conflicts.add(name);
    return primary;
  } else merge(next, previous);
  if (JSON.stringify(next) === JSON.stringify(parse(primary))) return primary;
  if (Number.isSafeInteger(next.revision)) next.revision++;
  return encode(next);
}

function encode(data) {
  return new TextEncoder().encode(JSON.stringify(data, null, 2) + '\n');
}

function directory(file) {
  let stat;
  try { stat = fs.lstatSync(file); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('状态目录不是普通目录：' + file);
  return true;
}

function inventory(root) {
  const entries = new Map();
  function visit(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (item.isSymbolicLink() || !(item.isDirectory() || item.isFile())) throw Error('拒绝迁移链接或特殊文件：' + file);
      if (item.name.endsWith('.lock')) throw Error('检测到状态锁，请等待任务结束后重试');
      const key = path.relative(root, file);
      entries.set(key, item.isDirectory() ? null : fs.readFileSync(file));
      if (item.isDirectory()) visit(file);
    }
  }
  visit(root);
  return entries;
}

function check(root, entries) {
  const actual = inventory(root);
  if (actual.size !== entries.size || [...entries].some(([name, data]) =>
    data === null ? actual.get(name) !== null : !actual.get(name)?.equals(data))) {
    throw Error('迁移期间目录已变化或备份校验失败：' + root);
  }
}

function prepare(workspace, apply = false) {
  const root = path.resolve(workspace);
  const agents = path.join(root, '.agents');
  const old = path.join(agents, legacy);
  const dest = path.join(agents, current);
  if (!fs.statSync(root).isDirectory() || path.basename(root) === '.agents') throw Error('请选择现有项目根目录');
  directory(agents);
  const result = status(directory(old), directory(dest));
  if (!apply || result.action === 'ready') return result;
  if (result.action === 'create') {
    fs.mkdirSync(dest, { recursive: true });
  } else {
    const files = inventory(old);
    if (result.action === 'migrate') {
      fs.renameSync(old, dest);
    } else {
      const primary = inventory(dest);
      const conflicts = new Set();
      const changes = new Map();
      for (const [key, data] of files) {
        const existing = primary.get(key);
        if (existing === undefined) changes.set(key, data);
        else if ((data === null) !== (existing === null)) throw Error('同名文件与目录冲突：' + key);
        else if (data !== null) {
          const merged = mergeFile(key, existing, data, conflicts);
          if (merged !== existing) changes.set(key, merged);
        }
      }
      const backup = fs.mkdtempSync(path.join(agents, 'smw-backup-'));
      result.backup = path.relative(root, backup);
      result.conflicts = [...conflicts];
      const previous = path.join(backup, current);
      // Use the filtered copy path: Windows Node 24.11 can misencode non-ASCII destinations.
      fs.cpSync(dest, previous, { recursive: true, filter: () => true });
      check(previous, primary);
      check(dest, primary);
      check(old, files);
      for (const [key, data] of changes) {
        const output = path.join(dest, key);
        if (data === null) fs.mkdirSync(output, { recursive: true });
        else {
          const tmp = path.join(backup, 'pending');
          fs.writeFileSync(tmp, data, { flag: 'wx' });
          if (primary.has(key) ? !fs.readFileSync(output).equals(primary.get(key)) : fs.existsSync(output))
            throw Error('迁移期间目标发生变化：' + key);
          if (primary.has(key)) fs.renameSync(tmp, output);
          else {
            fs.copyFileSync(tmp, output, fs.constants.COPYFILE_EXCL);
            fs.unlinkSync(tmp);
          }
          if (!fs.readFileSync(output).equals(data)) throw Error('合并校验失败：' + key);
        }
      }
      check(old, files);
      fs.renameSync(old, path.join(backup, legacy));
    }
  }
  result.applied = true;
  result.message = '已' + ({ create: '新建', migrate: '迁移旧目录到', merge: '合并新旧目录到' })[result.action]
    + ' .agents/session-memory-workflow/。'
    + (result.backup ? '冲突文件 ' + result.conflicts.length + ' 个，备份：' + result.backup : '');
  return result;
}

module.exports = { prepare, current, legacy };
if (require.main === module) {
  const [workspace, flag, ...other] = process.argv.slice(2);
  if (!workspace || other.length || (flag && flag !== '--apply')) throw Error('用法：node scripts/state_directory.js <项目根> [--apply]');
  console.log(JSON.stringify(prepare(workspace, flag === '--apply')));
}
