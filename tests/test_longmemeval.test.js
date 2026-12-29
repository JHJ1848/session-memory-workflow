'use strict';

const assert = require('node:assert/strict');
const { evaluateRecords, parseDatasetText, evaluateFile } = require('../scripts/longmemeval');

const baseRecord = {
  question_id: 'q1',
  question: 'What instrument does Ada play?',
  question_date: '2025-01-01',
  haystack_session_ids: ['sid-unrelated', 'sid-evidence'],
  haystack_dates: ['2024-01-01', '2024-02-01'],
  haystack_sessions: [
    [{ role: 'user', content: 'Ada works in accounting.' }],
    [{ role: 'assistant', content: 'Ada plays violin.' }],
  ],
  answer_session_ids: ['sid-evidence'],
  answer: 'violin',
};

function testJsonAndJsonlParsing() {
  const json = parseDatasetText(JSON.stringify([baseRecord]), 'auto');
  const jsonl = parseDatasetText(`${JSON.stringify(baseRecord)}\n`, 'auto');
  assert.equal(json.format, 'json');
  assert.equal(json.records.length, 1);
  assert.equal(jsonl.format, 'jsonl');
  assert.equal(jsonl.records.length, 1);
}

function testEvidenceScoringAndAbstentionIsolation() {
  const abstention = {
    ...baseRecord,
    question_id: 'q2_abs',
    answer_session_ids: ['sid-evidence'],
  };
  const report = evaluateRecords([baseRecord, abstention], { topK: 1 });
  assert.equal(report.run.evaluated_questions, 2);
  assert.equal(report.run.matched_sessions, 4);
  assert.equal(report.answerable.questions, 1);
  assert.equal(report.answerable.evidence_recall_at_k, 1);
  assert.equal(report.answerable.find_all_at_k, 1);
  assert.equal(report.answerable.mrr, 1);
  assert.equal(report.no_answer.questions, 1);
  assert.equal(report.unscorable_missing_evidence.questions, 0);
  assert.equal(JSON.stringify(report).includes('Ada plays violin.'), false);
  assert.equal(JSON.stringify(report).includes('sid-evidence'), false);
  assert.equal(JSON.stringify(report).includes('q2_abs'), false);
  assert.equal(JSON.stringify(report).includes('violin'), false);
}

function testMissingGoldIsNotCountedAsAnswerable() {
  const missing = { ...baseRecord, question_id: 'q3', answer_session_ids: [] };
  const report = evaluateRecords([missing], { topK: 2 });
  assert.equal(report.answerable.questions, 0);
  assert.equal(report.answerable.evidence_recall_at_k, null);
  assert.equal(report.unscorable_missing_evidence.questions, 1);
}

function streamedFiles() {
  const fs = require('node:fs'), path = require('node:path');
  const {createHash} = require('node:crypto');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'smw-stream-'));
  try {
    const file = path.join(root,'sample.json');
    for (const format of ['json','jsonl']) {
      const prefix = '\uFEFF' + (format === 'json' ? '[{"name":"' : '{"name":"');
      const first = prefix + 'x'.repeat(1048575 - Buffer.byteLength(prefix)) + '甲",' +
        JSON.stringify(baseRecord).slice(1);
      const input = first + (format === 'json' ? ',' : '\r\n') + JSON.stringify(baseRecord) +
        (format === 'json' ? ']' : '');
      fs.writeFileSync(file,input);
      const report = evaluateFile(file,{limit:1});
      assert.equal(report.input_format,format);
      assert.equal(report.run.available_questions,2);
      assert.equal(report.run.evaluated_questions,1);
      assert.equal(report.answerable.evidence_recall_at_k,1);
      assert.equal(report.run.dataset_sha256,createHash('sha256').update(input).digest('hex'));
      fs.writeFileSync(file,input.slice(0,-1));
      assert.throws(()=>evaluateFile(file,{limit:1}), /Truncated|Invalid JSONL/);
    }
    fs.writeFileSync(file,'[{"data":"do-not-print"},]');
    assert.throws(()=>evaluateFile(file,{limit:1}), e=>!e.message.includes('do-not-print'));
    assert.throws(()=>parseDatasetText('[{},]'),/array/);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
}
streamedFiles();
testJsonAndJsonlParsing();
testEvidenceScoringAndAbstentionIsolation();
testMissingGoldIsNotCountedAsAnswerable();
const { compare } = require('../scripts/longmemeval');
const measured = evaluateRecords([baseRecord], { topK: 1 });
measured.run.dataset_sha256 = 'sample';
assert.equal(compare(measured, measured).evidence_recall_delta_pp, 0);
const wrong = { ...measured, run: { ...measured.run, top_k: 2 } };
assert.throws(() => compare(measured, wrong), /top-k/);
assert.throws(() => compare(measured, { ...measured, run: { ...measured.run, dataset_sha256: 'different' } }), /停止比较/);
process.stdout.write('longmemeval tests passed\n');
