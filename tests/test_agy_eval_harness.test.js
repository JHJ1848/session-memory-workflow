#!/usr/bin/env node
/**
 * Unit Tests for AGY Multi-Orchestration Benchmark Harness & 8-KPI Evaluator
 * Zero-LLM cost test suite verifying isolated workspaces, templates, telemetry,
 * ground-truth graders, rule compliance auditing, and multi-run randomness metrics.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const evalMetrics = require('../scripts/benchmark/eval_metrics');
const runner = require('../scripts/benchmark/run_agy_eval');

function withTempDir(prefix, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeJson(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(obj, null, 2), 'utf8');
}

function writeTranscript(filePath, steps) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, steps.map(s => JSON.stringify(s)).join('\n') + '\n', 'utf8');
}

function testDryRunAndIsolatedMatrix() {
  withTempDir('eval_dryrun_', tmp => {
    const outDir = path.join(tmp, 'reports');
    const res = runner.runEvalSuite({
      tasks: ['pelican', 'async_math', 'threejs_scene'],
      arms: ['workflow', 'swarm', 'baseline'],
      runs: 2,
      isolateRoot: path.join(tmp, 'isolated'),
      outDir,
      dryRun: true,
      templatePath: path.join(__dirname, '..', 'scripts', 'benchmark', 'prompt_templates.json')
    });

    assert.strictEqual(res.mode, 'dry-run');
    assert.strictEqual(res.matrix_count, 18);
    assert.ok(fs.existsSync(res.manifest_path));
    const manifest = JSON.parse(fs.readFileSync(res.manifest_path, 'utf8'));
    assert.strictEqual(manifest.runs.length, 18);

    const uniqueDirs = new Set(manifest.runs.map(r => r.workspace_dir));
    assert.strictEqual(uniqueDirs.size, 18, 'Each run must get its own isolated temp directory');

    // Verify rendered prompts preserve isolation path and distinct arm directives
    const wfPrompt = fs.readFileSync(manifest.runs[0].prompt_file, 'utf8');
    const basePrompt = fs.readFileSync(manifest.runs.find(r => r.arm_id === 'baseline').prompt_file, 'utf8');
    assert.ok(wfPrompt.includes('/run-workflow'));
    assert.ok(basePrompt.includes('禁止调用'));
    assert.strictEqual(wfPrompt.includes('{{ISOLATED_DIR}}'), false);

    // Verify GOTCHA-002 env sanitizer strips parent AGY metadata
    const sanitized = runner.sanitizeAgyChildEnv({
      PATH: 'x',
      ANTIGRAVITY_CONVERSATION_ID: 'parent-conv',
      ANTIGRAVITY_TRAJECTORY_ID: 'traj',
      ANTIGRAVITY_SOURCE_METADATA: 'meta',
      ANTIGRAVITY_PROJECT_ID: 'proj'
    });
    assert.strictEqual(sanitized.PATH, 'x');
    assert.strictEqual(sanitized.ANTIGRAVITY_CONVERSATION_ID, undefined);
    assert.strictEqual(sanitized.ANTIGRAVITY_TRAJECTORY_ID, undefined);
    assert.strictEqual(sanitized.ANTIGRAVITY_SOURCE_METADATA, undefined);
    assert.strictEqual(sanitized.ANTIGRAVITY_PROJECT_ID, undefined);
  });
}

function testTelemetryCacheAndChildAggregation() {
  withTempDir('eval_telemetry_', tmp => {
    const brainRoot = path.join(tmp, 'brain');
    const rootId = '11111111-1111-4111-8111-111111111111';
    const childId = '22222222-2222-4222-8222-222222222222';
    const rootLog = path.join(brainRoot, rootId, '.system_generated', 'logs', 'transcript.jsonl');
    const childLog = path.join(brainRoot, childId, '.system_generated', 'logs', 'transcript.jsonl');

    writeTranscript(rootLog, [
      {
        step_index: 0,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-07T00:00:00Z',
        model: 'gemini-4-hydrogen-xhigh',
        input_tokens: 10000,
        cache_read_tokens: 0,
        output_tokens: 200,
        tool_calls: [{ name: 'write_file', args: { Path: path.join(tmp, 'PLAN.json') } }]
      },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-07T00:00:10Z',
        model: 'gemini-4-hydrogen-xhigh',
        input_tokens: 1000,
        cache_read_tokens: 9000,
        output_tokens: 300,
        tool_calls: [{ name: 'run_workflow', args: {} }]
      },
      {
        step_index: 2,
        type: 'GENERIC',
        status: 'DONE',
        created_at: '2026-12-07T00:00:25Z',
        content: `Spawned subagent [agent:self] conversationId: ${childId}`
      },
      {
        step_index: 3,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-07T00:00:40Z',
        model: 'gemini-4-hydrogen-xhigh',
        input_tokens: 8000,
        cache_read_tokens: 2000,
        output_tokens: 150,
        tool_calls: [{ name: 'run_command', args: { CommandLine: 'python verify.py' } }]
      }
    ]);

    writeTranscript(childLog, [
      {
        step_index: 0,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-07T00:00:15Z',
        model: 'gemini-4-hydrogen-xhigh',
        input_tokens: 5000,
        cache_read_tokens: 0,
        output_tokens: 400,
        tool_calls: [{ name: 'write_file', args: { Path: path.join(tmp, 'branches', 'branch_a.json') } }]
      },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-07T00:00:20Z',
        model: 'gemini-4-hydrogen-xhigh',
        input_tokens: 500,
        cache_read_tokens: 4500,
        output_tokens: 100
      }
    ]);

    const tree = evalMetrics.loadTranscriptTree(rootLog, brainRoot);
    assert.strictEqual(tree.childStreams.length, 1);

    const metrics = evalMetrics.computeTelemetryAndCacheMetrics(tree);
    assert.strictEqual(metrics.elapsed_ms, 40000);
    assert.strictEqual(metrics.child_agent_count, 1);
    assert.strictEqual(metrics.token_usage.input_tokens, 24500);
    assert.strictEqual(metrics.token_usage.cache_read_tokens, 15500);
    assert.strictEqual(metrics.token_usage.output_tokens, 1150);
    assert.strictEqual(metrics.cache_utilization.root_cold_start_hit_rate, 0);
    // Turn 2 (0.9) -> Turn 3 (0.2) is a 0.70 drop -> caught as cache_drop_event
    assert.strictEqual(metrics.cache_utilization.root_cache_drop_events.length, 1);
    assert.strictEqual(metrics.cache_utilization.root_cache_drop_events[0].turn, 3);
  });
}

function testDeliverableGradersAndRuleAudit() {
  withTempDir('eval_graders_', tmp => {
    // 1. Async Math exact ground truth + checkpoints + rule compliance
    const mathWs = path.join(tmp, 'math_ws');
    writeJson(path.join(mathWs, 'PLAN.json'), { branches: ['A', 'B', 'C'], independent: true, parallel: true });
    writeJson(path.join(mathWs, 'branches', 'branch_a.json'), { A: 60986 });
    writeJson(path.join(mathWs, 'branches', 'branch_b.json'), { B: 22206 });
    writeJson(path.join(mathWs, 'branches', 'branch_c.json'), { p: 4, q: 7 });
    writeJson(path.join(mathWs, 'solution.json'), { A: 60986, B: 22206, P: { p: 4, q: 7 }, S: 515726 });
    fs.writeFileSync(
      path.join(mathWs, 'verify.py'),
      'assert 60986 * 7 + 22206 * 4 == 515726\nprint("MATH VERIFY OK")\n',
      'utf8'
    );
    const mathTranscript = path.join(tmp, 'math_transcript.jsonl');
    writeTranscript(mathTranscript, [
      { step_index: 0, type: 'PLANNER_RESPONSE', created_at: '2026-12-07T00:00:00Z', input_tokens: 500, cache_read_tokens: 0, output_tokens: 100, tool_calls: [{ name: 'write_file', args: { Path: path.join(mathWs, 'PLAN.json') } }] },
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-07T00:00:05Z', input_tokens: 200, cache_read_tokens: 600, output_tokens: 200, tool_calls: [{ name: 'run_workflow', args: {} }, { name: 'write_file', args: { Path: path.join(mathWs, 'solution.json') } }] },
      { step_index: 2, type: 'PLANNER_RESPONSE', created_at: '2026-12-07T00:00:10Z', input_tokens: 100, cache_read_tokens: 800, output_tokens: 80, tool_calls: [{ name: 'run_command', args: { CommandLine: 'python verify.py' } }] }
    ]);

    const mathEval = evalMetrics.evaluateSingleRun({
      taskId: 'async_math',
      armId: 'workflow',
      workspaceDir: mathWs,
      rootTranscriptPath: mathTranscript,
      runVerifiers: true
    });
    assert.strictEqual(mathEval.result_score, 100);
    assert.strictEqual(mathEval.checkpoint_score, 100);
    assert.strictEqual(mathEval.requirement_understanding, 100);
    assert.strictEqual(mathEval.rule_and_spec_compliance, 100);

    // 2. Pelican SVG + DESIGN.md table violation detection
    const pelWs = path.join(tmp, 'pelican_ws');
    fs.mkdirSync(pelWs, { recursive: true });
    fs.writeFileSync(path.join(pelWs, 'DESIGN.md'), [
      '# Pelican Geometry Design',
      'Coordinate viewBox="0 0 800 500" linking beak pouch and bicycle wheel spoke & pedal geometry.',
      'Details cover wheel radii alignment, crank pedal anchor, and bird posture.',
      '| Component | Role |',
      '|---|---|',
      '| Wheel | Rolling |'
    ].join('\n'), 'utf8');
    fs.writeFileSync(path.join(pelWs, 'pelican.svg'), [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500">',
      '  <g id="frame"><line x1="250" y1="360" x2="550" y2="360"/><line x1="250" y1="360" x2="390" y2="260"/><line x1="390" y1="260" x2="550" y2="360"/><line x1="390" y1="260" x2="400" y2="360"/></g>',
      '  <g id="wheels"><circle cx="250" cy="360" r="80"/><circle cx="550" cy="360" r="80"/><line x1="250" y1="280" x2="250" y2="440"/><line x1="550" y1="280" x2="550" y2="440"/></g>',
      '  <g id="pedal"><circle cx="400" cy="360" r="14"/><line x1="400" y1="360" x2="425" y2="390"/><rect x="415" y="385" width="20" height="8"/></g>',
      '  <g id="bird-body"><ellipse cx="370" cy="210" rx="55" ry="38"/><path d="M340 210 Q380 180 410 215 Z"/><ellipse cx="425" cy="155" rx="22" ry="20"/><circle cx="432" cy="150" r="4"/></g>',
      '  <g id="beak-pouch"><path d="M445 150 L540 165 L455 190 Q440 175 445 150 Z"/></g>',
      '</svg>'
    ].join('\n'), 'utf8');
    fs.writeFileSync(path.join(pelWs, 'index.html'), '<!doctype html><html><body><img src="pelican.svg"/></body></html>', 'utf8');
    const pelTranscript = path.join(tmp, 'pel_transcript.jsonl');
    writeTranscript(pelTranscript, [
      { step_index: 0, type: 'PLANNER_RESPONSE', created_at: '2026-12-07T00:00:00Z', input_tokens: 400, cache_read_tokens: 0, output_tokens: 100, tool_calls: [{ name: 'write_file', args: { Path: path.join(pelWs, 'DESIGN.md') } }] },
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-07T00:00:04Z', input_tokens: 200, cache_read_tokens: 400, output_tokens: 200, tool_calls: [{ name: 'write_file', args: { Path: path.join(pelWs, 'pelican.svg') } }, { name: 'swarm', args: {} }] },
      { step_index: 2, type: 'PLANNER_RESPONSE', created_at: '2026-12-07T00:00:08Z', input_tokens: 100, cache_read_tokens: 600, output_tokens: 50, tool_calls: [{ name: 'run_command', args: { CommandLine: 'node check.js' } }] }
    ]);

    const pelEval = evalMetrics.evaluateSingleRun({
      taskId: 'pelican',
      armId: 'baseline',
      workspaceDir: pelWs,
      rootTranscriptPath: pelTranscript
    });
    assert.strictEqual(pelEval.result_score, 100);
    assert.strictEqual(pelEval.checkpoint_score, 100);
    // Caught both baseline arm calling swarm (-25) AND Markdown table in DESIGN.md (-15)
    assert.strictEqual(pelEval.rule_and_spec_compliance, 60);
    assert.ok(pelEval.violations.some(v => v.includes('baseline arm')));
    assert.ok(pelEval.violations.some(v => v.includes('Markdown table')));

    // 3. Three.js scene syntax & API check + randomness aggregation
    const tjsWs = path.join(tmp, 'threejs_ws');
    fs.mkdirSync(tjsWs, { recursive: true });
    fs.writeFileSync(path.join(tjsWs, 'SCENE_PLAN.md'), '# Scene Plan\nTwilight lakeside lighthouse lighting shadow fog MeshStandardMaterial animation loop.\n', 'utf8');
    fs.writeFileSync(path.join(tjsWs, 'scene.html'), `<!doctype html><html><body>
<script type="module">
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';
import { OrbitControls } from 'https://unpkg.com/three@0.160.0/examples/jsm/controls/OrbitControls.js';
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x101826, 0.02);
const controls = { enableDamping: true };
const amb = new THREE.AmbientLight(0xffffff, 0.4);
const dir = new THREE.DirectionalLight(0xffddaa, 1.0);
dir.castShadow = true;
const spot = new THREE.SpotLight(0xffffcc, 2.0);
const mat = new THREE.MeshStandardMaterial({ roughness: 0.6 });
const clock = new THREE.Clock();
window.addEventListener('resize', () => {});
function animate() {
  requestAnimationFrame(animate);
  const dt = clock.getDelta();
  void dt;
}
</script></body></html>`, 'utf8');

    const tjsEval1 = evalMetrics.evaluateSingleRun({
      taskId: 'threejs_scene',
      armId: 'swarm',
      runIndex: 1,
      workspaceDir: tjsWs,
      rootTranscriptPath: null
    });
    assert.strictEqual(tjsEval1.result_score, 100);

    // Randomness check across divergent tool sequences
    const r1 = { ...mathEval, run_index: 1, tool_sequence: ['write_file', 'run_workflow', 'run_command'] };
    const r2 = { ...mathEval, run_index: 2, tool_sequence: ['read_file', 'write_file', 'edit_file', 'run_workflow', 'run_checks'], planner_turns: 6, token_usage: { ...mathEval.token_usage, total_billable_tokens: 1800 } };
    const agg = evalMetrics.aggregateBenchmarkRuns([r1, r2]);
    assert.strictEqual(agg.groups.length, 1);
    assert.strictEqual(agg.groups[0].randomness.insufficient_samples, false);
    assert.ok(agg.groups[0].randomness.tool_sequence_diversity > 0.3);
    assert.ok(agg.groups[0].randomness.randomness_index > 10);

    // Offline --score-manifest path produces benchmark-report.json & benchmark-summary.md cleanly
    const manifestPath = path.join(tmp, 'offline-manifest.json');
    const outDir = path.join(tmp, 'offline-out');
    writeJson(manifestPath, {
      model: 'gemini-4-hydrogen-xhigh',
      effort: 'high',
      runs: [
        {
          run_id: 'async_math__workflow__run_1',
          task_id: 'async_math',
          arm_id: 'workflow',
          run_index: 1,
          workspace_dir: mathWs,
          transcript_path: mathTranscript,
          wall_elapsed_ms: 12345
        }
      ]
    });
    const scored = runner.runEvalSuite({
      scoreManifest: manifestPath,
      outDir,
      runVerifiers: true,
      templatePath: path.join(__dirname, '..', 'scripts', 'benchmark', 'prompt_templates.json')
    });
    assert.strictEqual(scored.mode, 'scored');
    assert.ok(fs.existsSync(path.join(outDir, 'benchmark-report.json')));
    assert.ok(fs.existsSync(path.join(outDir, 'benchmark-summary.md')));
    assert.strictEqual(scored.report.groups[0].elapsed_ms.mean, 12345);
  });
}

testDryRunAndIsolatedMatrix();
testTelemetryCacheAndChildAggregation();
testDeliverableGradersAndRuleAudit();
console.log('ALL AGY Benchmark Harness & 8-KPI Tests PASSED!');
