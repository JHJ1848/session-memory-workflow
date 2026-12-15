'use strict';

const { VALIDITY_VALUES } = require('./constants');
const { parseHeadings } = require('./markdown-outline');

// Only the metadata before the first subsection describes this scene.
function* readScenes(content, today = new Date().toISOString().slice(0, 10)) {
  const lines = content.split(/\r?\n/);
  const headings = parseHeadings(content).filter(h => h.level <= 3);
  for (const [index, heading] of headings.entries()) {
    if (heading.level !== 3) continue;
    const next = headings[index + 1];
    const section = lines.slice(heading.line, next ? next.line - 1 : lines.length);
    const fields = new Map();
    for (const line of section) {
      if (line.startsWith('#### ')) break;
      const match = line.match(/^- ([^:]+):\s*(.*)$/);
      if (match && !fields.has(match[1])) fields.set(match[1], match[2].trim());
    }
    const declared = fields.get('有效性');
    if (!VALIDITY_VALUES.has(declared)) continue;
    const link = fields.get('替代关系');
    const replacement = link && link !== '无' ? link : null;
    const review = fields.get('复核日期');
    const due = /^\d{4}-\d{2}-\d{2}$/.test(review) && review <= today;
    let state = declared;
    if (replacement) state = 'superseded';
    else if (due && declared === 'active') state = 'needs-review';
    yield { heading, section, fields, declared, replacement, review, due, state };
  }
}

module.exports = { readScenes };
