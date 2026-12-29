'use strict';

// Offline paired study. No dataset content, task identifiers or absolute paths in reports.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { objects, rankSessions } = require('../scripts/longmemeval');

const K = 5;
const scorer = 'skills/project-memory/scripts/runtime/retrieval-query.js';

async function* beam(folder) {
  for (let i = 1; i <= 20; i++) {
    const read = (part, flat) => {
      const nested = path.join(folder,String(i),part+'.json');
      return JSON.parse(fs.readFileSync(fs.existsSync(nested) ? nested : path.join(folder,i+'-'+flat+'.json'),'utf8'));
    };
    yield {chat:read('chat','chat'), probes:read('probing_questions/probing_questions','probing_questions')};
  }
}

function* cases(dataset, sample) {
  if (dataset === 'beam') {
    const sessions = sample.chat.flatMap(b => b.turns);
    const ids = sessions.map((_,i) => i);
    const index = new Map();
    sessions.forEach((turns,i) => turns.forEach(t => {
      if (!Number.isSafeInteger(t.id) || index.has(t.id)) throw Error('Ambiguous BEAM reference.');
      index.set(t.id,i);
    }));
    for (const [category,questions] of Object.entries(sample.probes)) for (const q of questions) {
      const source = q.source_chat_ids;
      const refs = new Set(Array.isArray(source) ? source : Object.values(source || {}).flat());
      const gold = new Set([...refs].map(ref => index.get(ref)));
      yield { question:q.question, category:category.replaceAll('_','-'), sessions, ids, gold,
        dates:sessions.map(t => t[0]?.time_anchor), annotated:(i,j) => refs.has(sessions[i][j].id),
        skip:category === 'abstention' ? 'abstention' : gold.has(undefined) ? 'unresolved' : null };
    }
    return;
  }
  if (dataset === 'longmemeval') {
    const ids = sample.haystack_session_ids;
    if (!Array.isArray(ids) || ids.length !== sample.haystack_sessions?.length ||
        !Array.isArray(sample.answer_session_ids) || typeof sample.question_id !== 'string') {
      throw Error('Invalid LongMemEval sample.');
    }
    yield { question: sample.question, sessions: sample.haystack_sessions, dates: sample.haystack_dates,
      ids, gold: new Set(sample.answer_session_ids), category: sample.question_type,
      skip: sample.question_id.endsWith('_abs') ? 'abstention' : null };
    return;
  }
  const chat = sample.conversation;
  const keys = Object.keys(chat).filter(k => /^session_\d+$/.test(k))
    .sort((a,b) => Number(a.slice(8)) - Number(b.slice(8)));
  const index = new Map();
  const turns = keys.map(key => chat[key].map(t => {
    if (!t.dia_id || index.has(t.dia_id)) throw Error('Invalid LoCoMo turn ID.');
    index.set(t.dia_id, key);
    return { role: t.speaker, content: t.text };
  }));
  const dates = keys.map(key => chat[key + '_date_time']);
  for (const q of sample.qa) {
    const refs = new Set(q.evidence || []);
    const gold = new Set([...refs].map(ref => index.get(ref)));
    yield { question: q.question, category: 'category-' + q.category, sessions: turns, ids: keys,
      dates, gold, skip: q.category === 5 ? 'adversarial' : gold.has(undefined) ? 'unresolved' : null,
      annotated: (i, j) => refs.has(chat[keys[i]][j].dia_id) };
  }
}

// Map the scorer's 1-based text line positions back to turns without searching for the answer.
// A title, speaker header or session date alone is not a hit.
function turnLines(c, i) {
  const lines = new Set();
  let line = c.dates?.[i]?.trim() ? 2 : 1;
  for (const [j,t] of c.sessions[i].entries()) {
    const parts = t.content.split('\n');
    line += (t.role || 'unknown').trim().split('\n').length;
    if (c.annotated ? c.annotated(i,j) : t.has_answer === true) {
      parts.forEach((s,n) => { if (s.trim()) lines.add(line + n); });
    }
    line += parts.length;
  }
  return lines;
}

// Change the read budget only after ranking. Never feed labels into the retriever.
const budgets = [1,3,5,10,20];
function recordBudget(c, ranked, totals) {
  const hits = new Set();
  let chars = 0, seen = 0;
  for (const row of totals) {
    while (seen < Math.min(row.k,ranked.length)) {
      const session = ranked[seen++];
      const id = c.ids[session.index];
      if (c.gold.has(id)) hits.add(id);
      for (const line of session.evidenceLines) chars += line.text.length;
    }
    row.full += Number(hits.size===c.gold.size);
    row.recall += hits.size/c.gold.size;
    row.chars += chars;
  }
}

function score(c, engine, totals) {
  const ranked = rankSessions(c.question, c.sessions, c.dates, engine);
  if (totals) recordBudget(c,ranked,totals);
  const top = ranked.slice(0, K);
  const hits = new Set(top.map(v => c.ids[v.index]).filter(id => c.gold.has(id)));
  const first = ranked.findIndex(v => c.gold.has(c.ids[v.index]));
  const allRanked = new Set(ranked.map(v => c.ids[v.index]));
  const selected = new Set(), excerpts = new Set();
  let marked = 0;
  for (const id of c.gold) {
    const i = c.ids.indexOf(id);
    if (c.ids.lastIndexOf(id) !== i) continue;
    const markedLines = turnLines(c, i);
    if (!markedLines.size) continue;
    marked++;
    if (hits.has(id)) selected.add(i);
    if (top.find(v => v.index === i)?.evidenceLines.some(l => markedLines.has(l.lineNumber))) excerpts.add(i);
  }
  return {
    recall: hits.size / c.gold.size, full: Number(hits.size === c.gold.size),
    rr: first < 0 ? 0 : 1 / (first + 1),
    missedUnranked: Number([...c.gold].some(id => !allRanked.has(id))),
    marked, selectedMarked: selected.size, excerptHits: excerpts.size, selected, excerpts,
    full3: Number(new Set(top.slice(0, 3).map(v => c.ids[v.index]).filter(id => c.gold.has(id))).size === c.gold.size),
    chars: top.reduce((s,v) => s + v.evidenceLines.reduce((n,l) => n + l.text.length, 0), 0),
  };
}

function metrics(rows) {
  const sum = name => rows.reduce((n,r) => n + r[name], 0);
  const avg = name => rows.length ? +(sum(name) / rows.length).toFixed(7) : null;
  return { recall5: avg('recall'), full: sum('full'), mrr: avg('rr'), meanChars: avg('chars'),
    unranked: sum('missedUnranked'), rankedOutside5: rows.length - sum('full') - sum('missedUnranked'),
    full3: sum('full3'), markedSessions: sum('marked'), selectedMarked: sum('selectedMarked'), excerptHits: sum('excerptHits') };
}

function summarize(rows) {
  let common = 0, lostExcerpt = 0, gainedExcerpt = 0;
  for (const {old, current} of rows) {
    for (const i of old.selected) {
      if (!current.selected.has(i)) continue;
      common++;
      if (old.excerpts.has(i) && !current.excerpts.has(i)) lostExcerpt++;
      if (!old.excerpts.has(i) && current.excerpts.has(i)) gainedExcerpt++;
    }
  }
  return { questions: rows.length, overK: rows.filter(r => r.evidenceCount > K).length,
    common, lostExcerpt, gainedExcerpt,
    old: metrics(rows.map(r => r.old)), queryOnly: metrics(rows.map(r => r.queryOnly)),
    current: metrics(rows.map(r => r.current)),
    gained: rows.filter(r => !r.old.full && r.current.full).length,
    lost: rows.filter(r => r.old.full && !r.current.full).length };
}

async function study(dataset, file, previous, limit = Infinity) {
  if (!['longmemeval','locomo','beam'].includes(dataset) || !file || !previous ||
      !(limit === Infinity || (Number.isSafeInteger(limit) && limit > 0))) {
    throw Error('Usage: node benchmarks/retrieval.js longmemeval|locomo|beam file-or-100K-folder baseline-root|--lexical [question-limit]');
  }
  const current = require(path.resolve(__dirname, '..', scorer));
  // Reproduce the ranking ablation without a second checkout or loading external code.
  const lexical = previous === '--lexical';
  const old = lexical ? {analyzeQuery:current.analyzeQuery, evaluateDocument:current.evaluateDocument}
    : require(path.resolve(previous, scorer));
  const queryOnly = { analyzeQuery: current.analyzeQuery, evaluateDocument: old.evaluateDocument };
  const rows = [], skipped = { abstention: 0, adversarial: 0, unresolved: 0, missing: 0 };
  const digest = createHash('sha256');
  const totals = budgets.map(k=>({k,full:0,recall:0,chars:0}));
  let seen = 0, duplicateIdQuestions = 0, noAnswerWithFive = 0, candidateSessions = 0;
  outer: for await (const sample of (dataset === 'beam' ? beam(file) : objects(file))) {
    digest.update(JSON.stringify(sample)).update('\n');
    for (const c of cases(dataset, sample)) {
      seen++;
      candidateSessions += c.sessions.length;
      if (typeof c.question !== 'string' || !c.question.trim()) throw Error('Invalid question.');
      if (c.skip || !c.gold.size || [...c.gold].some(id => !c.ids.includes(id))) {
        skipped[c.skip || 'missing']++;
        if (c.skip === 'abstention' && rankSessions(c.question, c.sessions, c.dates, current).length >= K) noAnswerWithFive++;
      } else {
        if (new Set(c.ids).size !== c.ids.length) duplicateIdQuestions++;
        const category = /^[a-z0-9-]{1,48}$/.test(c.category || '') ? c.category : 'other';
        const baseline = score(c,old);
        rows.push({ category, old:baseline, queryOnly:lexical ? baseline : score(c,queryOnly),
          current: score(c, current, totals), evidenceCount: c.gold.size });
      }
      if (seen === limit) break outer;
    }
  }
  if (!seen) throw Error('Empty dataset.');
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.category)) groups.set(row.category, []);
    groups.get(row.category).push(row);
  }
  const mean = n => rows.length ? +(n/rows.length).toFixed(7) : null;
  const budget = totals.map(r=>({k:r.k,full:r.full,recall:mean(r.recall),meanChars:mean(r.chars)}));
  return { dataset, budget, baseline:lexical ? 'lexical' : 'source', k: K, seen, candidateSessions, normalizedInputSha256: digest.digest('hex'), skipped,
    duplicateIdQuestions, noAnswerWithFive, all: summarize(rows), multiEvidence: summarize(rows.filter(r => r.evidenceCount > 1)),
    categories: Object.fromEntries([...groups].map(([key, items]) => [key, summarize(items)])) };
}

if (require.main === module) {
  const [dataset,file,baseline,limit] = process.argv.slice(2);
  study(dataset,file,baseline,limit === undefined ? Infinity : Number(limit))
    .then(report => console.log(JSON.stringify(report, null, 2)))
    .catch(e => { console.error(e.message); process.exitCode = 1; });
}
module.exports = { study, objects, cases, score };
