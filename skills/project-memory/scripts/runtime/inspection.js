'use strict';

const { POLICY_VALUES, TOPICS_INDEX_START, TOPICS_INDEX_END, FEATURES_INDEX_START,
  FEATURES_INDEX_END, CHANGE_INDEX_START, CHANGE_INDEX_END } = require('./constants');
const { path, readText, existingFile, toProjectPath, runtimePaths, samePath } = require('./filesystem');
const { inspectFramework } = require('./framework');
const { checkIntegrity } = require('./records');
const { readScenes } = require('./scenes');
const { parseIndexEntries, resolveIndexedDocument } = require('./retrieval');

// Explicit, read-only review. Never emit the underlying note or infer a
// business conflict from text similarity, file dates or missing tests.
function reviewMemory(root, framework) {
  if (framework.status !== 'ready') return { status: 'not_ready', framework_status: framework.status };
  const main = path.resolve(root, framework.memory);
  const files = new Set([main]);
  const findings = [];
  let total = 0;
  let scenes = 0;
  const today = new Date().toISOString().slice(0, 10);
  for (const file of files) {
    const content = readText(file);
    const indexes = [[CHANGE_INDEX_START, CHANGE_INDEX_END]];
    if (file === main) indexes.push([TOPICS_INDEX_START, TOPICS_INDEX_END]);
    else indexes.push([FEATURES_INDEX_START, FEATURES_INDEX_END]);
    for (const [start, end] of indexes) {
      for (const entry of parseIndexEntries(content, start, end)) {
        const target = resolveIndexedDocument(root, file, entry.href);
        if (target) files.add(target);
      }
    }
    for (const scene of readScenes(content, today)) {
      scenes++;
      const reasons = [];
      if (scene.state === 'needs-review') reasons.push(scene.due ? 'review_due' : 'needs_review');
      if (scene.state === 'superseded') {
        const href = scene.replacement?.match(/\]\((.+)\)$/)?.[1];
        const target = href && resolveIndexedDocument(root, file, href);
        if (!target) reasons.push('missing_successor');
        else if (samePath(file, target) && !href.includes('#')) reasons.push('self_reference');
        if (scene.declared === 'active') reasons.push('active_with_successor');
      }
      if (!reasons.length) continue;
      total++;
      if (findings.length < 20) findings.push({ path: toProjectPath(root, file), line: scene.heading.line, reasons });
    }
  }
  return { status: 'reviewed', as_of: today, files: files.size, scenes, total, findings, omitted: total - findings.length };
}

function inspect(projectRoot, options = {}) {
  const framework = inspectFramework(projectRoot);
  const paths = runtimePaths(projectRoot);
  let policy = { memory_get_mode: 'auto', source: 'default' };
  if (existingFile(paths.policy)) {
    try {
      const parsed = JSON.parse(readText(paths.policy));
      if (POLICY_VALUES.has(parsed.memory_get_mode)) {
        policy = { memory_get_mode: parsed.memory_get_mode, source: 'runtime' };
      } else {
        policy = { invalid: true, source: 'runtime' };
      }
    } catch (error) {
      policy = { invalid: true, source: 'runtime' };
    }
  }

  const integrity = checkIntegrity(projectRoot);

  return {
    status: 'inspected',
    project_root: projectRoot,
    runtime_path: toProjectPath(projectRoot, paths.runtime),
    framework,
    policy,
    integrity,
    ...(options.review ? { review: reviewMemory(projectRoot, framework) } : {}),
    summary: framework.status === 'ready' && integrity.status === 'valid'
      ? '项目记忆框架已就绪，所有受控引用完整性校验通过。'
      : `项目记忆框架状态：${framework.status}，引用完整性：${integrity.status}。`,
  };
}

module.exports = { inspect };
