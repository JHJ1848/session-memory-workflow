#!/usr/bin/env node
/**
 * One-shot Antigravity IDE Sidebar Standardization & Session Sync for SMW (task-loop)
 *
 * Must be executed inside an Antigravity IDE terminal opened at the project root so
 * ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN are injected for ConversationService RPC.
 *
 * Usage:
 *   node scripts/sync_smw_project_sessions.js [--dry-run] [--delete-duplicate] [--skip-create]
 */

'use strict';

const fs = require('fs');
const path = require('path');

const agyService = require('./providers/agy_conversation_service');
const agyMgr = require('./manage_agy_conversation');
const stateStore = require('./task_loop_state');

const TARGET_SESSIONS = [
  { moduleKey: 'main', title: 'Main-SMW (task-loop)', memoryDoc: 'docs/MEMORY.md', isMain: true },
  { moduleKey: 'session_control', title: '[01]-[会话控制] SDK & 跨厂商内省', memoryDoc: 'docs/memory/session_control.md', isMain: false },
  { moduleKey: 'subagent', title: '[02]-[子代理] Subagent机制 & 动态模板', memoryDoc: 'docs/memory/subagent.md', isMain: false },
  { moduleKey: 'hook', title: '[03]-[钩子机制] 生命周期 & 安全门禁', memoryDoc: 'docs/memory/hook.md', isMain: false },
  { moduleKey: 'plugin_spec', title: '[04]-[插件规范] 多厂商导出与安装', memoryDoc: 'docs/memory/plugin_spec.md', isMain: false },
  { moduleKey: 'dashboard', title: '[05]-[控制面板] 状态监控 & 拖拽交互', memoryDoc: 'docs/memory/dashboard.md', isMain: false },
  { moduleKey: 'eval_benchmark', title: '[06]-[评测基准] 插件多维性能与编排评测', memoryDoc: 'docs/memory/eval_benchmark.md', isMain: false }
];

const LEGACY_DUPLICATE_DASHBOARD_TITLES = new Set(['[dashboard专题]', '[控制面板专题]']);

function normalizePath(p) {
  return p ? String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() : '';
}

function belongsToWorkspace(conv, wsRoot, projectId) {
  if (!conv || typeof conv !== 'object') return false;
  if (projectId && conv.project_id && conv.project_id === projectId) return true;
  const meta = conv.metadata || {};
  const target = normalizePath(wsRoot);
  for (const key of ['workspace', 'workspacePath', 'workspace_path', 'projectRoot', 'project_root', 'cwd']) {
    if (meta[key] && normalizePath(meta[key]) === target) return true;
  }
  return false;
}

function finalizeEvalModuleBinding(wsRoot, conversationId, targetSpec) {
  const taskLoopDir = path.join(wsRoot, '.agents', 'task-loop');
  const sessionsPath = path.join(taskLoopDir, 'sessions.json');
  const sessionsMirrorPath = path.join(taskLoopDir, 'sessions.antigravity.json');
  const topicsPath = path.join(taskLoopDir, 'topics.json');
  const topicsMirrorPath = path.join(taskLoopDir, 'topics.antigravity.json');
  const part = stateStore.getPartition(sessionsPath, 'antigravity') || stateStore.emptyPartition('antigravity');

  const modules = { ...(part.modules || {}) };
  const existing = modules[targetSpec.moduleKey] || {};
  modules[targetSpec.moduleKey] = {
    ...existing,
    session_id: conversationId,
    title: targetSpec.title,
    tags: ['eval_benchmark', 'topic', 'benchmark'],
    memory_doc: targetSpec.memoryDoc,
    vendor: 'antigravity',
    id_kind: 'conversationId',
    resumable: true,
    physical_session: true,
    lifecycle_status: stateStore.SESSION_STATUS.BOUND,
    dispatch_hint: '可续接: 经当前宿主会话 SDK send/resume 原语定向派单 (各厂商映射见 references/sdk/README.md)',
    summary: `专题模块: ${targetSpec.title}`,
    is_main: false
  };

  const sessions = Array.isArray(part.sessions) ? part.sessions.map(s => ({ ...s })) : [];
  const idx = sessions.findIndex(s => s && s.module_key === targetSpec.moduleKey);
  const sessEntry = {
    session_id: conversationId,
    vendor: 'antigravity',
    id_kind: 'conversationId',
    resumable: true,
    physical_session: true,
    lifecycle_status: stateStore.SESSION_STATUS.BOUND,
    title: targetSpec.title,
    is_main: false,
    module_key: targetSpec.moduleKey,
    summary: `专题模块: ${targetSpec.title}`,
    memory_docs: [targetSpec.memoryDoc]
  };
  if (idx !== -1) sessions[idx] = sessEntry;
  else sessions.push(sessEntry);

  const partitionData = {
    main_thread_id: part.main_thread_id || null,
    modules,
    sessions
  };
  stateStore.writePartition(sessionsPath, 'antigravity', partitionData, { kind: 'sessions' });
  stateStore.atomicWriteJson(sessionsMirrorPath, {
    schema_version: 3,
    vendor: 'antigravity',
    updated_at: new Date().toISOString(),
    ...partitionData
  });

  const topicsPart = stateStore.getPartition(topicsPath, 'antigravity') || stateStore.emptyTopicsPartition('antigravity');
  const topics = Array.isArray(topicsPart.topics) ? topicsPart.topics.map(t => ({ ...t })) : [];
  const tIdx = topics.findIndex(t => t && t.topic_key === targetSpec.moduleKey);
  const topicEntry = {
    topic_key: targetSpec.moduleKey,
    name: targetSpec.title,
    session_id: conversationId,
    vendor: 'antigravity',
    resumable: true,
    lifecycle_status: stateStore.SESSION_STATUS.BOUND,
    is_main: false,
    id_kind: 'conversationId',
    tags: ['eval_benchmark', 'topic', 'benchmark'],
    memory_doc: targetSpec.memoryDoc
  };
  if (tIdx !== -1) topics[tIdx] = topicEntry;
  else topics.push(topicEntry);
  stateStore.writePartition(topicsPath, 'antigravity', { topics }, { kind: 'topics' });
  stateStore.atomicWriteJson(topicsMirrorPath, {
    schema_version: 3,
    vendor: 'antigravity',
    updated_at: new Date().toISOString(),
    topics
  });
}

async function syncProjectSessions(opts = {}, deps = {}) {
  const service = deps.service || agyService;
  const mgr = deps.mgr || agyMgr;
  const env = opts.env || process.env;
  const wsRoot = path.resolve(opts.workspace || path.resolve(__dirname, '..'));
  const sessionsPath = path.join(wsRoot, '.agents', 'task-loop', 'sessions.json');
  const part = stateStore.getPartition(sessionsPath, 'antigravity');

  if (!part) {
    return { ok: false, code: 'MISSING_REGISTRY', reason: `No antigravity partition at ${sessionsPath}` };
  }

  const config = service.getServiceConfig({ env });
  const dryRun = Boolean(opts.dryRun);

  const plan = {
    rename: [],
    archive_duplicates: [],
    create_eval_benchmark: null
  };

  for (const spec of TARGET_SESSIONS) {
    const mod = part.modules && part.modules[spec.moduleKey];
    if (mod && mod.session_id) {
      plan.rename.push({ module_key: spec.moduleKey, session_id: mod.session_id, target_title: spec.title });
    }
  }
  const evalMod = part.modules && part.modules.eval_benchmark;
  const needsEvalCreate = !opts.skipCreate && (!evalMod || !evalMod.session_id || evalMod.lifecycle_status === 'PENDING_CREATION');
  if (needsEvalCreate) {
    plan.create_eval_benchmark = {
      module_key: 'eval_benchmark',
      title: '[06]-[评测基准] 插件多维性能与编排评测',
      memory_doc: 'docs/memory/eval_benchmark.md'
    };
  }

  if (dryRun) {
    return {
      ok: true,
      dry_run: true,
      service_available: config.available,
      missing_env: config.missing,
      workspace: wsRoot.replace(/\\/g, '/'),
      plan
    };
  }

  if (!config.available) {
    return {
      ok: false,
      code: 'CONVERSATION_SERVICE_UNAVAILABLE',
      missing: config.missing,
      reason: '需要在项目根目录的 Antigravity IDE 终端中运行（缺少 ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN）。',
      plan
    };
  }

  const report = {
    ok: true,
    workspace: wsRoot.replace(/\\/g, '/'),
    renamed: [],
    duplicates_handled: [],
    eval_benchmark: null,
    errors: []
  };

  // 1. Live rename bound sessions
  for (const entry of plan.rename) {
    const res = await mgr.updateAction({
      id: entry.session_id,
      title: entry.target_title,
      workspace: wsRoot,
      module: entry.module_key,
      env
    }, true, { service });
    if (res && res.ok) {
      report.renamed.push({ module_key: entry.module_key, session_id: entry.session_id, title: entry.target_title });
    } else {
      report.errors.push({ step: 'rename', module_key: entry.module_key, session_id: entry.session_id, error: (res && res.reason) || 'unknown error' });
    }
  }

  // 2. Discover duplicate unpinned dashboard threads & reuse any existing [06]-[评测基准]
  const boundDashId = part.modules && part.modules.dashboard && part.modules.dashboard.session_id;
  const listRes = await mgr.listAction({ all: true, includeArchived: false, env }, { service });
  let existingEvalConv = null;

  if (listRes && listRes.ok && Array.isArray(listRes.conversations)) {
    for (const conv of listRes.conversations) {
      if (!belongsToWorkspace(conv, wsRoot, config.projectId)) continue;
      const curTitle = String(conv.sidebar_title || conv.title || '').trim();

      if (curTitle.startsWith('[06]-[评测基准]')) {
        existingEvalConv = conv;
      }

      if (
        conv.id &&
        conv.id !== boundDashId &&
        !conv.pinned &&
        !conv.archived &&
        LEGACY_DUPLICATE_DASHBOARD_TITLES.has(curTitle)
      ) {
        if (opts.deleteDuplicate) {
          const delRes = await mgr.deleteAction({ id: conv.id, env }, { service });
          if (delRes && delRes.ok) {
            report.duplicates_handled.push({ action: 'deleted', session_id: conv.id, old_title: curTitle });
          } else {
            report.errors.push({ step: 'delete_duplicate', session_id: conv.id, error: (delRes && delRes.reason) || 'unknown error' });
          }
        } else {
          const archRes = await mgr.updateAction({ id: conv.id, archived: true, env }, false, { service });
          if (archRes && archRes.ok) {
            report.duplicates_handled.push({ action: 'archived', session_id: conv.id, old_title: curTitle });
          } else {
            report.errors.push({ step: 'archive_duplicate', session_id: conv.id, error: (archRes && archRes.reason) || 'unknown error' });
          }
        }
      }
    }
  }

  // 3. Create or rebind [06]-[评测基准]
  if (needsEvalCreate) {
    const evalSpec = TARGET_SESSIONS.find(s => s.moduleKey === 'eval_benchmark');
    if (existingEvalConv && existingEvalConv.id) {
      finalizeEvalModuleBinding(wsRoot, existingEvalConv.id, evalSpec);
      report.eval_benchmark = { action: 'bound_existing', session_id: existingEvalConv.id, title: evalSpec.title };
    } else {
      const createRes = await mgr.createAction({
        title: evalSpec.title,
        projectId: config.projectId || undefined,
        tags: 'eval_benchmark,topic,benchmark',
        prompt: '',
        env
      }, { service });
      if (createRes && createRes.ok && createRes.conversation_id) {
        finalizeEvalModuleBinding(wsRoot, createRes.conversation_id, evalSpec);
        report.eval_benchmark = { action: 'created_and_bound', session_id: createRes.conversation_id, title: evalSpec.title };
      } else {
        report.errors.push({ step: 'create_eval_benchmark', error: (createRes && createRes.reason) || 'CreateConversation failed' });
      }
    }
  } else {
    report.eval_benchmark = { action: 'already_bound', session_id: evalMod.session_id, title: evalMod.title };
  }

  report.ok = report.errors.length === 0;
  return report;
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === '-h' || tok === '--help') opts.help = true;
    else if (tok === '--dry-run') opts.dryRun = true;
    else if (tok === '--delete-duplicate') opts.deleteDuplicate = true;
    else if (tok === '--skip-create') opts.skipCreate = true;
    else if ((tok === '--workspace' || tok === '--root') && i + 1 < argv.length) opts.workspace = argv[++i];
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node scripts/sync_smw_project_sessions.js [--workspace <dir>] [--dry-run] [--delete-duplicate] [--skip-create]');
    process.exit(0);
  }
  const result = await syncProjectSessions(opts);
  console.log(JSON.stringify(result, null, 2));
  process.exit(result && result.ok ? 0 : 1);
}

if (require.main === module) {
  main();
}

module.exports = {
  TARGET_SESSIONS,
  syncProjectSessions
};
