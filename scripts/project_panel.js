#!/usr/bin/env node
'use strict';

const { prepare, current, legacy } = require('./state_directory');
const { fs, path, runtimePaths, readText, assertSafeProjectFile, assertSafeExistingDirectory,
  ensureSafeDirectory, writeTextAtomic } = require('../skills/project-memory/scripts/runtime/filesystem');
const { inspectFramework } = require('../skills/project-memory/scripts/runtime/framework');
const { parseIndexEntries, resolveIndexedDocument } = require('../skills/project-memory/scripts/runtime/retrieval');
const { readTaskPath, isSafeTaskId } = require('../skills/project-memory/scripts/runtime/tasks');
const { secretKinds } = require('../skills/project-memory/scripts/runtime/secret-inspection');
const markers = require('../skills/project-memory/scripts/runtime/constants');
const { readProduct } = require('../skills/project-memory/scripts/runtime/product');
const { report } = require('../skills/project-memory/scripts/runtime/activity');
const { summary } = require('./activity');
const { queueState } = require('./queue_state');

function text(value) {
  const s = typeof value === 'string' ? value.replace(/[\s\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim() : '';
  if (secretKinds(s).length) return '已隐藏敏感内容';
  return s.replace(/[\\`*_[\]<>|#!~&]/g, '\\$&') || '未命名';
}

function link(label, file, dir) {
  const href = path.relative(dir, file).split(path.sep).map(part =>
    encodeURIComponent(part).replace(/\(/g, '%28').replace(/\)/g, '%29')).join('/');
  return '[' + text(label) + '](' + href + ')';
}

function readJson(root, file) {
  assertSafeProjectFile(root, file, true);
  return JSON.parse(readText(file));
}

const states = new Map([
  ['blocked', '阻塞'], ['waiting_review', '待验收'], ['in_progress', '进行中'],
  ['dispatched', '已派发'], ['pending', '待处理'], ['done', '已完成'],
  ['ready', '就绪'], ['verifying', '复核中'],
  ['cancelled', '已取消'], ['canceled', '已取消'],
]);

function queue(root, lines) {
  const info = prepare(root);
  if (info.message) lines.push('> ' + info.message, '');
  const file = path.join(root, '.agents', info.action === 'migrate' ? legacy : current, 'todo.json');
  if (!fs.existsSync(file)) {
    lines.push('暂无任务清单。', '');
    return;
  }
  let { items } = readJson(root, file);
  if (!Array.isArray(items) || items.some(t => !t || typeof t !== 'object')) throw Error('Invalid queue');
  items = items.map(t => ({ ...t, status: queueState(t) }));
  if (items.some(t => t.status === 'conflict')) lines.push('> 存在 state 与 status 冲突，状态待核实。', '');
  const counts = new Map();
  const active = [];
  for (const item of items) {
    const label = states.get(item.status) || '状态未知';
    counts.set(label, (counts.get(label) || 0) + 1);
    if (!['已完成', '已取消'].includes(label)) active.push(item);
  }
  const order = [...new Set(['阻塞', '状态未知', ...states.values()])];
  const rank = t => order.indexOf(states.get(t.status) || '状态未知');
  lines.push(order.filter(k => counts.has(k)).map(k => k + ' **' + counts.get(k) + '**').join('　·　') || '暂无任务。', '');
  if (active.some(t => t.status === 'in_progress' && !t.updated_at)) {
    lines.push('> 清单中的进行中任务缺少更新日期，当前进度待核实。', '');
  }
  for (const item of active.sort((a, b) => rank(a) - rank(b))) {
    const date = item.updated_at || item.created_at;
    const stamp = /^\d{4}-\d\d-\d\d/.test(date) ? ' · ' + date.slice(0, 10) + (item.updated_at ? ' 更新' : ' 创建') : '';
    lines.push('**' + text(item.title || item.id) + '**  ',
      (states.get(item.status) || '状态未知') + '　·　' + text(item.id) + stamp, '');
    if (item.status === 'blocked') lines.push('> ' + text(item.blocked_reason || item.blocker || '尚未记录阻塞原因'), '');
  }
}

function investigations(root, lines) {
  const { temp } = runtimePaths(root);
  if (!fs.existsSync(temp)) return;
  assertSafeExistingDirectory(root, temp);
  for (const entry of fs.readdirSync(temp, { withFileTypes: true })) {
    const id = entry.name;
    if (!entry.isDirectory() || !isSafeTaskId(id) || id === 'archives') continue;
    const file = path.join(temp, id, 'path.json');
    if (!fs.existsSync(file)) continue;
    try {
      const raw = readJson(root, file);
      // Pre-schema paths are evidence only. Never coerce a broken current record.
      const old = raw.schema === undefined && raw.task_id === id && Array.isArray(raw.nodes)
        && raw.nodes.every(n => n?.node_id && typeof n.summary === 'string'
          && ['已证实','已排除','已实施','待确认'].includes(n.status));
      const { nodes } = old ? raw : readTaskPath(root, id);
      const pending = nodes.filter(n => n.status === '待确认');
      const title = path.join(temp, id, 'task.json');
      const name = fs.existsSync(title) ? readJson(root, title).title : null;
      lines.push('### ' + text(name || id) + (old ? ' · 历史记录' : ''), '');
      const counts = ['待确认', '已证实', '已排除', '已实施'].map(k => [k, nodes.filter(n => n.status === k).length]);
      lines.push(counts.filter(([,n]) => n).map(([k,n]) => k + ' ' + n).join('　·　') || '暂无排查记录。', '');
      for (const n of pending.length ? pending : nodes.slice(-1)) {
        lines.push('- **' + n.status + '**　' + text(n.summary) + (n.conclusion ? ' — ' + text(n.conclusion) : ''));
      }
      lines.push('');
    } catch {
      lines.push('> ' + text(id) + ' 的排查记录无法读取，请核对格式。', '');
    }
  }
}

function entries(content, type) {
  return parseIndexEntries(content, markers[type + '_INDEX_START'], markers[type + '_INDEX_END']);
}

function memory(root, dir, lines) {
  const { status, memory: main } = inspectFramework(root);
  if (status === 'needs_initialization') return lines.push('尚未建立主记忆。');
  if (!main || ['invalid_framework', 'memory_candidate_conflict'].includes(status)) {
    return lines.push('主记忆入口无效或存在冲突，请核对 AGENTS.md。');
  }
  assertSafeProjectFile(root, main, true);
  const content = readText(main);
  const topics = entries(content, 'TOPICS');
  if (!topics.length && !content.includes(markers.TOPICS_INDEX_START)) {
    for (const match of content.matchAll(/^```json\s*\n([\s\S]*?)^```/gm)) {
      let list;
      try { list = JSON.parse(match[1]); } catch { continue; }
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (item?.topic_key && typeof item.doc_path === 'string') {
          const title = item.standard_title || item.topic_key;
          topics.push({ label: /^\[\d+\]-\[([^\]]+)\]/.exec(title)?.[1] || title,
            href: path.relative(path.dirname(main), path.resolve(root, item.doc_path)) });
        }
      }
    }
  }
  lines.push(link('主记忆', main, dir) + '　/　' + topics.length + ' 个专题'
    + (status === 'incomplete_links' ? '　·　双向索引不完整' : ''), '');
  if (!topics.length) lines.push('未找到可识别的专题索引。');
  for (const topic of topics) {
    const file = resolveIndexedDocument(root, main, topic.href);
    if (!file) {
      lines.push('- ' + text(topic.label) + '　·　链接失效');
      continue;
    }
    const body = readText(file);
    const features = entries(body, 'FEATURES');
    const changes = entries(body, 'CHANGE').length;
    lines.push('- ' + link(topic.label, file, dir) + (changes ? '　·　' + changes + ' 条变更' : ''));
    for (const feature of features) {
      const child = resolveIndexedDocument(root, file, feature.href);
      lines.push('  - ' + (child ? link(feature.label, child, dir) : text(feature.label) + '　·　链接失效'));
    }
  }
}

function panel(root, write = false) {
  root = fs.realpathSync(root);
  const dir = path.join(root, '.codex', 'smw');
  const file = path.join(dir, '项目状态.md');
  const time = new Date().toLocaleString('sv-SE', { hour12: false }).slice(0, 16);
  const lines = ['**' + text(path.basename(root)) + '**　·　' + time + ' 快照', ''];
  try {
    const product = readProduct(root);
    if (product.status === 'ready') lines.push(link('产品现状', path.join(root, product.path), dir) + '　' + text(product.summary), '');
  } catch { lines.push('> 产品现状无法读取，请检查文件。', ''); }
  lines.push('## 任务排查', '');
  try {
    const data = report(root);
    if (data.archives.length || data.modules.length || data.open) lines.push('近 30 天　' + summary(data), '');
    if (data.invalid) lines.push('> ' + data.invalid + ' 份统计收据异常，已排除。', '');
  } catch { lines.push('> 无法读取协作统计。', ''); }
  try { queue(root, lines); } catch { lines.push('> 无法读取任务清单，请检查目录与数据格式。', ''); }
  try { investigations(root, lines); } catch { lines.push('> 无法读取排查目录。', ''); }
  lines.push('---', '', '## 项目记忆', '');
  try { memory(root, dir, lines); } catch { lines.push('无法读取项目记忆，请检查索引与访问权限。'); }
  const content = lines.join('\n') + '\n';
  if (!write) return content;
  ensureSafeDirectory(root, dir);
  assertSafeProjectFile(root, file, false);
  const marker = '<!-- smw:project-panel -->\n';
  if (fs.existsSync(file) && !readText(file).endsWith(marker)) throw Error('已存在非插件生成的项目状态文件');
  writeTextAtomic(file, content + '\n' + marker);
  return file;
}

module.exports = { panel };
if (require.main === module) {
  const [root, flag, ...rest] = process.argv.slice(2);
  if (!root || rest.length || (flag && flag !== '--write')) throw Error('用法：node scripts/project_panel.js <项目根> [--write]');
  console.log(panel(root, flag === '--write'));
}
