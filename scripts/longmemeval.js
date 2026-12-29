'use strict';

const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const retriever = require('../skills/project-memory/scripts/runtime/retrieval-query');

const DEFAULT_TOP_K = 5;

function positiveInteger(value, optionName) {
  if (!/^\d+$/.test(String(value))) throw new Error(`${optionName} must be a positive integer.`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`${optionName} must be a positive integer.`);
  return parsed;
}

function parseArgs(argv) {
  const options = { input: null, limit: null, topK: DEFAULT_TOP_K, format: 'auto', json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${arg} requires a value.`);
      i += 1;
      return argv[i];
    };
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--baseline') options.baseline = next();
    else if (arg === '--limit') options.limit = positiveInteger(next(), '--limit');
    else if (arg === '--top-k' || arg === '--top_k') options.topK = positiveInteger(next(), '--top-k');
    else if (arg === '--format') {
      options.format = next().toLowerCase();
      if (!['auto', 'json', 'jsonl'].includes(options.format)) throw new Error('--format must be auto, json, or jsonl.');
    } else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    else if (options.input) throw new Error('Provide exactly one input file.');
    else options.input = arg;
  }
  if (!options.help && !options.input) throw new Error('Provide a local LongMemEval JSON or JSONL file.');
  return options;
}

// The full M dataset is larger than Node's maximum string length. Decode UTF-8
// across byte boundaries and keep only the current record in memory.
function* fileChunks(file, hash) {
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const decoder = new TextDecoder('utf-8',{fatal:true});
  const fd = fs.openSync(file,'r');
  try {
    let n;
    while ((n = fs.readSync(fd,buffer,0,buffer.length,null))) {
      const bytes = buffer.subarray(0,n);
      hash?.update(bytes);
      yield decoder.decode(bytes,{stream:true});
    }
    const tail = decoder.decode();
    if (tail) yield tail;
  } finally { fs.closeSync(fd); }
}

function parseLine(text, index) {
  let value;
  try { value = JSON.parse(text); }
  catch { throw Error('Invalid JSONL record at line ' + index + '.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('JSONL record at line ' + index + ' must be an object.');
  return value;
}

function* recordsFromChunks(chunks, info) {
  let state = 'start', depth = 0, quoted = false, escape = false, parts = [];
  let seen = false, tail = '', line = 0;
  for (const chunk of chunks) {
    if (!seen) {
      const first = chunk.trimStart()[0];
      if (!first) continue;
      seen = true;
      if (!info.format || info.format === 'auto') info.format = first === '[' ? 'json' : 'jsonl';
    }
    if (info.format === 'jsonl') {
      const lines = (tail + chunk).split('\n');
      tail = lines.pop();
      for (const raw of lines) {
        line++;
        if (raw.trim()) yield parseLine(raw.trim(),line);
      }
      continue;
    }
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (!depth) {
        if (/\s/.test(c)) continue;
        if (state === 'start' && c === '[') state = 'first';
        else if ((state === 'first' || state === 'after') && c === ']') state = 'end';
        else if (state === 'after' && c === ',') state = 'next';
        else if ((state === 'first' || state === 'next') && c === '{') { start = i; depth = 1; }
        else throw Error('Expected a JSON array of objects.');
      } else if (quoted) {
        if (escape) escape = false;
        else if (c === '\\') escape = true;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        parts.push(chunk.slice(start, i + 1));
        let value;
        try { value = JSON.parse(parts.join('')); } catch { throw Error('Malformed dataset object.'); }
        parts = [];
        state = 'after';
        yield value;
      }
    }
    if (depth) parts.push(chunk.slice(start));
  }
  if (!seen) throw Error('Input file is empty.');
  if (info.format === 'jsonl') {
    if (tail.trim()) yield parseLine(tail.trim(),line+1);
  } else if (state !== 'end' || depth) throw Error('Truncated dataset.');
}

function parseDatasetText(text, format = 'auto') {
  const info = {format};
  const records = [...recordsFromChunks([String(text || '')], info)];
  return {records,format:info.format};
}

function objects(file, info = {format:'json'}, hash) {
  return recordsFromChunks(fileChunks(file,hash),info);
}

function renderSession(turns, date) {
  if (!Array.isArray(turns)) throw new Error('Each haystack session must be an array of turns.');
  const lines = [];
  if (typeof date === 'string' && date.trim()) lines.push(`## Session date: ${date.trim()}`);
  for (const turn of turns) {
    if (!turn || typeof turn !== 'object' || typeof turn.content !== 'string') {
      throw new Error('Each session turn must contain string role and content fields.');
    }
    const role = typeof turn.role === 'string' && turn.role.trim() ? turn.role.trim() : 'unknown';
    lines.push(`### ${role}`, turn.content);
  }
  return lines.join('\n');
}

// Only the question, raw turns and dates enter the scorer. Gold labels are used after sorting.
function rankSessions(question, sessions, dates, engine = retriever) {
  const plan = engine.analyzeQuery({ query: question });
  const ranked = [];
  for (let i = 0; i < sessions.length; i++) {
    const rendered = renderSession(sessions[i], dates?.[i]);
    const evaluated = engine.evaluateDocument(rendered, plan);
    if (evaluated.matched) {
      ranked.push({ index: i, score: evaluated.score, evidenceLines: evaluated.evidence_lines || [], rank:0, content:rendered });
    }
  }
  const sorted = engine.rankCandidates ? engine.rankCandidates(ranked,plan) : ranked.sort((a, b) => b.score - a.score);
  return sorted.map(({index,score,evidenceLines}) => ({index,score,evidenceLines}));
}

function quantile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)];
}

function average(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function makeDiagnostics() {
  return { latencies: [], matchedSessions: 0, evidenceLines: 0, evidenceCharacters: 0 };
}

function addTopKDiagnostics(bucket, topCandidates, latencyMs) {
  bucket.latencies.push(latencyMs);
  bucket.matchedSessions += topCandidates.length;
  for (const candidate of topCandidates) {
    bucket.evidenceLines += candidate.evidenceLines.length;
    bucket.evidenceCharacters += candidate.evidenceLines.reduce((sum, line) => sum + line.text.length, 0);
  }
}

function summarizeDiagnostics(bucket, questions, topK) {
  return {
    questions,
    top_k: topK,
    average_latency_ms: average(bucket.latencies),
    p95_latency_ms: quantile(bucket.latencies, 0.95),
    average_matched_sessions_at_k: questions ? bucket.matchedSessions / questions : null,
    average_evidence_lines_at_k: questions ? bucket.evidenceLines / questions : null,
    average_evidence_characters_at_k: questions ? bucket.evidenceCharacters / questions : null,
  };
}

function evaluateRecords(records, options = {}) {
  if (!Array.isArray(records)) throw new Error('Records must be an array.');
  return evaluateIterable(records,options);
}

function evaluateIterable(records, options) {
  const topK = options.topK ?? DEFAULT_TOP_K;
  const limit = options.limit ?? null;
  if (!Number.isSafeInteger(topK) || topK < 1) throw new Error('topK must be a positive integer.');
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1)) throw new Error('limit must be a positive integer.');

  let available = 0;
  const answerable = { recall: [], findAll: [], reciprocalRank: [], ...makeDiagnostics() };
  const noAnswer = makeDiagnostics();
  const unscorable = makeDiagnostics();
  const questionLatencies = [];
  let totalSessions = 0;
  let matchedSessions = 0;
  let retrievalElapsedMs = 0;

  for (const record of records) {
    const recordIndex = available++;
    // Still validate the container and hash the whole input when only scoring a prefix.
    if (limit !== null && recordIndex >= limit) continue;
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error(`Record ${recordIndex + 1} must be an object.`);
    }
    if (typeof record.question !== 'string' || !record.question.trim()) {
      throw new Error(`Record ${recordIndex + 1} is missing a non-empty question.`);
    }
    if (!Array.isArray(record.haystack_sessions) || !Array.isArray(record.haystack_session_ids)) {
      throw new Error(`Record ${recordIndex + 1} is missing haystack session arrays.`);
    }
    if (record.haystack_session_ids.length !== record.haystack_sessions.length) {
      throw new Error(`Record ${recordIndex + 1} has mismatched session and session-id counts.`);
    }
    if (!Array.isArray(record.answer_session_ids)) {
      throw new Error(`Record ${recordIndex + 1} is missing answer_session_ids.`);
    }
    if (typeof record.question_id !== 'string') {
      throw new Error(`Record ${recordIndex + 1} is missing question_id.`);
    }
    if (record.haystack_dates !== undefined && (!Array.isArray(record.haystack_dates) || record.haystack_dates.length !== record.haystack_sessions.length)) {
      throw new Error(`Record ${recordIndex + 1} has mismatched haystack_dates.`);
    }

    const started = performance.now();
    const ranked = rankSessions(record.question, record.haystack_sessions, record.haystack_dates);
    const latencyMs = performance.now() - started;
    retrievalElapsedMs += latencyMs;
    questionLatencies.push(latencyMs);
    totalSessions += record.haystack_sessions.length;
    matchedSessions += ranked.length;
    const topCandidates = ranked.slice(0, topK);

    // IDs and answer labels are consulted only after retrieval and ranking are complete.
    const isAbstention = record.question_id.endsWith('_abs');
    const goldIds = new Set(record.answer_session_ids.map((id) => String(id)));
    if (isAbstention) {
      addTopKDiagnostics(noAnswer, topCandidates, latencyMs);
      continue;
    }
    if (!goldIds.size) {
      addTopKDiagnostics(unscorable, topCandidates, latencyMs);
      continue;
    }

    const retrievedTopIds = new Set(topCandidates.map((candidate) => String(record.haystack_session_ids[candidate.index])));
    const relevantRanks = ranked.findIndex((candidate) => goldIds.has(String(record.haystack_session_ids[candidate.index])));
    let found = 0;
    for (const id of goldIds) if (retrievedTopIds.has(id)) found += 1;
    answerable.recall.push(found / goldIds.size);
    answerable.findAll.push(found === goldIds.size ? 1 : 0);
    answerable.reciprocalRank.push(relevantRanks === -1 ? 0 : 1 / (relevantRanks + 1));
    addTopKDiagnostics(answerable, topCandidates, latencyMs);
  }

  return {
    benchmark: 'LongMemEval session-level retrieval',
    retriever: 'session-memory-workflow analyzeQuery + evaluateDocument + rankCandidates',
    input_format: options.format || 'json',
    run: {
      available_questions: available,
      evaluated_questions: questionLatencies.length,
      requested_limit: limit,
      top_k: topK,
      total_sessions: totalSessions,
      matched_sessions: matchedSessions,
      retrieval_elapsed_ms: retrievalElapsedMs,
      average_latency_ms: average(questionLatencies),
      p95_latency_ms: quantile(questionLatencies, 0.95),
    },
    answerable: {
      questions: answerable.recall.length,
      evidence_recall_at_k: average(answerable.recall),
      find_all_at_k: average(answerable.findAll),
      mrr: average(answerable.reciprocalRank),
      average_latency_ms: average(answerable.latencies),
      p95_latency_ms: quantile(answerable.latencies, 0.95),
      average_matched_sessions_at_k: answerable.recall.length ? answerable.matchedSessions / answerable.recall.length : null,
      average_evidence_lines_at_k: answerable.recall.length ? answerable.evidenceLines / answerable.recall.length : null,
      average_evidence_characters_at_k: answerable.recall.length ? answerable.evidenceCharacters / answerable.recall.length : null,
    },
    no_answer: summarizeDiagnostics(noAnswer, noAnswer.latencies.length, topK),
    unscorable_missing_evidence: summarizeDiagnostics(unscorable, unscorable.latencies.length, topK),
    metric_notes: {
      evidence_recall_at_k: 'Per-answerable-question fraction of answer_session_ids present among the top-k matched sessions, averaged across answerable questions.',
      find_all_at_k: 'Fraction of answerable questions whose complete answer_session_ids set appears among the top-k matched sessions.',
      mrr: 'Mean reciprocal rank of the first matched evidence session; unmatched evidence contributes zero.',
      evidence_amount: 'Counts the evidence lines and JavaScript string characters returned by evaluateDocument within top-k matched sessions.',
      abstention: 'Question IDs ending in _abs are reported separately, regardless of answer_session_ids; no answer correctness is inferred.',
      scope: 'Isolates query analysis and session scoring; it does not emulate indexed-document roles, trust/validity ranking, or linked-memory expansion in full retrieve. It is not final-answer QA accuracy or a project-user latency estimate.',
    },
  };
}

function compare(current, baseline) {
  const same = ['dataset_sha256', 'evaluated_questions', 'total_sessions', 'top_k']
    .every(name => current.run[name] === baseline?.run?.[name]);
  if (!same || !current.run.dataset_sha256 || current.benchmark !== baseline.benchmark
    || !current.answerable.questions || current.answerable.questions !== baseline.answerable?.questions
    || current.no_answer.questions !== baseline.no_answer?.questions) {
    throw Error('基准数据、题量、评分范围或 top-k 不一致，停止比较。');
  }
  const delta = name => {
    const previous = baseline.answerable[name];
    if (!Number.isFinite(previous) || previous < 0 || previous > 1) throw Error('缺少有效基准指标。');
    return current.answerable[name] - previous;
  };
  return {
    evidence_recall_delta_pp: delta('evidence_recall_at_k') * 100,
    find_all_delta_pp: delta('find_all_at_k') * 100,
    mrr_delta: delta('mrr'),
  };
}

function formatHuman(report) {
  const pct = (value) => value === null ? 'n/a' : `${(value * 100).toFixed(2)}%`;
  const ms = (value) => value === null ? 'n/a' : `${value.toFixed(3)} ms`;
  const lines = [
    'LongMemEval session-level retrieval',
    `Evaluated ${report.run.evaluated_questions}/${report.run.available_questions} questions; top-k=${report.run.top_k}; sessions=${report.run.total_sessions}; matched=${report.run.matched_sessions}.`,
    `Answerable (${report.answerable.questions}): evidence recall@k ${pct(report.answerable.evidence_recall_at_k)}, find-all@k ${pct(report.answerable.find_all_at_k)}, MRR ${report.answerable.mrr === null ? 'n/a' : report.answerable.mrr.toFixed(4)}.`,
    `Latency: mean ${ms(report.run.average_latency_ms)}, p95 ${ms(report.run.p95_latency_ms)}. Top-k evidence: ${report.answerable.average_evidence_lines_at_k ?? 'n/a'} lines and ${report.answerable.average_evidence_characters_at_k ?? 'n/a'} characters per answerable question.`,
    `No-answer (${report.no_answer.questions}): ${report.no_answer.average_matched_sessions_at_k ?? 'n/a'} matched sessions and ${report.no_answer.average_evidence_lines_at_k ?? 'n/a'} evidence lines per question (diagnostic only).`,
    `Unscorable / missing evidence (${report.unscorable_missing_evidence.questions}): kept separate from answerable metrics.`,
    'No answer text, session text, or identifiers are included in this report.',
  ];
  if (report.comparison) {
    const diff = report.comparison;
    lines.push('相对基准的变化　召回率 ' + diff.evidence_recall_delta_pp.toFixed(2) +
      ' 个百分点　找全率 ' + diff.find_all_delta_pp.toFixed(2) + ' 个百分点　MRR ' + diff.mrr_delta.toFixed(4));
  }
  return lines.join('\n');
}

function usage() {
  return [
    'Usage: node scripts/longmemeval.js <dataset.json|dataset.jsonl> [options]',
    '',
    'Options:',
    '  --limit N       Evaluate only the first N records.',
    `  --top-k N       Evaluate evidence among the first N matched sessions (default: ${DEFAULT_TOP_K}).`,
    '  --format FMT    auto, json, or jsonl (default: auto).',
    '  --json          Print aggregate JSON only; no question/session text or IDs.',
    '  --baseline FILE Compare with an aggregate JSON result on the identical data, limit and k.',
    '  --help          Show this help.',
  ].join('\n');
}

function evaluateFile(file, options = {}) {
  const hash = createHash('sha256');
  const info = {format:options.format || 'auto'};
  const report = evaluateIterable(objects(file,info,hash),options);
  report.run.dataset_sha256 = hash.digest('hex');
  report.input_format = info.format;
  return report;
}

function main(argv = process.argv.slice(2)) {
  try {
    const options = parseArgs(argv);
    if (options.help) {
      process.stdout.write(`${usage()}\n`);
      return 0;
    }
    const report = evaluateFile(options.input, options);
    if (options.baseline) {
      const previous = fs.readFileSync(options.baseline, 'utf8').replace(/^\uFEFF/, '');
      report.comparison = compare(report, JSON.parse(previous));
    }
    process.stdout.write(options.json ? `${JSON.stringify(report, null, 2)}\n` : `${formatHuman(report)}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`LongMemEval evaluation failed: ${error.message}\n`);
    return 1;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = { parseArgs, parseDatasetText, objects, renderSession, rankSessions, evaluateRecords, evaluateFile, compare, main };
