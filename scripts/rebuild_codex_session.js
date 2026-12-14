#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const stateStore = require('./task_loop_state');
const { readTopLevelMeta, sharedWorktreeRoot } = require('./hooks/codex_session_health');

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function inside(directory, file) {
  const relative = path.relative(directory, file);
  return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function physicalMissingPath(file) {
  let ancestor = file;
  while (!fs.lstatSync(ancestor, { throwIfNoEntry: false })) {
    ancestor = path.dirname(ancestor);
  }
  try {
    return path.resolve(fs.realpathSync(ancestor), path.relative(ancestor, file));
  } catch (error) {
    fail('TL_REBUILD_PROJECT', `Cannot verify missing worktree ancestor: ${error.message}`);
  }
}

function readDocument(file, optional = false) {
  if (optional && !fs.existsSync(file)) return null;
  const document = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!document || Array.isArray(document) || typeof document !== 'object') {
    fail('TL_REBUILD_INVALID_STATE', `Expected a JSON object: ${file}`);
  }
  return document;
}

function stateFiles(root) {
  const dir = stateStore.resolveStateDir(root);
  return {
    sessions: path.join(dir, 'sessions.json'),
    topics: path.join(dir, 'topics.json'),
    sessionMirror: path.join(dir, 'sessions.codex.json'),
    topicMirror: path.join(dir, 'topics.codex.json')
  };
}

/** Resolve only the explicitly selected project, document and bounded physical transcript. */
function inspectTarget(options) {
  const root = fs.realpathSync(options.workspace);
  const files = stateFiles(root);
  if (!fs.existsSync(files.sessions) || !inside(root, fs.realpathSync(files.sessions))) {
    fail('TL_REBUILD_PROJECT', 'The selected project needs its own .agents/session-memory-workflow/sessions.json (or legacy .agents/task-loop/sessions.json)');
  }
  for (const file of Object.values(files)) {
    if (fs.existsSync(file) && (!inside(root, fs.realpathSync(file)) || !fs.statSync(file).isFile())) {
      fail('TL_REBUILD_PROJECT', 'State files must be regular files in the selected project');
    }
  }
  const memoryDoc = options.memoryDoc;
  if (!memoryDoc || path.isAbsolute(memoryDoc) || memoryDoc.includes('\\') ||
      memoryDoc.split('/').includes('..')) {
    fail('TL_REBUILD_MEMORY', 'memory-doc must be a project-relative path');
  }
  const memoryFile = path.resolve(root, memoryDoc);
  const memoryRoot = options.module === 'main' ? path.join(root, 'docs') : path.join(root, 'docs', 'memory');
  if (!inside(memoryRoot, memoryFile) || !inside(memoryRoot, fs.realpathSync(memoryFile)) ||
      !fs.statSync(memoryFile).isFile() ||
      (options.module === 'main' ? memoryDoc !== 'docs/MEMORY.md' : path.basename(memoryFile) !== options.module + '.md')) {
    fail('TL_REBUILD_MEMORY', 'The memory document does not belong to the selected project/module');
  }
  const home = options.codexHome || process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const sessionsRoot = fs.realpathSync(path.join(home, 'sessions'));
  const transcript = fs.realpathSync(options.oldSessionPath);
  if (!inside(sessionsRoot, transcript) || path.extname(transcript) !== '.jsonl') {
    fail('TL_REBUILD_TRANSCRIPT', 'old-session-path must be a physical JSONL file inside Codex sessions');
  }
  // Read only the first bounded metadata record, using the same top-level checks as the Hook.
  const fd = fs.openSync(transcript, 'r');
  let oldId;
  try {
    const buffer = Buffer.alloc(256 * 1024);
    const count = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const end = buffer.subarray(0, count).indexOf(10);
    if (end < 0) fail('TL_REBUILD_TRANSCRIPT', 'Missing bounded session_meta record');
    const first = JSON.parse(buffer.subarray(0, end).toString('utf8'));
    oldId = first.type === 'session_meta' && first.payload && (first.payload.id || first.payload.session_id);
  } finally {
    fs.closeSync(fd);
  }
  if (!UUID.test(oldId || '')) fail('TL_REBUILD_OLD_ID', 'Physical session_meta has no formal threadId');
  const meta = readTopLevelMeta(transcript, oldId);
  let sameProject = false;
  let oldWorktreeMissing = false;
  if (meta?.cwd && path.isAbsolute(meta.cwd)) {
    const cwdPath = path.resolve(meta.cwd);
    if (!fs.existsSync(cwdPath)) {
      const allowed = options.allowMissingWorktree === true || options.allowMissingWorktree === 'true';
      if (allowed && !fs.lstatSync(cwdPath, { throwIfNoEntry: false }) &&
          inside(path.resolve(home, 'worktrees'), cwdPath) &&
          inside(path.join(fs.realpathSync(home), 'worktrees'), physicalMissingPath(cwdPath))) {
        sameProject = true;
        oldWorktreeMissing = true;
      }
    } else {
      const cwd = fs.realpathSync(cwdPath);
      sameProject = path.relative(root, cwd) === '';
      if (!sameProject && fs.existsSync(path.join(cwd, '.git')) && fs.statSync(path.join(cwd, '.git')).isFile()) {
        let sharedRoot;
        try {
          sharedRoot = sharedWorktreeRoot(cwd);
        } catch (error) {
          fail('TL_REBUILD_PROJECT', `Cannot verify reciprocal worktree pointers: ${error.message}`);
        }
        sameProject = sharedRoot && path.relative(root, fs.realpathSync(sharedRoot)) === '';
      }
    }
  }
  if (!meta || !sameProject) {
    fail('TL_REBUILD_PROJECT', 'Physical session_meta is not a top-level thread in the selected project');
  }
  return { root, files, memoryDoc, transcript, oldId, oldWorktreeMissing };
}

function registeredBinding(document, options, target, expectedId) {
  if (![4, 5].includes(document.schema_version) || !document.vendors?.codex) {
    fail('TL_REBUILD_LEGACY_STATE', 'Rebuild requires an existing v4/v5 Codex vendor partition');
  }
  const partition = document.vendors.codex;
  if (!partition.modules || typeof partition.modules !== 'object' ||
      Array.isArray(partition.modules) || !Array.isArray(partition.sessions)) {
    fail('TL_REBUILD_INVALID_STATE', 'Invalid Codex module/session collections');
  }
  const binding = Object.hasOwn(partition.modules || {}, options.module) ? partition.modules[options.module] : null;
  if (!binding || binding.session_id !== expectedId || binding.id_kind !== 'threadId' ||
      binding.resumable !== true || (binding.vendor && binding.vendor !== 'codex') ||
      binding.memory_doc !== target.memoryDoc || typeof binding.title !== 'string' || !binding.title.trim()) {
    fail('TL_REBUILD_BINDING_CONFLICT', 'Registered Codex module, memory document or expected threadId has changed');
  }
  const rows = (partition.sessions || []).filter(item => item.module_key === options.module || item.session_id === expectedId);
  if (rows.length !== 1 || rows[0].module_key !== options.module || rows[0].session_id !== expectedId ||
      rows[0].id_kind !== 'threadId' || rows[0].resumable !== true ||
      (rows[0].vendor && rows[0].vendor !== 'codex') ||
      !Array.isArray(rows[0].memory_docs) || !rows[0].memory_docs.includes(target.memoryDoc)) {
    fail('TL_REBUILD_INVALID_STATE', 'The module and sessions registration are inconsistent');
  }
  const isMain = options.module === 'main';
  if ((isMain && partition.main_thread_id !== expectedId) ||
      (!isMain && (partition.main_thread_id === expectedId || binding.is_main === true)) ||
      Object.entries(partition.modules).some(([key, value]) => key !== options.module && value.session_id === expectedId)) {
    fail('TL_REBUILD_INVALID_STATE', 'The selected thread has inconsistent or ambiguous Main/module registration');
  }
  return { partition, binding, row: rows[0], isMain };
}

/** Pure read-only preflight. Host tools use title/old_thread_id to create a replacement. */
function preflight(options) {
  const target = inspectTarget(options);
  const document = readDocument(target.files.sessions);
  const { binding, isMain } = registeredBinding(document, options, target, target.oldId);
  return {
    status: 'ready', vendor: 'codex', workspace: target.root, module_key: options.module,
    role: isMain ? 'main' : 'topic', title: binding.title, memory_doc: target.memoryDoc,
    old_thread_id: target.oldId, old_session_path: target.transcript,
    old_worktree_missing: target.oldWorktreeMissing,
    revision: document.revision ?? null
  };
}

function replacementTopic(binding, moduleKey, isMain) {
  return {
    topic_key: moduleKey, name: binding.title, session_id: binding.session_id,
    vendor: 'codex', resumable: true, lifecycle_status: stateStore.SESSION_STATUS.BOUND,
    id_kind: 'threadId', is_main: isMain, tags: binding.tags || [], memory_doc: binding.memory_doc
  };
}

function prepareMirrors(target, partition, moduleKey, binding, isMain) {
  const topics = readDocument(target.files.topics, true) ||
    { schema_version: 5, revision: 0, vendors: {} };
  if (![4, 5].includes(topics.schema_version) || !topics.vendors || Array.isArray(topics.vendors)) {
    fail('TL_REBUILD_INVALID_STATE', 'topics.json must have v4/v5 vendor partitions');
  }
  const topicPartition = topics.vendors.codex || { vendor: 'codex', topics: [] };
  if (!Array.isArray(topicPartition.topics)) fail('TL_REBUILD_INVALID_STATE', 'Invalid Codex topics list');
  const matches = topicPartition.topics.filter(item => item.topic_key === moduleKey);
  if (matches.length > 1) fail('TL_REBUILD_INVALID_STATE', 'Duplicate module in Codex topics');
  const nextTopic = { ...(matches[0] || {}), ...replacementTopic(binding, moduleKey, isMain) };
  const nextTopics = matches.length
    ? topicPartition.topics.map(item => item.topic_key === moduleKey ? nextTopic : item)
    : topicPartition.topics.concat(nextTopic);
  const topicsChanged = JSON.stringify(nextTopics) !== JSON.stringify(topicPartition.topics);
  topicPartition.topics = nextTopics;
  if (topicsChanged) topicPartition.updated_at = partition.updated_at;
  topics.vendors.codex = topicPartition;
  if (topicsChanged) {
    topics.updated_at = partition.updated_at;
    topics.revision = (topics.revision || 0) + 1;
  }
  const sessionMirror = {
    ...(readDocument(target.files.sessionMirror, true) || {}), ...partition, schema_version: 3, vendor: 'codex'
  };
  const topicMirror = {
    ...(readDocument(target.files.topicMirror, true) || {}), ...topicPartition, schema_version: 3, vendor: 'codex'
  };
  return { topics, sessionMirror, topicMirror };
}

function writeIfChanged(file, document) {
  if (JSON.stringify(readDocument(file, true)) !== JSON.stringify(document)) {
    stateStore.atomicWriteJson(file, document);
  }
}

/**
 * Replace only a currently registered binding inside a real exclusive interval.
 * An operation marker makes partial mirror writes recoverable by the same retry.
 * The lock coordinates rebuild and StateStore writers, not legacy raw file writes.
 */
function commit(options) {
  if (options.idKind !== 'threadId' || !UUID.test(options.newThreadId || '') ||
      !UUID.test(options.expectedOldThreadId || '') || !UUID.test(options.operationId || '') ||
      options.newThreadId === options.expectedOldThreadId) {
    fail('TL_REBUILD_NEW_ID', 'Commit requires distinct formal old/new IDs, id-kind threadId and a UUID operation-id');
  }
  if (options.title !== undefined && (typeof options.title !== 'string' || !options.title.trim() ||
      /[\r\n]/.test(options.title))) {
    fail('TL_REBUILD_TITLE', 'title must be a non-empty single-line host title');
  }
  const target = inspectTarget(options);
  if (target.oldId !== options.expectedOldThreadId) {
    fail('TL_REBUILD_OLD_ID', 'expected-old-thread-id does not match physical session_meta');
  }
  return stateStore.withStateLock(target.files.sessions, () =>
    stateStore.withStateLock(target.files.topics, () => {
      const document = readDocument(target.files.sessions);
      const current = document.vendors?.codex?.modules?.[options.module];
      const previous = current?.last_rebuild;
      const retry = current?.session_id === options.newThreadId &&
        previous?.operation_id === options.operationId &&
        previous.old_thread_id === target.oldId && previous.new_thread_id === options.newThreadId;
      const { partition, binding, row, isMain } =
        registeredBinding(document, options, target, retry ? options.newThreadId : target.oldId);
      if (retry && options.title !== undefined && options.title !== previous.title) {
        fail('TL_REBUILD_OPERATION_CONFLICT', 'Retry title differs from the committed operation');
      }
      if (!retry && (partition.main_thread_id === options.newThreadId ||
          Object.values(partition.modules).some(item => item.session_id === options.newThreadId) ||
          partition.sessions.some(item => item.session_id === options.newThreadId))) {
        fail('TL_REBUILD_NEW_ID', 'The new threadId is already registered');
      }
      if (!retry && previous?.operation_id === options.operationId) {
        fail('TL_REBUILD_OPERATION_CONFLICT', 'operation-id was already used for a different replacement');
      }
      if (!retry) {
        binding.session_id = options.newThreadId;
        if (options.title !== undefined) binding.title = options.title;
        binding.is_main = isMain;
        binding.lifecycle_status = stateStore.SESSION_STATUS.BOUND;
        binding.last_rebuild = {
          operation_id: options.operationId, old_thread_id: target.oldId,
          new_thread_id: options.newThreadId, old_session_path: target.transcript, title: binding.title
        };
        row.session_id = options.newThreadId;
        row.title = binding.title;
        row.is_main = isMain;
        row.lifecycle_status = stateStore.SESSION_STATUS.BOUND;
        if (isMain) partition.main_thread_id = options.newThreadId;
        partition.updated_at = new Date().toISOString();
        document.updated_at = partition.updated_at;
        document.revision = (document.revision || 0) + 1;
      }
      const mirrors = prepareMirrors(target, partition, options.module, binding, isMain);
      // Validate every source before the authoritative replacement. A retry repairs derived mirrors.
      if (!retry) stateStore.atomicWriteJson(target.files.sessions, document);
      writeIfChanged(target.files.topics, mirrors.topics);
      writeIfChanged(target.files.sessionMirror, mirrors.sessionMirror);
      writeIfChanged(target.files.topicMirror, mirrors.topicMirror);
      const verified = readDocument(target.files.sessions);
      registeredBinding(verified, options, target, options.newThreadId);
      const mirrorSessions = readDocument(target.files.sessionMirror);
      const mirrorTopics = readDocument(target.files.topicMirror);
      const storedTopics = readDocument(target.files.topics).vendors.codex;
      if (JSON.stringify(mirrorSessions.modules) !== JSON.stringify(partition.modules) ||
          JSON.stringify(mirrorSessions.sessions) !== JSON.stringify(partition.sessions) ||
          mirrorSessions.main_thread_id !== partition.main_thread_id ||
          JSON.stringify(mirrorTopics.topics) !== JSON.stringify(mirrors.topicMirror.topics) ||
          JSON.stringify(storedTopics.topics) !== JSON.stringify(mirrorTopics.topics)) {
        fail('TL_REBUILD_SYNC_INCOMPLETE', 'Binding was committed but mirror verification failed; retry the same operation');
      }
      return {
        status: retry ? 'already_committed' : 'committed', vendor: 'codex',
        workspace: target.root, module_key: options.module, role: isMain ? 'main' : 'topic',
        title: binding.title, memory_doc: target.memoryDoc, old_thread_id: target.oldId,
        old_worktree_missing: target.oldWorktreeMissing,
        new_thread_id: options.newThreadId, operation_id: options.operationId,
        binding_verified: true, mirrors_verified: true, archive_old_thread_id: target.oldId
      };
    }));
}

function main(argv) {
  const [command, ...args] = argv;
  const names = {
    workspace: 'workspace', module: 'module', 'memory-doc': 'memoryDoc',
    'old-session-path': 'oldSessionPath', 'codex-home': 'codexHome',
    'expected-old-thread-id': 'expectedOldThreadId', 'new-thread-id': 'newThreadId',
    'id-kind': 'idKind', 'operation-id': 'operationId', title: 'title',
    'allow-missing-worktree': 'allowMissingWorktree'
  };
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = names[args[index]?.slice(2)];
    if (!args[index]?.startsWith('--') || !key || !args[index + 1] || Object.hasOwn(options, key)) {
      fail('TL_REBUILD_ARGUMENTS', 'Unknown, duplicate or missing CLI argument');
    }
    options[key] = args[index + 1];
  }
  if (!['preflight', 'commit'].includes(command) ||
      !['workspace', 'module', 'memoryDoc', 'oldSessionPath'].every(key => options[key]) ||
      !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(options.module)) {
    fail('TL_REBUILD_ARGUMENTS', 'Use preflight|commit --workspace --module --memory-doc --old-session-path');
  }
  return command === 'preflight' ? preflight(options) : commit(options);
}

if (require.main === module) {
  try {
    process.stdout.write(JSON.stringify(main(process.argv.slice(2)), null, 2) + '\n');
  } catch (error) {
    process.stdout.write(JSON.stringify({
      status: 'error', code: error.code || 'TL_REBUILD_FAILED', reason: error.message,
      ...(error.code === 'TL_STATE_LOCKED' ? { lock_path: error.lock_path, lock_owner: error.lock_owner } : {})
    }) + '\n');
    process.exitCode = 1;
  }
}

module.exports = { preflight, commit, main };
