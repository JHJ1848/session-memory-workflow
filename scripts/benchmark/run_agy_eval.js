#!/usr/bin/env node
/**
 * [AGY Multi-Orchestration Benchmark Runner]
 * Automated, repeatable runner comparing:
 *   - /run-workflow (workflow)
 *   - /swarm        (swarm)
 *   - unorchestrated (baseline)
 * across 3 multi-checkpoint prompt-only tasks in isolated temp workspaces.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const evalMetrics = require('./eval_metrics');

const DEFAULT_TEMPLATE_PATH = path.join(__dirname, 'prompt_templates.json');
const DEFAULT_TASKS = ['pelican', 'async_math', 'threejs_scene'];
const DEFAULT_ARMS = ['workflow', 'swarm', 'baseline'];

function parseArgs(argv = process.argv.slice(2)) {
  const opts = {
    tasks: [...DEFAULT_TASKS],
    arms: [...DEFAULT_ARMS],
    runs: 1,
    model: null,
    effort: null,
    timeoutSec: 300,
    isolateRoot: null,
    outDir: null,
    brainRoot: path.join(os.homedir(), '.gemini', 'antigravity', 'brain'),
    dryRun: false,
    cleanup: false,
    runVerifiers: true,
    scoreManifest: null,
    templatePath: DEFAULT_TEMPLATE_PATH,
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--dry-run' || a === '-d') opts.dryRun = true;
    else if (a === '--cleanup') opts.cleanup = true;
    else if (a === '--no-verifiers') opts.runVerifiers = false;
    else if (a === '--tasks' && argv[i + 1]) opts.tasks = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--arms' && argv[i + 1]) opts.arms = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--runs' && argv[i + 1]) opts.runs = Math.max(1, parseInt(argv[++i], 10) || 1);
    else if (a === '--model' && argv[i + 1]) opts.model = argv[++i].trim();
    else if (a === '--effort' && argv[i + 1]) opts.effort = argv[++i].trim();
    else if (a === '--timeout-sec' && argv[i + 1]) opts.timeoutSec = Math.max(30, parseInt(argv[++i], 10) || 300);
    else if (a === '--isolate-root' && argv[i + 1]) opts.isolateRoot = path.resolve(argv[++i]);
    else if (a === '--out' && argv[i + 1]) opts.outDir = path.resolve(argv[++i]);
    else if (a === '--brain-root' && argv[i + 1]) opts.brainRoot = path.resolve(argv[++i]);
    else if (a === '--score-manifest' && argv[i + 1]) opts.scoreManifest = path.resolve(argv[++i]);
    else if (a === '--templates' && argv[i + 1]) opts.templatePath = path.resolve(argv[++i]);
  }
  return opts;
}

function printHelp() {
  console.log([
    'Usage: node scripts/benchmark/run_agy_eval.js [options]',
    '',
    'Options:',
    '  --tasks <list>            Comma-separated tasks: pelican,async_math,threejs_scene',
    '  --arms <list>             Comma-separated arms: workflow,swarm,baseline',
    '  --runs <n>                Repetitions per (task, arm) for randomness CV (recommend >= 3)',
    '  --model <id>              Pin single AGY model (e.g. Hydrogen Extra high or flash)',
    '  --effort <level>          Reasoning effort (low|medium|high)',
    '  --timeout-sec <sec>       Per-run AGY print timeout (default 300)',
    '  --isolate-root <dir>      Isolated temp workspace root (default os.tmpdir()/agy-plugin-eval-*)',
    '  --out <dir>               Directory to write benchmark-report.json & benchmark-summary.md',
    '  --dry-run                 Provision isolated workspaces & prompts without invoking agy LLM',
    '  --score-manifest <file>   Re-score existing isolated runs + transcripts offline without LLM calls',
    '  --cleanup                 Delete temporary isolated workspaces after grading'
  ].join('\n'));
}

function loadPromptTemplates(templatePath = DEFAULT_TEMPLATE_PATH) {
  return JSON.parse(fs.readFileSync(templatePath, 'utf8'));
}

function renderPrompt(templates, taskId, armId, isolatedDir) {
  const task = templates.tasks && templates.tasks[taskId];
  const arm = templates.arms && templates.arms[armId];
  if (!task) throw new Error(`Unknown task_id: ${taskId}`);
  if (!arm) throw new Error(`Unknown arm_id: ${armId}`);

  const normDir = String(isolatedDir).replace(/\\/g, '/');
  const applyVars = str => String(str || '').replace(/\{\{ISOLATED_DIR\}\}/g, normDir);

  const lines = [
    `# 评测任务: ${task.title}`,
    `# 编排对照组: ${arm.label} (${arm.arm_id})`,
    `# 隔离工作区: ${normDir}`,
    '',
    '## 一、编排模式约束',
    applyVars(arm.instruction),
    '',
    '## 二、高层需求与自采 Checkpoints',
    applyVars(task.objective),
    ...task.requirements.map(r => `- ${applyVars(r)}`),
    '',
    '## 三、全局规则与细微规范（全过程审计）',
    ...(templates.common_subtle_rules || []).map((r, i) => `${i + 1}. ${applyVars(r)}`)
  ];

  return lines.join('\n') + '\n';
}

function sanitizeAgyChildEnv(baseEnv = process.env) {
  const clean = { ...baseEnv };
  // GOTCHA-002: prevent benchmark runs from inheriting parent conversation/trajectory metadata
  delete clean.ANTIGRAVITY_CONVERSATION_ID;
  delete clean.ANTIGRAVITY_TRAJECTORY_ID;
  delete clean.ANTIGRAVITY_SOURCE_METADATA;
  delete clean.ANTIGRAVITY_PROJECT_ID;
  return clean;
}

function provisionRunMatrix(opts, templates) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const isolateRoot = opts.isolateRoot || path.join(os.tmpdir(), `agy-plugin-eval-${stamp}`);
  fs.mkdirSync(isolateRoot, { recursive: true });

  const entries = [];
  for (const taskId of opts.tasks) {
    for (const armId of opts.arms) {
      for (let runIndex = 1; runIndex <= opts.runs; runIndex++) {
        const runId = `${taskId}__${armId}__run_${runIndex}`;
        const wsDir = path.join(isolateRoot, runId);
        fs.mkdirSync(wsDir, { recursive: true });
        const promptText = renderPrompt(templates, taskId, armId, wsDir);
        const promptFile = path.join(wsDir, '.eval_prompt.txt');
        fs.writeFileSync(promptFile, promptText, 'utf8');
        entries.push({
          run_id: runId,
          task_id: taskId,
          arm_id: armId,
          run_index: runIndex,
          workspace_dir: wsDir,
          prompt_file: promptFile,
          prompt_text: promptText
        });
      }
    }
  }

  const outDir = opts.outDir || path.join(isolateRoot, '_reports');
  fs.mkdirSync(outDir, { recursive: true });
  const manifestPath = path.join(outDir, 'run-manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify({
    created_at: new Date().toISOString(),
    isolate_root: isolateRoot,
    out_dir: outDir,
    model: opts.model,
    effort: opts.effort,
    runs: entries.map(({ prompt_text, ...rest }) => rest)
  }, null, 2), 'utf8');

  return { isolateRoot, outDir, manifestPath, entries };
}

function listBrainMtimes(brainRoot) {
  const map = new Map();
  if (!brainRoot || !fs.existsSync(brainRoot)) return map;
  for (const entry of fs.readdirSync(brainRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const tPath = path.join(brainRoot, entry.name, '.system_generated', 'logs', 'transcript.jsonl');
    if (fs.existsSync(tPath)) {
      try {
        map.set(entry.name, fs.statSync(tPath).mtimeMs);
      } catch {}
    }
  }
  return map;
}

function extractConversationIdFromStream(stdoutText, beforeMtimes, brainRoot, afterStartMs) {
  const uuidRe = /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i;
  for (const line of String(stdoutText || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      const cid = obj.conversationId || obj.conversation_id || (obj.session && obj.session.id);
      if (cid && uuidRe.test(cid)) return cid.match(uuidRe)[1];
    } catch {}
  }

  // Fallback: detect newly created or freshly updated transcript in brainRoot
  if (brainRoot && fs.existsSync(brainRoot)) {
    let newest = null;
    let newestTime = 0;
    for (const entry of fs.readdirSync(brainRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const tPath = path.join(brainRoot, entry.name, '.system_generated', 'logs', 'transcript.jsonl');
      if (!fs.existsSync(tPath)) continue;
      try {
        const mtime = fs.statSync(tPath).mtimeMs;
        const prev = beforeMtimes.get(entry.name) || 0;
        if (mtime > prev && mtime >= afterStartMs - 1000 && mtime > newestTime) {
          newestTime = mtime;
          newest = entry.name;
        }
      } catch {}
    }
    if (newest) return newest;
  }
  return null;
}

function executeSingleAgyRun(entry, opts) {
  const beforeMtimes = listBrainMtimes(opts.brainRoot);
  const startMs = Date.now();
  const agyArgs = [
    '-p', entry.prompt_text,
    '--output-format', 'stream-json',
    '--mode', 'accept-edits',
    '--dangerously-skip-permissions',
    '--print-timeout', `${opts.timeoutSec}s`,
    '--add-dir', entry.workspace_dir
  ];
  if (opts.model) agyArgs.push('--model', opts.model);
  if (opts.effort) agyArgs.push('--effort', opts.effort);

  const proc = spawnSync('agy', agyArgs, {
    cwd: entry.workspace_dir,
    env: sanitizeAgyChildEnv(process.env),
    encoding: 'utf8',
    timeout: (opts.timeoutSec + 30) * 1000,
    shell: process.platform === 'win32'
  });
  const wallElapsedMs = Date.now() - startMs;

  const streamOutPath = path.join(entry.workspace_dir, '.eval_stream.jsonl');
  fs.writeFileSync(streamOutPath, proc.stdout || '', 'utf8');

  const convId = extractConversationIdFromStream(proc.stdout, beforeMtimes, opts.brainRoot, startMs);
  const transcriptPath = convId
    ? path.join(opts.brainRoot, convId, '.system_generated', 'logs', 'transcript.jsonl')
    : null;

  return {
    exit_code: proc.status,
    stderr: (proc.stderr || '').slice(0, 1000),
    conversation_id: convId,
    transcript_path: transcriptPath && fs.existsSync(transcriptPath) ? transcriptPath : null,
    wall_elapsed_ms: wallElapsedMs
  };
}

function buildSummaryMarkdown(report, meta = {}) {
  const lines = [
    '# AGY 多编排插件性能评测报告 (Benchmark Summary)',
    '',
    `- 生成时间: ${report.generated_at}`,
    `- 隔离根目录: ${meta.isolateRoot || 'N/A'}`,
    `- 锁定模型/深度: ${meta.model || '未指定（强烈建议锁定统一模型，如 Hydrogen Extra high 或最新 flash）'} / ${meta.effort || 'default'}`,
    `- 样本总数: ${report.total_runs}`,
    '',
    '## 一、分组汇总指标 (8 KPIs Summary)',
    '',
    '```json',
    JSON.stringify(report.groups, null, 2),
    '```',
    '',
    '## 二、插件反向优化建议 (Plugin Optimization Targets)',
    ''
  ];

  if (report.optimization_recommendations.length === 0) {
    lines.push('- 暂无触发阈值的异常优化项（或当前为仅含样本框架预览）。');
  } else {
    for (const rec of report.optimization_recommendations) {
      lines.push(`- [${rec.severity.toUpperCase()}] \`${rec.target_module}\`: ${rec.trigger} -> ${rec.action}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

function runEvalSuite(opts) {
  const templates = loadPromptTemplates(opts.templatePath);

  if (opts.scoreManifest) {
    const manifest = JSON.parse(fs.readFileSync(opts.scoreManifest, 'utf8'));
    const runReports = (manifest.runs || []).map(item => evalMetrics.evaluateSingleRun({
      runId: item.run_id,
      taskId: item.task_id,
      armId: item.arm_id,
      runIndex: item.run_index,
      workspaceDir: item.workspace_dir,
      rootTranscriptPath: item.transcript_path,
      brainRoot: opts.brainRoot,
      wallElapsedMs: item.wall_elapsed_ms,
      runVerifiers: opts.runVerifiers
    }));
    const report = evalMetrics.aggregateBenchmarkRuns(runReports);
    const outDir = opts.outDir || manifest.out_dir || path.dirname(opts.scoreManifest);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'benchmark-report.json'), JSON.stringify(report, null, 2), 'utf8');
    fs.writeFileSync(path.join(outDir, 'benchmark-summary.md'), buildSummaryMarkdown(report, manifest), 'utf8');
    return { mode: 'scored', outDir, report };
  }

  const provisioned = provisionRunMatrix(opts, templates);
  if (opts.dryRun) {
    const drySummary = {
      mode: 'dry-run',
      isolate_root: provisioned.isolateRoot,
      out_dir: provisioned.outDir,
      manifest_path: provisioned.manifestPath,
      matrix_count: provisioned.entries.length,
      tasks: opts.tasks,
      arms: opts.arms,
      runs_per_cell: opts.runs,
      recommended_models: templates.recommended_models,
      token_budget_warning: templates.token_budget_warning
    };
    return drySummary;
  }

  const runReports = [];
  const enrichedManifestRuns = [];
  for (const entry of provisioned.entries) {
    const execMeta = executeSingleAgyRun(entry, opts);
    const graded = evalMetrics.evaluateSingleRun({
      runId: entry.run_id,
      taskId: entry.task_id,
      armId: entry.arm_id,
      runIndex: entry.run_index,
      workspaceDir: entry.workspace_dir,
      rootTranscriptPath: execMeta.transcript_path,
      brainRoot: opts.brainRoot,
      wallElapsedMs: execMeta.wall_elapsed_ms,
      runVerifiers: opts.runVerifiers
    });
    graded.execution = execMeta;
    runReports.push(graded);
    enrichedManifestRuns.push({
      run_id: entry.run_id,
      task_id: entry.task_id,
      arm_id: entry.arm_id,
      run_index: entry.run_index,
      workspace_dir: entry.workspace_dir,
      transcript_path: execMeta.transcript_path,
      wall_elapsed_ms: execMeta.wall_elapsed_ms
    });
  }

  fs.writeFileSync(provisioned.manifestPath, JSON.stringify({
    created_at: new Date().toISOString(),
    isolateRoot: provisioned.isolateRoot,
    outDir: provisioned.outDir,
    model: opts.model,
    effort: opts.effort,
    runs: enrichedManifestRuns
  }, null, 2), 'utf8');

  const report = evalMetrics.aggregateBenchmarkRuns(runReports);
  const reportJsonPath = path.join(provisioned.outDir, 'benchmark-report.json');
  const summaryMdPath = path.join(provisioned.outDir, 'benchmark-summary.md');
  fs.writeFileSync(reportJsonPath, JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(summaryMdPath, buildSummaryMarkdown(report, {
    isolateRoot: provisioned.isolateRoot,
    model: opts.model,
    effort: opts.effort
  }), 'utf8');

  if (opts.cleanup) {
    for (const entry of provisioned.entries) {
      require('../../skills/project-memory/scripts/runtime/filesystem').removeOwnedDirectory(provisioned.isolateRoot,entry.workspace_dir);
    }
  }

  return {
    mode: 'live',
    isolate_root: provisioned.isolateRoot,
    report_json: reportJsonPath,
    summary_md: summaryMdPath,
    report
  };
}

function main() {
  const opts = parseArgs();
  if (opts.help) {
    printHelp();
    return;
  }
  const output = runEvalSuite(opts);
  console.log(JSON.stringify(output, null, 2));
}

if (require.main === module) {
  main();
}

module.exports = {
  DEFAULT_TASKS,
  DEFAULT_ARMS,
  parseArgs,
  loadPromptTemplates,
  renderPrompt,
  sanitizeAgyChildEnv,
  provisionRunMatrix,
  buildSummaryMarkdown,
  runEvalSuite
};
