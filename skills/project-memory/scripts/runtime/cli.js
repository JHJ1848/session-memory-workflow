'use strict';

const { POLICY_VALUES, BOOLEAN_OPTIONS } = require('./constants');
const { fail } = require('./errors');
const { resolveProjectRoot, writeJsonAtomic, toProjectPath } = require('./filesystem');
const { initialize, readPolicy, readPolicyReadOnly } = require('./framework');
const { retrieve } = require('./retrieval');
const { appendMainTaskMaterial, appendChildTaskMaterial, updateTaskPath } = require('./tasks');
const { appendFormalRecord, provisionTopic } = require('./records');
const { rotate, cleanup } = require('./archive-retention');
const { inspect } = require('./inspection');
const { outline } = require('./markdown-outline');
const { checkedSummary, readProduct, saveProduct } = require('./product');

function parseArgs(argv) {
  const [command, ...remaining] = argv;
  if (!command) {
    fail('用法：project-memory.js <inspect|init|product|provision|policy|get|outline|temp|draft|path|put|rotate|cleanup> [选项]。');
  }
  const rest = [...remaining];
  let subcommand = null;
  if (command === 'policy' && rest[0] && !rest[0].startsWith('--')) {
    subcommand = rest.shift();
  }
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith('--')) {
      fail(`未预期的参数：${token}`);
    }
    const key = token.slice(2);
    if (BOOLEAN_OPTIONS.has(key)) {
      options[key] = true;
      continue;
    }
    const value = rest[index + 1];
    if (!value || value.startsWith('--')) {
      fail(`缺少 --${key} 的取值。`);
    }
    options[key] = value;
    index += 1;
  }
  return { command, subcommand, options };
}

function run(argv, { compact = false } = {}) {
  const { command, subcommand, options } = parseArgs(argv);
  const projectRoot = resolveProjectRoot(options.project || options['project-root']);
  const { runtimePaths, fs, path, ensureSafeDirectory, assertSafeProjectFile, assertSafeExistingDirectory } = require('./filesystem');
  const runtime = runtimePaths(projectRoot).runtime;
  if (['temp','draft','path','rotate','cleanup','put'].includes(command) &&
      (fs.existsSync(runtime) || ['temp','draft','path'].includes(command))) {
    ensureSafeDirectory(projectRoot,runtime);
    assertSafeExistingDirectory(projectRoot,runtime);
    const lock = assertSafeProjectFile(projectRoot,path.join(runtime,'evidence.lock'),false);
    return require('./lock').withLock(lock, () => execute(command,subcommand,options,projectRoot,compact),
      {staleTimeout: 30 * 60 * 1000});
  }
  return execute(command,subcommand,options,projectRoot,compact);
}

function execute(command,subcommand,options,projectRoot,compact) {
  let result;
  switch (command) {
    case 'inspect':
      result = inspect(projectRoot, options);
      break;
    case 'init':
      if (options.product !== undefined) checkedSummary(options.product);
      result = initialize(projectRoot, options);
      if (['initialized', 'already_initialized', 'repaired_links'].includes(result.status)) {
        result.product = saveProduct(projectRoot, options, true);
      }
      break;
    case 'product':
      result = options.summary === undefined ? readProduct(projectRoot) : saveProduct(projectRoot, options);
      break;
    case 'policy': {
      const action = subcommand || (options.set ? 'set' : 'get');
      if (action === 'get') {
        const { paths, policy, source } = readPolicyReadOnly(projectRoot);
        result = { status: 'read', policy, source, path: toProjectPath(projectRoot, paths.policy) };
      } else if (action === 'set') {
        const mode = options.mode || options.set;
        if (!POLICY_VALUES.has(mode)) {
          fail('policy set 需要 --mode only_once|auto|manually|do_not_get。');
        }
        const { paths } = readPolicy(projectRoot);
        writeJsonAtomic(paths.policy, { memory_get_mode: mode });
        result = { status: 'updated', policy: { memory_get_mode: mode }, path: toProjectPath(projectRoot, paths.policy) };
      } else {
        fail('用法：policy get | policy set --mode only_once|auto|manually|do_not_get');
      }
      break;
    }
    case 'get':
      result = retrieve(projectRoot, options, compact && !options.full);
      break;
    case 'provision':
      result = provisionTopic(projectRoot, options);
      break;
    case 'outline':
      result = outline(projectRoot, options);
      break;
    case 'temp':
      if (options.status) {
        fail('temp 不再支持 --status；证据清单不跟踪任务生命周期状态。');
      }
      result = appendMainTaskMaterial(projectRoot, options);
      break;
    case 'draft':
      result = appendChildTaskMaterial(projectRoot, options);
      break;
    case 'path':
      result = updateTaskPath(projectRoot, options);
      break;
    case 'put':
      result = appendFormalRecord(projectRoot, options);
      if (result.status === 'archived' || (result.status === 'duplicate' && options['task-result'])) {
        try {
          const usage = require('./activity').noteArchive(projectRoot, result, options);
          result.usage = usage.kind;
          if (usage.maintenance || usage.completedNow) {
            try {
              const roll = rotate(projectRoot,1);
              const clean = usage.maintenance ? cleanup(projectRoot) : {};
              result.retention = { rotated:roll.archives?.length || 0, deleted:clean.deleted?.length || 0,
                preserved:(roll.skipped?.length || 0) + (clean.skipped?.length || 0) };
            } catch { result.retention = {warning:'滚动整理未完成，请核对受管目录。'}; }
          }
        } catch {
          result.usage = 'not_recorded';
          result.usage_warning = '未计入月报，请核对交付字段、旧收据和月度文件。归档结果不受影响。';
        }
      }
      break;
    case 'rotate':
      result = rotate(projectRoot);
      break;
    case 'cleanup':
      result = cleanup(projectRoot);
      break;
    default:
      fail('用法：project-memory.js <inspect|init|product|provision|policy|get|outline|temp|draft|path|put|rotate|cleanup> [--project-root <路径>]');
  }
  if (['inspect', 'get', 'init'].includes(command)) {
    const apply = command === 'init' && ['initialized', 'already_initialized', 'repaired_links'].includes(result.status);
    const directory = require('../../../../scripts/state_directory').prepare(projectRoot, apply);
    if (directory.message) result.state_directory = directory;
  }
  return result;
}

module.exports = { run, parseArgs };
