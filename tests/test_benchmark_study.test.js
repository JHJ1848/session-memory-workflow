'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { study, objects, cases, score } = require('../benchmarks/retrieval');

test('compact Chinese handoffs preserve both the action and the limiting condition', () => {
  const data = require('../benchmarks/handoff').exercise();
  assert.equal(data.preserved, data.total);
  assert.equal(data.first, data.total);
  assert.equal(data.lunch.visible, true);
  assert.equal(data.rows.find(r=>r.title==='凭证核销').status, 'active');
  assert.equal(data.rows.find(r=>r.title==='批量续传').status, 'pending_acceptance');
  assert.ok(data.rows.every(r=>r.isolated && r.text.length<=420));
});

const sample = { conversation: {
  session_2: [{dia_id:'D2:1', speaker:'L', text:'Blue\napple.'}],
  session_1: [{dia_id:'D1:1', speaker:'L', text:'No matching word.'}],
  session_2_date_time: '2025-01-01',
}, qa: [
  {question:'apple', category:1, evidence:['D2:1', 'D2:1']},
  {question:'apple', category:5, evidence:['D2:1']},
  {question:'apple', category:2, evidence:['D1:1','D9:8']},
  {question:'apple', category:3, evidence:[]},
] };

test('LoCoMo counts sessions once, excludes invalid gold and keeps text out of output', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-study-'));
  t.after(() => require('../skills/project-memory/scripts/runtime/filesystem').removeOwnedDirectory(os.tmpdir(),root));
  const file = path.join(root, 'fixture.json');
  fs.writeFileSync(file, JSON.stringify([sample]));
  const r = await study('locomo', file, path.resolve(__dirname, '..'));
  assert.equal(r.seen, 4);
  assert.deepEqual(r.skipped, {abstention:0, adversarial:1, unresolved:1, missing:1});
  assert.equal(r.all.questions,1);
  assert.equal(r.all.current.full,1);
  assert.equal(r.all.current.excerptHits,1);
  assert.equal(r.all.current.markedSessions,1);
  assert.equal(r.all.lostExcerpt,0);
  const lexical = await study('locomo',file,'--lexical');
  assert.equal(lexical.baseline,'lexical');
  assert.deepEqual(lexical.all.current,r.all.current);
  assert.deepEqual(lexical.budget.find(b=>b.k===5), {k:5,full:1,recall:1,meanChars:r.all.current.meanChars});
  assert.doesNotMatch(JSON.stringify(r), /apple|D2:1/);
});

test('an eligible session can rank first while its evidence is missing from the excerpt', () => {
  const [c] = cases('locomo',sample);
  const engine = { analyzeQuery: q => q, evaluateDocument(text) {
    assert.doesNotMatch(text,/D2:1|has_answer/);
    return {matched:true, score:text.includes('apple') ? 2 : 1, evidence_lines:[{lineNumber:1,text:'header'}]};
  }};
  const r = score(c,engine);
  assert.equal(r.full,1);
  assert.equal(r.excerptHits,0);
  assert.equal(r.selectedMarked,1);
});

test('array reader handles chunk boundaries, quotes, braces and a truncated array', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'smw-chunks-'));
  t.after(() => require('../skills/project-memory/scripts/runtime/filesystem').removeOwnedDirectory(os.tmpdir(),root));
  const file = path.join(root, 'fixture.json');
  const data = [{text:'x'.repeat(1048565)+'"}你好\\{'}, {inner:[{obj:{}}]}];
  fs.writeFileSync(file,JSON.stringify(data));
  const values = [];
  for await (const item of objects(file)) values.push(item);
  assert.deepEqual(values,data);
  fs.writeFileSync(file,'[{"field":123}');
  await assert.rejects(async () => { for await (const item of objects(file)) void item; }, /Truncated/);
});
