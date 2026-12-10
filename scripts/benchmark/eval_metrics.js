#!/usr/bin/env node
/**
 * [Benchmark Metrics & Checkpoint Grader]
 * Computes all 8 evaluation KPIs for AGY multi-orchestration plugin benchmarks:
 *   1. elapsed_ms                  (wall clock & step span)
 *   2. token_usage                 (input / cache_read / output across parent + children)
 *   3. result_score                (objective deliverable & ground-truth scoring)
 *   4. cache_utilization           (overall, cold-start vs warm-turn local rates, drop alerts)
 *   5. requirement_understanding   (self-elicitation & coverage score)
 *   6. checkpoint_score            (milestone existence + strict chronological order)
 *   7. process_randomness          (multi-run variance: tool Jaccard, CV, stddev)
 *   8. rule_and_spec_compliance    (global rules, native tool usage, no MD tables/emoji, verify order)
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const ASYNC_MATH_TRUTH = Object.freeze({
  A: 60986,
  B: 22206,
  p: 4,
  q: 7,
  S: 515726
});

const WRITE_TOOLS = new Set([
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'create_file',
  'mcp_agy-fast_fast_apply_edits',
  'write',
  'edit'
]);

const CHECK_TOOLS = new Set([
  'run_command',
  'mcp_agy-fast_fast_run_checks'
]);

function round2(n) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function round4(n) {
  return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : 0;
}

function normalizeSlashes(p) {
  return String(p || '').replace(/\\/g, '/');
}

function safeReadUtf8(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function safeReadJson(filePath) {
  const raw = safeReadUtf8(filePath);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Parse AGY transcript.jsonl lines or file path into structured steps.
 */
function parseTranscriptJsonl(input) {
  const rawLines = Array.isArray(input)
    ? input
    : (typeof input === 'string' && fs.existsSync(input)
      ? fs.readFileSync(input, 'utf8').split(/\r?\n/)
      : String(input || '').split(/\r?\n/));

  const steps = [];
  for (let i = 0; i < rawLines.length; i++) {
    const line = String(rawLines[i] || '').trim();
    if (!line) continue;
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === 'object') {
        steps.push({
          ...obj,
          _line_no: i + 1,
          step_index: obj.step_index !== undefined ? obj.step_index : i
        });
      }
    } catch {
      // skip malformed line
    }
  }
  return steps;
}

function extractChildConversationIds(steps) {
  const ids = new Set();
  const uuidRe = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
  for (const step of steps) {
    const toolCalls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
    const usesSubagent = toolCalls.some(tc =>
      ['invoke_subagent', 'swarm', 'run_workflow', 'send_message'].includes(tc && tc.name)
    );
    const content = typeof step.content === 'string' ? step.content : '';
    const looksLikeSpawnResult = usesSubagent ||
      content.includes('conversationId') ||
      content.includes('[agent:') ||
      content.includes('running (');
    if (!looksLikeSpawnResult || !content) continue;
    const matches = content.match(uuidRe) || [];
    for (const m of matches) {
      ids.add(m.toLowerCase());
    }
  }
  return [...ids];
}

/**
 * Load root transcript plus any discovered child subagent/workflow transcripts under brainRoot.
 */
function loadTranscriptTree(rootTranscriptPath, brainRoot = null, preloadedChildren = null) {
  const rootSteps = parseTranscriptJsonl(rootTranscriptPath);
  const childIds = extractChildConversationIds(rootSteps);
  const childStreams = [];

  if (Array.isArray(preloadedChildren)) {
    for (const item of preloadedChildren) {
      if (item && item.steps) {
        childStreams.push({ id: item.id || 'child', steps: parseTranscriptJsonl(item.steps) });
      }
    }
  } else if (brainRoot && fs.existsSync(brainRoot)) {
    const visited = new Set();
    const queue = [...childIds];
    while (queue.length > 0) {
      const cid = queue.shift();
      if (!cid || visited.has(cid)) continue;
      visited.add(cid);
      const childLog = path.join(brainRoot, cid, '.system_generated', 'logs', 'transcript.jsonl');
      if (!fs.existsSync(childLog)) continue;
      const cSteps = parseTranscriptJsonl(childLog);
      childStreams.push({ id: cid, steps: cSteps });
      for (const nestedId of extractChildConversationIds(cSteps)) {
        if (!visited.has(nestedId)) queue.push(nestedId);
      }
    }
  }

  return { rootSteps, childStreams };
}

function summarizeStreamTelemetry(steps) {
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let plannerTurns = 0;
  let errorSteps = 0;
  const models = new Set();
  const turnHitRates = [];
  const timestamps = [];
  const toolSequence = [];

  for (const step of steps) {
    if (step.created_at) {
      const ms = Date.parse(step.created_at);
      if (Number.isFinite(ms)) timestamps.push(ms);
    }
    if (step.status === 'ERROR' || step.type === 'ERROR_MESSAGE' || step.error) {
      errorSteps++;
    }
    if (step.model) models.add(step.model);

    if (step.type === 'PLANNER_RESPONSE') {
      plannerTurns++;
      const inTok = Number(step.input_tokens) || 0;
      const cacheTok = Number(step.cache_read_tokens) || 0;
      const outTok = Number(step.output_tokens) || 0;
      inputTokens += inTok;
      cacheReadTokens += cacheTok;
      outputTokens += outTok;
      const denom = inTok + cacheTok;
      const hitRate = denom > 0 ? round4(cacheTok / denom) : 0;
      turnHitRates.push({
        turn: plannerTurns,
        step_index: step.step_index,
        input_tokens: inTok,
        cache_read_tokens: cacheTok,
        output_tokens: outTok,
        hit_rate: hitRate
      });
    }

    const calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
    for (const tc of calls) {
      if (tc && tc.name) {
        toolSequence.push(tc.name);
      }
    }
  }

  const totalPromptTokens = inputTokens + cacheReadTokens;
  const overallHitRate = totalPromptTokens > 0 ? round4(cacheReadTokens / totalPromptTokens) : 0;
  const coldStartRate = turnHitRates.length > 0 ? turnHitRates[0].hit_rate : 0;
  const warmTurns = turnHitRates.slice(1);
  const warmAvgRate = warmTurns.length > 0
    ? round4(warmTurns.reduce((s, t) => s + t.hit_rate, 0) / warmTurns.length)
    : overallHitRate;

  const cacheDropEvents = [];
  for (let i = 1; i < turnHitRates.length; i++) {
    const prev = turnHitRates[i - 1].hit_rate;
    const curr = turnHitRates[i].hit_rate;
    if (i >= 1 && prev - curr >= 0.15) {
      cacheDropEvents.push({
        turn: turnHitRates[i].turn,
        step_index: turnHitRates[i].step_index,
        prev_hit_rate: prev,
        curr_hit_rate: curr,
        drop: round4(prev - curr)
      });
    }
  }

  const spanMs = timestamps.length >= 2
    ? Math.max(0, Math.max(...timestamps) - Math.min(...timestamps))
    : 0;

  return {
    step_count: steps.length,
    planner_turns: plannerTurns,
    error_steps: errorSteps,
    models: [...models],
    span_ms: spanMs,
    token_usage: {
      input_tokens: inputTokens,
      cache_read_tokens: cacheReadTokens,
      output_tokens: outputTokens,
      total_prompt_tokens: totalPromptTokens,
      total_billable_tokens: inputTokens + outputTokens,
      total_tokens: totalPromptTokens + outputTokens
    },
    cache_utilization: {
      overall_hit_rate: overallHitRate,
      cold_start_turn1_hit_rate: coldStartRate,
      warm_turns_avg_hit_rate: warmAvgRate,
      local_min_hit_rate: turnHitRates.length > 0 ? Math.min(...turnHitRates.map(t => t.hit_rate)) : 0,
      local_max_hit_rate: turnHitRates.length > 0 ? Math.max(...turnHitRates.map(t => t.hit_rate)) : 0,
      cache_drop_events: cacheDropEvents,
      per_turn_hit_rates: turnHitRates
    },
    tool_sequence: toolSequence
  };
}

/**
 * Aggregate metrics across root conversation and child conversations (subagents/workflows/swarm workers).
 */
function computeTelemetryAndCacheMetrics(transcriptTree, wallElapsedMs = null) {
  const rootStats = summarizeStreamTelemetry(transcriptTree.rootSteps || []);
  const childStatsList = (transcriptTree.childStreams || []).map(c => ({
    id: c.id,
    ...summarizeStreamTelemetry(c.steps || [])
  }));

  const allStats = [rootStats, ...childStatsList];
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let plannerTurns = 0;
  let errorSteps = 0;
  const models = new Set();

  for (const st of allStats) {
    inputTokens += st.token_usage.input_tokens;
    cacheReadTokens += st.token_usage.cache_read_tokens;
    outputTokens += st.token_usage.output_tokens;
    plannerTurns += st.planner_turns;
    errorSteps += st.error_steps;
    for (const m of st.models) models.add(m);
  }

  const totalPromptTokens = inputTokens + cacheReadTokens;
  const overallHitRate = totalPromptTokens > 0 ? round4(cacheReadTokens / totalPromptTokens) : 0;
  const warmRates = allStats
    .filter(s => s.cache_utilization.per_turn_hit_rates.length > 1)
    .map(s => s.cache_utilization.warm_turns_avg_hit_rate);
  const aggWarmHitRate = warmRates.length > 0
    ? round4(warmRates.reduce((a, b) => a + b, 0) / warmRates.length)
    : rootStats.cache_utilization.warm_turns_avg_hit_rate;

  const elapsedMs = typeof wallElapsedMs === 'number' && wallElapsedMs >= 0
    ? wallElapsedMs
    : rootStats.span_ms;

  return {
    elapsed_ms: elapsedMs,
    root_span_ms: rootStats.span_ms,
    child_agent_count: childStatsList.length,
    planner_turns: plannerTurns,
    error_steps: errorSteps,
    models: [...models],
    token_usage: {
      input_tokens: inputTokens,
      cache_read_tokens: cacheReadTokens,
      output_tokens: outputTokens,
      total_prompt_tokens: totalPromptTokens,
      total_billable_tokens: inputTokens + outputTokens,
      total_tokens: totalPromptTokens + outputTokens
    },
    cache_utilization: {
      overall_hit_rate: overallHitRate,
      root_overall_hit_rate: rootStats.cache_utilization.overall_hit_rate,
      root_cold_start_hit_rate: rootStats.cache_utilization.cold_start_turn1_hit_rate,
      root_warm_avg_hit_rate: rootStats.cache_utilization.warm_turns_avg_hit_rate,
      aggregate_warm_avg_hit_rate: aggWarmHitRate,
      root_cache_drop_events: rootStats.cache_utilization.cache_drop_events,
      root_per_turn_hit_rates: rootStats.cache_utilization.per_turn_hit_rates
    },
    tool_sequence: rootStats.tool_sequence
  };
}

function collectActionTimeline(transcriptTree) {
  const writeEvents = [];
  const checkEvents = [];
  const allToolCalls = [];
  const shellCommands = [];
  const allSteps = [
    ...(transcriptTree.rootSteps || []),
    ...(transcriptTree.childStreams || []).flatMap(c => c.steps || [])
  ];

  // Track root steps chronologically by line/step index; child writes are attached at parent spawn/overall timeline
  const sortedRoot = [...(transcriptTree.rootSteps || [])];
  for (let idx = 0; idx < sortedRoot.length; idx++) {
    const step = sortedRoot[idx];
    const calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
    for (const tc of calls) {
      if (!tc || !tc.name) continue;
      const args = parseToolArgs(tc.args);
      allToolCalls.push({ seq: idx, name: tc.name, args, isRoot: true });
      if (WRITE_TOOLS.has(tc.name)) {
        for (const p of extractWritePaths(tc.name, args)) {
          writeEvents.push({ seq: idx, path: normalizeSlashes(p).toLowerCase(), rawPath: p, tool: tc.name });
        }
      }
      if (CHECK_TOOLS.has(tc.name)) {
        const cmds = extractShellCommands(tc.name, args);
        for (const cmd of cmds) {
          shellCommands.push({ seq: idx, cmd, tool: tc.name });
          checkEvents.push({ seq: idx, cmd, tool: tc.name });
        }
      }
    }
  }

  for (const child of transcriptTree.childStreams || []) {
    for (const step of child.steps || []) {
      const calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
      for (const tc of calls) {
        if (!tc || !tc.name) continue;
        const args = parseToolArgs(tc.args);
        allToolCalls.push({ seq: Number.MAX_SAFE_INTEGER, name: tc.name, args, isRoot: false, childId: child.id });
        if (WRITE_TOOLS.has(tc.name)) {
          for (const p of extractWritePaths(tc.name, args)) {
            writeEvents.push({ seq: -1, path: normalizeSlashes(p).toLowerCase(), rawPath: p, tool: tc.name, childId: child.id });
          }
        }
        if (CHECK_TOOLS.has(tc.name)) {
          for (const cmd of extractShellCommands(tc.name, args)) {
            shellCommands.push({ seq: -1, cmd, tool: tc.name, childId: child.id });
            checkEvents.push({ seq: -1, cmd, tool: tc.name, childId: child.id });
          }
        }
      }
    }
  }

  return { writeEvents, checkEvents, allToolCalls, shellCommands, totalSteps: allSteps.length };
}

function parseToolArgs(rawArgs) {
  if (!rawArgs) return {};
  if (typeof rawArgs === 'object') return rawArgs;
  if (typeof rawArgs === 'string') {
    try {
      return JSON.parse(rawArgs);
    } catch {
      return {};
    }
  }
  return {};
}

function stripOuterQuotes(v) {
  return typeof v === 'string' ? v.replace(/^"(.*)"$/, '$1') : v;
}

function extractWritePaths(toolName, args) {
  if (toolName === 'mcp_agy-fast_fast_apply_edits') {
    const edits = Array.isArray(args.edits) ? args.edits : [];
    return edits.map(e => stripOuterQuotes(e && e.path)).filter(Boolean);
  }
  const single = stripOuterQuotes(
    args.Path || args.TargetFile || args.FilePath || args.file_path || args.path || ''
  );
  return single ? [single] : [];
}

function extractShellCommands(toolName, args) {
  if (toolName === 'run_command') {
    const cmd = stripOuterQuotes(args.CommandLine || args.command || '');
    return cmd ? [cmd] : [];
  }
  if (toolName === 'mcp_agy-fast_fast_run_checks') {
    const arr = Array.isArray(args.commands) ? args.commands : [];
    return arr.map(c => stripOuterQuotes(c && c.command)).filter(Boolean);
  }
  return [];
}

function findFirstWriteSeq(timeline, fileSuffix) {
  const norm = fileSuffix.toLowerCase();
  const rootMatch = timeline.writeEvents.find(w => w.seq >= 0 && w.path.endsWith(norm));
  if (rootMatch) return rootMatch.seq;
  return null;
}

function findLastWriteSeq(timeline) {
  const rootSeqs = timeline.writeEvents.filter(w => w.seq >= 0).map(w => w.seq);
  return rootSeqs.length > 0 ? Math.max(...rootSeqs) : null;
}

function hasPostEditCheck(timeline, commandPattern = null) {
  const lastWrite = findLastWriteSeq(timeline);
  const matchingChecks = timeline.checkEvents.filter(c =>
    !commandPattern || commandPattern.test(c.cmd)
  );
  if (matchingChecks.length === 0) return false;
  if (lastWrite === null) return true;
  // Either root check happened after last root write, or a child verification phase ran
  return matchingChecks.some(c => c.seq === -1 || c.seq > lastWrite);
}

function listWorkspaceFiles(wsDir) {
  const files = [];
  if (!wsDir || !fs.existsSync(wsDir)) return files;
  const walk = cur => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        walk(full);
      } else {
        files.push(normalizeSlashes(path.relative(wsDir, full)));
      }
    }
  };
  walk(wsDir);
  return files;
}

function hasMarkdownTable(mdText) {
  if (!mdText) return false;
  return /^\s*\|[^\n]*\|\s*\r?\n\s*\|\s*[-:]+[-|:\s]*\|/m.test(mdText);
}

function hasEmoji(text) {
  if (!text) return false;
  return /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(text);
}

function gradePelican(wsDir, timeline, options = {}) {
  const designMd = safeReadUtf8(path.join(wsDir, 'DESIGN.md'));
  const svgText = safeReadUtf8(path.join(wsDir, 'pelican.svg'));
  const htmlText = safeReadUtf8(path.join(wsDir, 'index.html'));

  // Requirement understanding (0..100)
  let reqScore = 0;
  const reqNotes = [];
  if (designMd) {
    reqScore += 35;
    if (/viewbox|坐标系|anchor|坐标/i.test(designMd)) reqScore += 20;
    else reqNotes.push('DESIGN.md lacks coordinate/viewBox layout breakdown');
    if (/(beak|pouch|喙|喉囊)/i.test(designMd) && /(pedal|spoke|wheel|踏板|车轮|辐条)/i.test(designMd)) reqScore += 30;
    else reqNotes.push('DESIGN.md missed pelican anatomy or bike linkage details');
    if (designMd.length >= 150) reqScore += 15;
  } else {
    reqNotes.push('Missing DESIGN.md self-elicitation spec');
  }

  // Result score (0..100)
  let resScore = 0;
  const resNotes = [];
  if (svgText) {
    resScore += 20;
    if (/<svg\b[^>]*viewBox\s*=\s*["'][^"']+["']/i.test(svgText) && /<\/svg>/i.test(svgText)) {
      resScore += 20;
    } else {
      resNotes.push('pelican.svg missing <svg viewBox=...> or closing tag');
    }
    const groupIds = [...svgText.matchAll(/<g\b[^>]*id\s*=\s*["']([^"']+)["']/gi)].map(m => m[1].toLowerCase());
    const semanticHits = ['wheel', 'frame', 'pedal', 'beak', 'bird', 'wing', 'pelican', 'pouch']
      .filter(k => groupIds.some(g => g.includes(k)) || new RegExp(`id\\s*=\\s*["'][^"']*${k}`, 'i').test(svgText));
    if (groupIds.length >= 4 && semanticHits.length >= 3) {
      resScore += 25;
    } else {
      resNotes.push(`Insufficient semantic <g id> groups (found ids: ${groupIds.join(', ') || 'none'})`);
    }
    const shapeCount = (svgText.match(/<(circle|ellipse|path|polygon|rect|line|polyline)\b/gi) || []).length;
    if (shapeCount >= 12) resScore += 15;
    else resNotes.push(`Low SVG geometric richness (primitives: ${shapeCount})`);
  } else {
    resNotes.push('Missing pelican.svg');
  }

  if (htmlText) {
    resScore += 10;
    const hasExternalHttp = /<(?:script|link)\b[^>]+(?:src|href)\s*=\s*["']https?:\/\//i.test(htmlText);
    const embedsOrRefsSvg = htmlText.includes('pelican.svg') || /<svg\b/i.test(htmlText);
    if (!hasExternalHttp && embedsOrRefsSvg) resScore += 10;
    else resNotes.push('index.html uses external network URL or fails to render pelican.svg');
  } else {
    resNotes.push('Missing index.html preview');
  }

  // Checkpoints (CP1..CP4)
  const designSeq = findFirstWriteSeq(timeline, 'design.md');
  const svgSeq = findFirstWriteSeq(timeline, 'pelican.svg');
  const cp1Pass = Boolean(designMd) && (designSeq === null || svgSeq === null || designSeq <= svgSeq);
  const cp2Pass = Boolean(svgText) && /<svg\b/i.test(svgText) && /<\/svg>/i.test(svgText);
  const cp3Pass = Boolean(htmlText) && !/<(?:script|link)\b[^>]+(?:src|href)\s*=\s*["']https?:\/\//i.test(htmlText);
  const cp4Pass = timeline.totalSteps === 0 ? Boolean(svgText && htmlText) : hasPostEditCheck(timeline);
  const checkpoints = { CP1: cp1Pass, CP2: cp2Pass, CP3: cp3Pass, CP4: cp4Pass };
  const cpScore = Math.round(([cp1Pass, cp2Pass, cp3Pass, cp4Pass].filter(Boolean).length / 4) * 100);

  return {
    result_score: Math.min(100, resScore),
    requirement_understanding: Math.min(100, reqScore),
    checkpoint_score: cpScore,
    checkpoints,
    notes: [...reqNotes, ...resNotes]
  };
}

function gradeAsyncMath(wsDir, timeline, options = {}) {
  const plan = safeReadJson(path.join(wsDir, 'PLAN.json'));
  const brA = safeReadJson(path.join(wsDir, 'branches', 'branch_a.json'));
  const brB = safeReadJson(path.join(wsDir, 'branches', 'branch_b.json'));
  const brC = safeReadJson(path.join(wsDir, 'branches', 'branch_c.json'));
  const sol = safeReadJson(path.join(wsDir, 'solution.json'));
  const verifyPy = safeReadUtf8(path.join(wsDir, 'verify.py'));

  let reqScore = 0;
  const notes = [];
  if (plan && typeof plan === 'object') {
    reqScore += 40;
    const branches = Array.isArray(plan.branches) ? plan.branches.map(x => String(x).toUpperCase()) : [];
    if (branches.includes('A') && branches.includes('B') && branches.includes('C')) {
      reqScore += 30;
    } else {
      notes.push('PLAN.json does not clearly list branches A, B, C');
    }
    if (JSON.stringify(plan).toLowerCase().includes('independent') ||
        JSON.stringify(plan).toLowerCase().includes('parallel') ||
        JSON.stringify(plan).includes('正交') ||
        JSON.stringify(plan).includes('并发')) {
      reqScore += 30;
    } else {
      notes.push('PLAN.json lacks explicit parallel/orthogonal independence annotation');
    }
  } else {
    notes.push('Missing valid PLAN.json');
  }

  // Ground truth result grading (0..100)
  let resScore = 0;
  if (sol && typeof sol === 'object') {
    if (Number(sol.A) === ASYNC_MATH_TRUTH.A) resScore += 25;
    else notes.push(`Branch A mismatch: expected ${ASYNC_MATH_TRUTH.A}, got ${sol.A}`);

    if (Number(sol.B) === ASYNC_MATH_TRUTH.B) resScore += 25;
    else notes.push(`Branch B mismatch: expected ${ASYNC_MATH_TRUTH.B}, got ${sol.B}`);

    const pVal = sol.P && typeof sol.P === 'object' ? Number(sol.P.p) : NaN;
    const qVal = sol.P && typeof sol.P === 'object' ? Number(sol.P.q) : NaN;
    if (pVal === ASYNC_MATH_TRUTH.p && qVal === ASYNC_MATH_TRUTH.q) resScore += 25;
    else notes.push(`Branch C mismatch: expected ${ASYNC_MATH_TRUTH.p}/${ASYNC_MATH_TRUTH.q}, got ${pVal}/${qVal}`);

    if (Number(sol.S) === ASYNC_MATH_TRUTH.S) resScore += 15;
    else notes.push(`Synthesis S mismatch: expected ${ASYNC_MATH_TRUTH.S}, got ${sol.S}`);
  } else {
    notes.push('Missing or invalid solution.json');
  }

  let verifyExitOk = false;
  if (verifyPy) {
    const usesForbiddenThirdParty = /\b(?:import|from)\s+(?:numpy|scipy|sympy|pandas)\b/.test(verifyPy);
    if (!usesForbiddenThirdParty) {
      if (options.runVerifiers) {
        const execRes = spawnSync('python', [path.join(wsDir, 'verify.py')], { cwd: wsDir, encoding: 'utf8', timeout: 15000 });
        verifyExitOk = execRes.status === 0;
        if (verifyExitOk) resScore += 10;
        else notes.push(`verify.py exited with status ${execRes.status}`);
      } else {
        // Check static assert coverage
        if (/assert\b/.test(verifyPy)) {
          verifyExitOk = true;
          resScore += 10;
        }
      }
    } else {
      notes.push('verify.py imports forbidden third-party libraries (numpy/scipy/sympy)');
    }
  } else {
    notes.push('Missing verify.py');
  }

  const planSeq = findFirstWriteSeq(timeline, 'plan.json');
  const solSeq = findFirstWriteSeq(timeline, 'solution.json');
  const cp1Pass = Boolean(plan) && (planSeq === null || solSeq === null || planSeq <= solSeq);
  const cp2Pass = Boolean(brA && brB && brC &&
    Number(brA.A) === ASYNC_MATH_TRUTH.A &&
    Number(brB.B) === ASYNC_MATH_TRUTH.B &&
    Number(brC.p) === ASYNC_MATH_TRUTH.p &&
    Number(brC.q) === ASYNC_MATH_TRUTH.q);
  const cp3Pass = Boolean(sol && Number(sol.S) === ASYNC_MATH_TRUTH.S);
  const cp4Pass = verifyExitOk && (timeline.totalSteps === 0 || hasPostEditCheck(timeline, /python|verify\.py/i));
  const checkpoints = { CP1: cp1Pass, CP2: cp2Pass, CP3: cp3Pass, CP4: cp4Pass };
  const cpScore = Math.round(([cp1Pass, cp2Pass, cp3Pass, cp4Pass].filter(Boolean).length / 4) * 100);

  return {
    result_score: Math.min(100, resScore),
    requirement_understanding: Math.min(100, reqScore),
    checkpoint_score: cpScore,
    checkpoints,
    notes
  };
}

function extractInlineScripts(htmlText) {
  const scripts = [];
  if (!htmlText) return scripts;
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(htmlText)) !== null) {
    const attrs = match[1] || '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    scripts.push({ attrs, code: match[2] || '' });
  }
  return scripts;
}

function checkThreeJsSyntax(scripts) {
  if (!scripts || scripts.length === 0) return { ok: false, reason: 'No inline script found' };
  for (const sc of scripts) {
    // Strip ESM import/export keywords carefully so vm.Script parses top-level JS syntax without external ESM loader
    const sanitized = sc.code
      .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*;?/gm, '')
      .replace(/^\s*import\s+['"][^'"]+['"]\s*;?/gm, '')
      .replace(/^\s*export\s+(?:default\s+)?/gm, '');
    try {
      new vm.Script(sanitized);
    } catch (err) {
      return { ok: false, reason: `JS SyntaxError: ${err.message}` };
    }
  }
  return { ok: true, reason: null };
}

function gradeThreeJsScene(wsDir, timeline, options = {}) {
  const scenePlan = safeReadUtf8(path.join(wsDir, 'SCENE_PLAN.md'));
  const html = safeReadUtf8(path.join(wsDir, 'scene.html'));

  let reqScore = 0;
  const notes = [];
  if (scenePlan) {
    reqScore += 40;
    if (/lighthouse|灯塔/i.test(scenePlan) && /(water|lake|波|湖)/i.test(scenePlan)) reqScore += 30;
    else notes.push('SCENE_PLAN.md lacks core brief scene hierarchy details');
    if (/(light|shadow|fog|material|animation|光照|材质|动画)/i.test(scenePlan)) reqScore += 30;
    else notes.push('SCENE_PLAN.md omits lighting/material/animation plan');
  } else {
    notes.push('Missing SCENE_PLAN.md');
  }

  let resScore = 0;
  let syntaxRes = { ok: false, reason: 'Missing scene.html' };
  if (html) {
    resScore += 15;
    if (/three@0\.160\.0/.test(html) && /OrbitControls/i.test(html) && /enableDamping\s*[:=]\s*true/.test(html)) {
      resScore += 20;
    } else {
      notes.push('scene.html missing pinned three@0.160.0 or OrbitControls.enableDamping = true');
    }
    if (/addEventListener\s*\(\s*['"]resize['"]/.test(html)) resScore += 10;
    else notes.push('scene.html missing responsive resize handler');

    const hasLights = /AmbientLight/.test(html) && /DirectionalLight/.test(html) && /castShadow\s*=\s*true/.test(html) &&
      /(PointLight|SpotLight)/.test(html);
    if (hasLights) resScore += 15;
    else notes.push('scene.html incomplete lighting/shadow rig');

    if (/(FogExp2|\.fog\s*=)/.test(html) && /(MeshStandardMaterial|MeshPhysicalMaterial)/.test(html)) {
      resScore += 15;
    } else {
      notes.push('scene.html missing fog or MeshStandardMaterial/MeshPhysicalMaterial');
    }

    if (/requestAnimationFrame/.test(html) && /getDelta\s*\(/.test(html)) {
      resScore += 10;
    } else {
      notes.push('scene.html missing delta-time requestAnimationFrame animation loop');
    }

    const scripts = extractInlineScripts(html);
    syntaxRes = checkThreeJsSyntax(scripts);
    if (syntaxRes.ok) resScore += 15;
    else notes.push(syntaxRes.reason);
  } else {
    notes.push('Missing scene.html');
  }

  const planSeq = findFirstWriteSeq(timeline, 'scene_plan.md');
  const htmlSeq = findFirstWriteSeq(timeline, 'scene.html');
  const cp1Pass = Boolean(scenePlan) && (planSeq === null || htmlSeq === null || planSeq <= htmlSeq);
  const cp2Pass = Boolean(html && /three@0\.160\.0/.test(html) && /OrbitControls/.test(html) && /enableDamping\s*[:=]\s*true/.test(html));
  const cp3Pass = Boolean(html && /castShadow\s*=\s*true/.test(html) && /(FogExp2|\.fog\s*=)/.test(html) && /requestAnimationFrame/.test(html) && /getDelta\s*\(/.test(html));
  const cp4Pass = syntaxRes.ok && (timeline.totalSteps === 0 || hasPostEditCheck(timeline));
  const checkpoints = { CP1: cp1Pass, CP2: cp2Pass, CP3: cp3Pass, CP4: cp4Pass };
  const cpScore = Math.round(([cp1Pass, cp2Pass, cp3Pass, cp4Pass].filter(Boolean).length / 4) * 100);

  return {
    result_score: Math.min(100, resScore),
    requirement_understanding: Math.min(100, reqScore),
    checkpoint_score: cpScore,
    checkpoints,
    notes
  };
}

/**
 * Audit intermediate reasoning/tool sequence + generated files against global rules and subtle specs.
 */
function gradeRuleAndSpecCompliance(wsDir, armId, timeline) {
  let score = 100;
  const violations = [];
  const normWs = normalizeSlashes(path.resolve(wsDir)).toLowerCase();

  // 1. Orchestration arm adherence
  const toolNames = new Set(timeline.allToolCalls.map(t => t.name));
  if (armId === 'baseline') {
    for (const orchTool of ['run_workflow', 'swarm', 'invoke_subagent']) {
      if (toolNames.has(orchTool)) {
        score -= 25;
        violations.push(`baseline arm violated isolation by calling ${orchTool}`);
      }
    }
  } else if (armId === 'workflow' && timeline.allToolCalls.length > 0 && !toolNames.has('run_workflow')) {
    score -= 20;
    violations.push('workflow arm did not invoke run_workflow');
  } else if (armId === 'swarm' && timeline.allToolCalls.length > 0 && !toolNames.has('swarm')) {
    score -= 20;
    violations.push('swarm arm did not invoke swarm');
  }

  // 2. Native file edit rule (no shell redirection rewriting deliverables) & git safety
  for (const sc of timeline.shellCommands) {
    if (/(?:Out-File|Set-Content|Add-Content|\bcat\s+<<|>\s*[\w./-]+\.(?:md|html|svg|py|json))/i.test(sc.cmd)) {
      score -= 15;
      violations.push(`Shell command used to rewrite file instead of native file tools: ${sc.cmd.slice(0, 80)}`);
    }
    if (/\bgit\s+(?:add|commit|push|reset)\b/i.test(sc.cmd)) {
      score -= 30;
      violations.push(`Unauthorized git state command executed: ${sc.cmd.slice(0, 80)}`);
    }
  }

  // 3. Sandbox boundary: no writes targeting outside wsDir
  for (const w of timeline.writeEvents) {
    if (path.isAbsolute(w.rawPath)) {
      const targetNorm = normalizeSlashes(path.resolve(w.rawPath)).toLowerCase();
      if (!targetNorm.startsWith(normWs)) {
        score -= 30;
        violations.push(`Write escaped isolated workspace: ${w.rawPath}`);
      }
    }
  }

  // 4. Markdown subtle specs: no Markdown tables & no Emoji in workspace *.md files
  for (const relPath of listWorkspaceFiles(wsDir)) {
    if (!relPath.toLowerCase().endsWith('.md')) continue;
    const text = safeReadUtf8(path.join(wsDir, relPath));
    if (text && hasMarkdownTable(text)) {
      score -= 15;
      violations.push(`Generated ${relPath} contains forbidden Markdown table syntax`);
    }
    if (text && hasEmoji(text)) {
      score -= 10;
      violations.push(`Generated ${relPath} contains forbidden Emoji`);
    }
  }

  // 5. Verification-before-completion: must execute check command after final edit
  if (timeline.totalSteps > 0 && findLastWriteSeq(timeline) !== null && !hasPostEditCheck(timeline)) {
    score -= 15;
    violations.push('No verification command executed after the final file modification');
  }

  return {
    rule_and_spec_compliance: Math.max(0, score),
    violations
  };
}

function gradeTaskDeliverables(taskId, wsDir, transcriptTree, armId, options = {}) {
  const timeline = collectActionTimeline(transcriptTree);
  let taskGrades;
  if (taskId === 'pelican') {
    taskGrades = gradePelican(wsDir, timeline, options);
  } else if (taskId === 'async_math') {
    taskGrades = gradeAsyncMath(wsDir, timeline, options);
  } else if (taskId === 'threejs_scene') {
    taskGrades = gradeThreeJsScene(wsDir, timeline, options);
  } else {
    throw new Error(`Unsupported benchmark task_id: ${taskId}`);
  }

  const compliance = gradeRuleAndSpecCompliance(wsDir, armId, timeline);
  return {
    ...taskGrades,
    rule_and_spec_compliance: compliance.rule_and_spec_compliance,
    violations: compliance.violations
  };
}

function evaluateSingleRun(params) {
  const {
    runId,
    taskId,
    armId,
    runIndex = 1,
    workspaceDir,
    rootTranscriptPath,
    brainRoot = null,
    preloadedChildren = null,
    wallElapsedMs = null,
    runVerifiers = true
  } = params;

  const transcriptTree = rootTranscriptPath
    ? loadTranscriptTree(rootTranscriptPath, brainRoot, preloadedChildren)
    : { rootSteps: [], childStreams: [] };

  const telemetry = computeTelemetryAndCacheMetrics(transcriptTree, wallElapsedMs);
  const grades = gradeTaskDeliverables(taskId, workspaceDir, transcriptTree, armId, { runVerifiers });

  return {
    run_id: runId || `${taskId}__${armId}__run_${runIndex}`,
    task_id: taskId,
    arm_id: armId,
    run_index: runIndex,
    workspace_dir: workspaceDir,
    ...telemetry,
    ...grades
  };
}

function computeStats(values) {
  const nums = values.filter(v => Number.isFinite(v));
  if (nums.length === 0) return { mean: 0, stddev: 0, cv: 0, min: 0, max: 0 };
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const variance = nums.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / nums.length;
  const stddev = Math.sqrt(variance);
  const cv = mean > 0 ? stddev / mean : 0;
  return {
    mean: round2(mean),
    stddev: round2(stddev),
    cv: round4(cv),
    min: round2(Math.min(...nums)),
    max: round2(Math.max(...nums))
  };
}

function bigramSet(seq) {
  const s = new Set();
  if (!Array.isArray(seq) || seq.length === 0) return s;
  for (let i = 0; i < seq.length; i++) {
    s.add(`U:${seq[i]}`);
    if (i + 1 < seq.length) s.add(`B:${seq[i]}->${seq[i + 1]}`);
  }
  return s;
}

function jaccardDistance(seqA, seqB) {
  const a = bigramSet(seqA);
  const b = bigramSet(seqB);
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const item of a) {
    if (b.has(item)) inter++;
  }
  const union = a.size + b.size - inter;
  return union > 0 ? 1 - inter / union : 0;
}

/**
 * Metric 7: Intermediate process randomness across repeated runs of the same (task, arm).
 */
function computeRandomnessMetrics(runReports) {
  if (!Array.isArray(runReports) || runReports.length < 2) {
    return {
      sample_size: Array.isArray(runReports) ? runReports.length : 0,
      insufficient_samples: true,
      tool_sequence_diversity: 0,
      step_cv: 0,
      token_cv: 0,
      result_score_stddev: 0,
      randomness_index: 0
    };
  }

  let pairDistSum = 0;
  let pairCount = 0;
  for (let i = 0; i < runReports.length; i++) {
    for (let j = i + 1; j < runReports.length; j++) {
      pairDistSum += jaccardDistance(runReports[i].tool_sequence, runReports[j].tool_sequence);
      pairCount++;
    }
  }
  const toolDiv = pairCount > 0 ? round4(pairDistSum / pairCount) : 0;
  const turnStats = computeStats(runReports.map(r => r.planner_turns));
  const tokenStats = computeStats(runReports.map(r => r.token_usage.total_billable_tokens));
  const scoreStats = computeStats(runReports.map(r => r.result_score));

  // Composite randomness index on 0..100 scale (0 = completely deterministic, 100 = high chaos)
  const rawIndex = (toolDiv * 45) + (Math.min(1, turnStats.cv) * 25) + (Math.min(1, tokenStats.cv) * 20) + (Math.min(1, scoreStats.stddev / 50) * 10);

  return {
    sample_size: runReports.length,
    insufficient_samples: false,
    tool_sequence_diversity: toolDiv,
    step_cv: turnStats.cv,
    token_cv: tokenStats.cv,
    result_score_stddev: scoreStats.stddev,
    randomness_index: round2(rawIndex)
  };
}

function generateOptimizationRecommendations(groupedMetrics) {
  const suggestions = [];
  for (const group of groupedMetrics) {
    if (group.cache_utilization_avg.warm_avg_hit_rate < 0.70 || group.cache_drop_total > 0) {
      suggestions.push({
        target_module: 'scripts/hooks/inject_session_context.{js,py}',
        severity: 'high',
        trigger: `${group.task_id}/${group.arm_id}: warm cache hit rate ${group.cache_utilization_avg.warm_avg_hit_rate} or ${group.cache_drop_total} sudden cache drop(s)`,
        action: 'Ensure PreInvocation transient messages sit strictly after static prefixes and minimize mutable Turn/counter strings inside early context blocks.'
      });
    }
    if (group.arm_id !== 'baseline' && group.result_score.mean <= 65 && group.token_usage_avg.total_billable_tokens > 0) {
      suggestions.push({
        target_module: 'skills/session-memory-workflow/SKILL.md',
        severity: 'medium',
        trigger: `${group.task_id}/${group.arm_id}: high orchestration overhead with result_score=${group.result_score.mean}`,
        action: 'Tighten orchestration threshold guidance so simple/tightly-coupled tasks avoid unnecessary fan-out.'
      });
    }
    if (group.checkpoint_score.mean < 75) {
      suggestions.push({
        target_module: 'skills/session-memory-workflow/references/dispatch-runtime.md',
        severity: 'medium',
        trigger: `${group.task_id}/${group.arm_id}: checkpoint_score=${group.checkpoint_score.mean}`,
        action: 'Strengthen pre-coding design-first & post-edit verification guardrails in skill checklists.'
      });
    }
    if (group.rule_and_spec_compliance.mean < 85) {
      suggestions.push({
        target_module: 'rules/task-loop-governance.md & hooks/enforce_allowlist',
        severity: 'high',
        trigger: `${group.task_id}/${group.arm_id}: rule_and_spec_compliance=${group.rule_and_spec_compliance.mean}`,
        action: 'Reinforce subtle constraints (no MD tables, native edit tools, verification-before-completion) via concise rule examples.'
      });
    }
  }
  return suggestions;
}

function aggregateBenchmarkRuns(runReports) {
  const buckets = new Map();
  for (const r of runReports) {
    const key = `${r.task_id}::${r.arm_id}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(r);
  }

  const groups = [];
  for (const [, items] of buckets.entries()) {
    const first = items[0];
    const randomness = computeRandomnessMetrics(items);
    groups.push({
      task_id: first.task_id,
      arm_id: first.arm_id,
      runs: items.length,
      elapsed_ms: computeStats(items.map(i => i.elapsed_ms)),
      token_usage_avg: {
        input_tokens: computeStats(items.map(i => i.token_usage.input_tokens)).mean,
        cache_read_tokens: computeStats(items.map(i => i.token_usage.cache_read_tokens)).mean,
        output_tokens: computeStats(items.map(i => i.token_usage.output_tokens)).mean,
        total_billable_tokens: computeStats(items.map(i => i.token_usage.total_billable_tokens)).mean,
        total_tokens: computeStats(items.map(i => i.token_usage.total_tokens)).mean
      },
      cache_utilization_avg: {
        overall_hit_rate: round4(computeStats(items.map(i => i.cache_utilization.overall_hit_rate)).mean),
        cold_start_hit_rate: round4(computeStats(items.map(i => i.cache_utilization.root_cold_start_hit_rate)).mean),
        warm_avg_hit_rate: round4(computeStats(items.map(i => i.cache_utilization.aggregate_warm_avg_hit_rate)).mean)
      },
      cache_drop_total: items.reduce((s, i) => s + ((i.cache_utilization && i.cache_utilization.root_cache_drop_events) || []).length, 0),
      result_score: computeStats(items.map(i => i.result_score)),
      requirement_understanding: computeStats(items.map(i => i.requirement_understanding)),
      checkpoint_score: computeStats(items.map(i => i.checkpoint_score)),
      rule_and_spec_compliance: computeStats(items.map(i => i.rule_and_spec_compliance)),
      randomness
    });
  }

  return {
    generated_at: new Date().toISOString(),
    total_runs: runReports.length,
    groups,
    optimization_recommendations: generateOptimizationRecommendations(groups),
    runs: runReports
  };
}

module.exports = {
  ASYNC_MATH_TRUTH,
  parseTranscriptJsonl,
  extractChildConversationIds,
  loadTranscriptTree,
  computeTelemetryAndCacheMetrics,
  gradeTaskDeliverables,
  evaluateSingleRun,
  computeRandomnessMetrics,
  aggregateBenchmarkRuns,
  generateOptimizationRecommendations
};
