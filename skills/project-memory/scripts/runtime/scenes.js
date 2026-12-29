'use strict';

const { VALIDITY_VALUES } = require('./constants');
const { parseHeadings } = require('./markdown-outline');

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// A filename, a last verification and a review deadline are not effective dates.
function periodAt({ from, until, conflict, state }, asOf) {
  if (conflict) return 'conflict';
  if ((from && asOf < from) || (until && asOf > until)) return 'outside';
  if (from && (until || state === 'active')) return 'within';
  return 'unknown';
}

// Only the metadata before the first subsection describes this scene.
function* readScenes(content, today = new Date().toISOString().slice(0, 10)) {
  const lines = content.split(/\r?\n/);
  const headings = parseHeadings(content).filter(h => h.level <= 3);
  for (const [index, heading] of headings.entries()) {
    if (heading.level !== 3) continue;
    const next = headings[index + 1];
    const section = lines.slice(heading.line, next ? next.line - 1 : lines.length);
    const fields = new Map();
    let conflict = false;
    for (const line of section) {
      if (line.startsWith('#### ')) break;
      const match = line.match(/^- ([^:：]+)[:：]\s*(.*)$/);
      if (!match) continue;
      const [, key, value] = match;
      if (!fields.has(key)) fields.set(key, value.trim());
      else if (['生效日期', '结束日期', '适用范围', '有效性', '替代关系'].includes(key) && fields.get(key) !== value.trim()) conflict = true;
    }
    const declared = fields.get('有效性');
    if (!VALIDITY_VALUES.has(declared)) continue;
    const link = fields.get('替代关系');
    const replacement = link && link !== '无' ? link : null;
    const review = fields.get('复核日期');
    const due = isDate(review) && review <= today;
    const from = fields.get('生效日期');
    const until = fields.get('结束日期');
    conflict ||= Boolean((from && !isDate(from)) || (until && !isDate(until)) ||
      (from && until && from > until) || (replacement && declared === 'active'));
    let state = declared;
    if (replacement) state = 'superseded';
    else if (conflict) state = 'needs-review';
    else if (declared === 'active') {
      if (until && until < today) state = 'historical';
      else if (from && from > today) state = 'not_yet_effective';
      else if (due) state = 'needs-review';
    }
    yield { heading, section, fields, declared, replacement, review, due, state, from, until, conflict };
  }
}

module.exports = { readScenes, isDate, periodAt };
