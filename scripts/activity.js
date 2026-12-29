#!/usr/bin/env node
'use strict';

const { parseArgs } = require('node:util');
const { sources, record, report, MODES, FIELDS } = require('../skills/project-memory/scripts/runtime/activity');
const { fs, path, readText, ensureSafeDirectory, assertSafeProjectFile, writeTextAtomic, resolveProjectRoot }
  = require('../skills/project-memory/scripts/runtime/filesystem');

const number = value => value === null ? '—' : value.toLocaleString('zh-CN');
const percent = value => value === null ? '—' : number(value) + '%';
const duration = ms => {
  if (ms === null) return '—';
  if (ms < 60000) return Math.round(ms / 100) / 10 + ' 秒';
  if (ms < 3600000) return Math.round(ms / 6000) / 10 + ' 分';
  return Math.round(ms / 360000) / 10 + ' 时';
};
const delta = (n, unit = '%') => n === null ? '—' : (n > 0 ? '+' : '') + number(n) + unit;
const stamp = '_由 SMW 本地统计生成，刷新时替换。_';
const label = key => key === 'unknown' ? '未归属' : key.replace(/_/g, '\\_');

function summary(data) {
  const t = data.total;
  return '**验收 ' + t.accepted + '**　失败 ' + t.failed + '　取消 ' + t.cancelled +
    '　收据在途 ' + data.open + '　·　交付中位 ' + duration(t.median_ms) + '（' + t.timed_n + ' 项有起止时间）';
}

function table(rows, heading) {
  if (!rows.length) return ['尚无收尾记录。', ''];
  return [
    '| ' + heading + ' | ' + (heading === '方式' ? '验收' : 'SMW / 总验收') + ' | 失败 / 取消 | 一次通过 | 中位 / P90 | Token 中位 | 转手中位 |',
    '|---|---:|---:|---:|---:|---:|---:|',
    ...rows.map(r => '| ' + label(r.name || r.key) + ' | ' + (heading === '方式' ? '' : r.smw_accepted + ' / ') + r.accepted + ' | ' + r.failed + ' / ' + r.cancelled +
      ' | ' + percent(r.first_pass_pct) + ' (' + r.first_pass_n + ') | ' + duration(r.median_ms) + ' / ' +
      duration(r.p90_ms) + ' | ' + number(r.median_tokens) + ' (' + r.tokens_n + ') | ' +
      number(r.median_handoffs) + ' (' + r.handoffs_n + ') |'),
    '',
  ];
}

function render(data) {
  const t = data.total;
  const lines = ['# 协作月报 · ' + data.period.label, '', summary(data), '',
    '验收率 ' + percent(t.accepted_pct) + '　·　一次通过 ' + percent(t.first_pass_pct) +
    '　·　有用量记录 ' + t.tokens_n + '/' + t.accepted + '　·　补录 ' + t.backfilled, ''];
  const q = data.queue;
  const {documented,with_outcome,changes} = data.coverage;
  if (documented) lines.push('本期归档涉及 ' + documented + ' 项任务，有本期收尾依据 ' + with_outcome +
    ' 项，其余 ' + (documented-with_outcome) + ' 项状态未知，可能跨月。', '');
  if (q) {
    lines.push('队列另有完成 ' + q.done + '、失败 ' + q.failed + '、取消 ' + q.cancelled +
      '。当前在途 ' + q.in_progress + '、阻塞 ' + q.blocked + '。队列完成不代表已验收。', '');
    if (q.unreadable) lines.push('有 ' + q.unreadable + ' 份队列不可读取，仅列出可核实的部分。', '');
    if (q.undated || q.conflict || q.duplicate || q.linked) lines.push('队列全量核对　缺结束日期 ' + q.undated +
      '　冲突 ' + q.conflict + '　重复 ' + q.duplicate + '　已关联收据 ' + q.linked + '。不重复计入本期。', '');
    for (const m of q.modules) lines.push('- ' + label(m.key) + '　队列完成 ' + m.done + '，失败 ' + m.failed + '，取消 ' + m.cancelled);
  }
  if (!t.accepted && !t.failed && !t.cancelled) lines.push('没有可核实的交付收据，无法判断本期实际完成量。');
  lines.push('', '## 项目记忆', '');
  for (const m of data.archives) lines.push('- ' + label(m.key) + '　归档涉及 ' + m.tasks + ' 个任务');
  for (const m of data.changes || []) lines.push('- ' + label(m.key) + '　按文件日期找到 ' + m.files + ' 份变更');
  if (changes?.legacy) lines.push('本期含旧布局变更 ' + changes.legacy + ' 份。无法确定模块的文件列为未归属。');
  if (changes?.undated) lines.push('另有 ' + changes.undated + ' 份变更文件名无有效日期，不能归入指定月份。');
  if (changes?.ignored) lines.push('跳过 ' + changes.ignored + ' 个无法安全识别的目录或链接。');
  lines.push('归档任务与变更文件可能重叠，两者都不作为验收次数。', '');
  const labels = {tokens:'Token', reworks:'返工', handoffs:'转手', reviews:'复核', corrections:'有效纠偏',
    review_tokens:'复核 Token', recurrences:'问题复发', reuses:'历史复用'};
  lines.push('## 已记录的投入与复核', '', '验收任务返工率 ' + percent(t.rework_pct) + '。以下合计含失败和取消任务，括号内为有记录的任务数。', '');
  for (const [k,v] of Object.entries(t.observations)) if (v.n) lines.push('- ' + labels[k] + '　' + number(v.sum) + ' (' + v.n + ')');
  if (!t.observations.reviews.n || !t.observations.corrections.n || !t.observations.review_tokens.n)
    lines.push('复核记录不完整，暂不能估计纠偏收益和成本。');
  lines.push('');
  if (data.invalid) lines.push('> 已排除 ' + data.invalid + ' 项格式或时间异常的数据源，请核实。', '');
  if (t.accepted) lines.push('按约定验收依据分为测试 ' + t.proof.test + '、复核 ' + t.proof.review +
    '、用户确认 ' + t.proof.user + '、现场验收 ' + t.proof.field + '。', '');
  lines.push('## 业务模块', '', ...table(data.modules, '模块'),
    '## 专业方向', '', ...table(data.directions, '方向'),
    '## 协作方式', '', ...table(data.modes.map(row => ({ ...row, name: MODES[row.key] })), '方式'),
    '## 同类任务对照', '',
    '专业方向相对各对照组的差异。正数表示更快、更省或通过率更高。每项双方至少 ' +
    data.minimum_n + ' 份有效数据，缺失或分母为零显示 —。', '');
  const comparable = data.comparisons.filter(c => c.smw.accepted && c.baseline.accepted);
  if (!comparable.length) lines.push('缺少同模块、同组的验收样本，暂不能判断提效。', '');
  else {
    lines.push('| 模块 / 同组 | 对照 | 验收数 | 耗时中位 | 用时减少 | Token 减少 | 一次通过变化 |',
      '|---|---|---:|---:|---:|---:|---:|');
    for (const c of comparable) {
      lines.push('| ' + label(c.module) + ' / ' + label(c.group) + ' | ' + MODES[c.mode] + ' | ' +
        c.smw.accepted + ' / ' + c.baseline.accepted + ' | ' + duration(c.smw.median_ms) +
        ' / ' + duration(c.baseline.median_ms) + ' | ' + delta(c.time_reduction_pct) + ' | ' +
        delta(c.token_reduction_pct) + ' | ' + delta(c.first_pass_delta_pp, ' 个百分点') + ' |');
    }
    lines.push('', '验收数和耗时均先列专业方向，再列对照方式。同组差异只能作为观察结果，不能据此认定因果。', '');
  }
  lines.push('## 口径', '',
    '- 按完成时间统计，UTC ' + data.period.from.slice(0, 16).replace('T', ' ') + ' 至 ' +
      data.period.until.slice(0, 16).replace('T', ' ') + '。未分组 ' + data.ungrouped + ' 项仅计入描述统计。',
    '- 每项只归一个主模块。验收率按已验收和失败计算。耗时含等待，P90 表示约九成验收任务在该时长内完成。',
    '- 一次通过表示已验收任务中记录了零次返工的比例。括号表示可用样本量，未采集的指标不当作零。',
    '- 仅覆盖本地可核对的收据、归档和队列。检索基准与真实交付分别评估。', '', stamp, '');
  return lines.join('\n');
}

function writeReport(root, data) {
  const dir = ensureSafeDirectory(root, path.join(root, '.codex', 'smw'));
  const file = assertSafeProjectFile(root, path.join(dir, '协作月报-' + data.period.label + '.md'), false);
  if (fs.existsSync(file) && !readText(file).trimEnd().endsWith(stamp)) throw Error('已有用户文档，未覆盖。');
  writeTextAtomic(file, render(data));
  return file;
}

function main(argv) {
  const [command, ...args] = argv;
  const start = ['task', 'module', 'direction', 'mode', 'group'];
  const finish = ['task', 'result', 'proof', ...FIELDS];
  const fields = { start, finish, record: [...start, ...finish, 'started', 'ended'],
    report: ['month'], status: [] };
  if (!Object.hasOwn(fields, command)) throw Error('用法 activity.js report|status|record|start|finish --workspace <项目根>');
  const options = Object.fromEntries(['workspace', ...fields[command]].map(k => [k, { type: 'string' }]));
  if (command === 'report') Object.assign(options, { write: { type: 'boolean' }, json: { type: 'boolean' } });
  const { values } = parseArgs({ args, options });
  if (!values.workspace) throw Error('需要 --workspace <项目根>。');
  const root = fs.realpathSync(resolveProjectRoot(values.workspace));
  if (command === 'report') {
    if (values.write && values.json) throw Error('请选择 --write 或 --json。');
    const data = report(root, values.month);
    return values.json ? data : values.write ? writeReport(root, data) : render(data);
  }
  if (command === 'status') return sources(root);
  return record(root, command, values);
}

if (require.main === module) {
  try {
    const output = main(process.argv.slice(2));
    console.log(typeof output === 'string' ? output : JSON.stringify(output, null, 2));
  } catch (e) {
    console.error('activity: ' + e.message);
    process.exitCode = 1;
  }
}
module.exports = { main, summary, render };
