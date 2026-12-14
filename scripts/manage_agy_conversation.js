#!/usr/bin/env node
/**
 * Antigravity (AGY) Conversation Manager CLI (Node.js)
 *
 * Subcommands:
 *   list       [--project-id <id> | --workspace <dir> | --all] [--tags a,b] [--include-archived] [--offline]
 *   get        --id <uuid> [--workspace <dir>] [--offline]
 *   create     [--title "<title>"] [--prompt "<prompt>"] [--project-id <id>] [--tags a,b] [--model <m>]
 *   rename     --id <uuid> --title "<title>" [--workspace <dir> --module <key>]
 *   update     --id <uuid> [--title "..."] [--pinned <bool>] [--starred <bool>] [--archived <bool>] [--tags a,b] [--group-id <id>] [--workspace <dir> --module <key>]
 *   delete     --id <uuid>
 *   cross-send (--target-id <uuid> | --target-workspace <dir> --module <key>) --message "<msg>" [--title "<title>"] [--create-if-missing --target-project-id <id>]
 */

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const stateStore = require('./task_loop_state');
const agyService = require('./providers/agy_conversation_service');
const { scanAgySessions, normalizePath } = require('./providers/get_agy_project_sessions');

const GOTCHA_002_SANITIZED_KEYS = [
  'ANTIGRAVITY_CONVERSATION_ID',
  'ANTIGRAVITY_TRAJECTORY_ID',
  'ANTIGRAVITY_SOURCE_METADATA',
  'ANTIGRAVITY_PROJECT_ID'
];

function sanitizeCrossProjectEnv(env = process.env) {
  const cleanEnv = { ...env };
  for (const key of GOTCHA_002_SANITIZED_KEYS) {
    delete cleanEnv[key];
  }
  return cleanEnv;
}

function findAgentApiBinary(env = process.env) {
  const override = env.AGENTAPI_PATH;
  if (override !== undefined) {
    return override && fs.existsSync(override) ? override : null;
  }
  const home = os.homedir();
  const candidates = [
    path.join(home, '.gemini', 'antigravity', 'bin', 'agentapi.bat'),
    path.join(home, '.gemini', 'antigravity', 'bin', 'agentapi.cmd'),
    path.join(home, '.gemini', 'antigravity', 'bin', 'agentapi.exe'),
    path.join(home, '.gemini', 'antigravity', 'bin', 'agentapi'),
    path.join(home, '.antigravity', 'bin', 'agentapi.bat'),
    path.join(home, '.antigravity', 'bin', 'agentapi.cmd'),
    path.join(home, '.antigravity', 'bin', 'agentapi.exe'),
    path.join(home, '.antigravity', 'bin', 'agentapi')
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }

  try {
    const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
    const res = spawnSync(cmd, ['agentapi'], { encoding: 'utf8', timeout: 1000 });
    if (res.status === 0 && res.stdout) {
      const first = res.stdout.split(/\r?\n/).map(s => s.trim()).find(Boolean);
      if (first && fs.existsSync(first)) return first;
    }
  } catch (_) {}
  return null;
}

function quoteWinCmdArg(arg) {
  const s = String(arg);
  return '"' + s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
}

function invokeAgentApiSendMessage(bin, args, cleanEnv, cwd) {
  const ext = path.extname(bin).toLowerCase();
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    return spawnSync(process.execPath, [bin, ...args], {
      env: cleanEnv,
      cwd,
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true
    });
  }
  if (ext === '.py') {
    const pyBin = process.env.PYTHON || 'python';
    return spawnSync(pyBin, [bin, ...args], {
      env: cleanEnv,
      cwd,
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true
    });
  }
  if (process.platform === 'win32' && (ext === '.bat' || ext === '.cmd')) {
    const comspec = process.env.ComSpec || 'cmd.exe';
    const safeArgs = args.map(a => String(a).replace(/\r?\n/g, ' '));
    const inner = [quoteWinCmdArg(bin), ...safeArgs.map(quoteWinCmdArg)].join(' ');
    return spawnSync(comspec, ['/d', '/s', '/c', `"${inner}"`], {
      env: cleanEnv,
      cwd,
      encoding: 'utf8',
      timeout: 15000,
      windowsVerbatimArguments: true,
      windowsHide: true
    });
  }
  return spawnSync(bin, args, {
    env: cleanEnv,
    cwd,
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true
  });
}

function loadAntigravityPartition(wsRoot) {
  if (!wsRoot) return null;
  const resolved = path.resolve(wsRoot);
  const stateDir = stateStore.resolveStateDir(resolved);
  const sessionsPath = path.join(stateDir, 'sessions.json');
  const part = stateStore.getPartition(sessionsPath, 'antigravity');
  if (part) return part;

  const mirrorPath = path.join(stateDir, 'sessions.antigravity.json');
  const mirror = stateStore.readJson(mirrorPath);
  if (mirror && typeof mirror === 'object') {
    if (mirror.vendors && mirror.vendors.antigravity) return mirror.vendors.antigravity;
    return mirror;
  }
  return null;
}

function buildRegistryIndex(wsRoot) {
  const byId = new Map();
  const part = loadAntigravityPartition(wsRoot);
  if (!part) return { partition: null, byId };

  const mainId = part.main_thread_id || null;
  if (part.modules && typeof part.modules === 'object') {
    for (const [modKey, mod] of Object.entries(part.modules)) {
      if (mod && mod.session_id) {
        byId.set(mod.session_id, {
          module_key: modKey,
          title: mod.title || `[${modKey}]`,
          is_main: Boolean(mod.is_main || mod.session_id === mainId || modKey === 'main'),
          memory_doc: mod.memory_doc || null,
          tags: Array.isArray(mod.tags) ? mod.tags : null
        });
      }
    }
  }
  if (Array.isArray(part.sessions)) {
    for (const s of part.sessions) {
      if (s && s.session_id && !byId.has(s.session_id)) {
        byId.set(s.session_id, {
          module_key: s.module_key || 'unassigned',
          title: s.title || `Session ${s.session_id.slice(0, 8)}`,
          is_main: Boolean(s.is_main || s.session_id === mainId),
          memory_doc: Array.isArray(s.memory_docs) ? s.memory_docs[0] || null : null,
          tags: Array.isArray(s.tags) ? s.tags : null
        });
      }
    }
  }
  return { partition: part, byId };
}

function mergeTags(annotationsTags, metadataTags) {
  const combined = [];
  for (const list of [annotationsTags, metadataTags]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const s = String(item).trim();
      if (s && !combined.includes(s)) combined.push(s);
    }
  }
  return combined;
}

function normalizeConversationRecord(conv, registryInfo = null) {
  if (!conv || typeof conv !== 'object') return null;
  const metadata = conv.metadata && typeof conv.metadata === 'object' ? conv.metadata : {};
  const annotations = conv.annotations && typeof conv.annotations === 'object' ? conv.annotations : {};
  const state = conv.state && typeof conv.state === 'object' ? conv.state : {};

  const sidebarTitle = (annotations.title && String(annotations.title).trim()) ||
    (state.summary && String(state.summary).trim()) ||
    (registryInfo && registryInfo.title) ||
    `Session ${conv.id || ''}`;

  return {
    id: conv.id || null,
    session_id: conv.id || null,
    title: (annotations.title && String(annotations.title).trim()) || sidebarTitle,
    sidebar_title: sidebarTitle,
    summary: state.summary || '',
    run_state: state.runState || null,
    runState: state.runState || null,
    project_id: metadata.projectId || null,
    projectId: metadata.projectId || null,
    environment_id: metadata.environmentId || null,
    parent_conversation_id: metadata.parentConversationId || null,
    root_conversation_id: metadata.rootConversationId || null,
    tags: mergeTags(annotations.tags, metadata.tags),
    archived: Boolean(annotations.archived),
    pinned: Boolean(annotations.pinned),
    starred: Boolean(annotations.starred),
    conversation_group_id: annotations.conversationGroupId || '',
    create_time: metadata.createTime || null,
    update_time: state.updateTime || null,
    annotations,
    metadata,
    state,
    ...(registryInfo ? {
      module_key: registryInfo.module_key,
      is_main: registryInfo.is_main,
      memory_doc: registryInfo.memory_doc,
      registry_title: registryInfo.title
    } : {})
  };
}

function conversationMatchesWorkspace(conv, wsRoot, knownIds, envProjectId) {
  if (knownIds.has(conv.id)) return true;
  const meta = (conv && conv.metadata) || {};
  const normWs = normalizePath(wsRoot);
  for (const key of ['workspace', 'workspacePath', 'workspace_path', 'projectRoot', 'project_root', 'cwd']) {
    if (meta[key] && normalizePath(meta[key]) === normWs) return true;
  }
  if (envProjectId && meta.projectId === envProjectId && normWs === normalizePath(process.cwd())) {
    return true;
  }
  return false;
}

async function listAction(opts = {}, deps = {}) {
  const service = deps.service || agyService;
  const env = opts.env || process.env;
  const config = service.getServiceConfig({ env });
  const wsRoot = opts.workspace ? path.resolve(opts.workspace) : null;
  const regIndex = wsRoot ? buildRegistryIndex(wsRoot) : { partition: null, byId: new Map() };

  const shouldUseService = !opts.offline && config.available;
  let serviceFailureReason = config.reason || null;

  if (shouldUseService) {
    const reqParams = {};
    if (opts.projectId) {
      reqParams.projectId = opts.projectId;
    } else if (!opts.all && !wsRoot && config.projectId) {
      reqParams.projectId = config.projectId;
    }
    if (opts.tags) reqParams.tags = opts.tags;
    if (typeof opts.includeArchived === 'boolean') reqParams.includeArchived = opts.includeArchived;
    if (opts.parentId !== undefined) reqParams.parentConversationId = opts.parentId;
    if (opts.pageSize) reqParams.pageSize = opts.pageSize;
    if (opts.pageToken) reqParams.pageToken = opts.pageToken;

    const res = await service.listConversations(reqParams, { env, timeoutMs: opts.timeoutMs });
    if (res.ok) {
      let conversations = res.conversations || [];
      if (wsRoot && !opts.all && !opts.projectId) {
        const diskSessions = scanAgySessions(wsRoot, opts.brainPath || null, false, { offline: true });
        const knownIds = new Set(regIndex.byId.keys());
        for (const ds of diskSessions) {
          if (ds.session_id) knownIds.add(ds.session_id);
        }
        conversations = conversations.filter(c => conversationMatchesWorkspace(c, wsRoot, knownIds, config.projectId));
      }
      const normalized = conversations.map(c => normalizeConversationRecord(c, regIndex.byId.get(c.id) || null));
      return {
        ok: true,
        source: 'conversation_service',
        available: true,
        total: normalized.length,
        conversations: normalized,
        next_page_token: res.nextPageToken || ''
      };
    }
    serviceFailureReason = res.reason || 'ListConversations failed';
  }

  // Fallback to disk scan via get_agy_project_sessions
  const targetRoot = wsRoot || path.resolve('.');
  const diskList = scanAgySessions(targetRoot, opts.brainPath || null, true, { offline: true, env });
  const reqTags = Array.isArray(opts.tags)
    ? opts.tags
    : (typeof opts.tags === 'string' ? opts.tags.split(',').map(s => s.trim()).filter(Boolean) : []);

  let mapped = diskList.map(item => {
    const regInfo = regIndex.byId.get(item.session_id) || null;
    const itemTags = Array.isArray(item.tags) ? item.tags : (regInfo && regInfo.tags) || [];
    return {
      id: item.session_id,
      session_id: item.session_id,
      title: (regInfo && regInfo.title) || item.title,
      sidebar_title: item.sidebar_title || (regInfo && regInfo.title) || item.title,
      summary: item.title,
      run_state: item.runState || null,
      runState: item.runState || null,
      project_id: item.project_id || null,
      projectId: item.project_id || null,
      tags: itemTags,
      archived: false,
      pinned: false,
      starred: false,
      create_time: item.created_at || null,
      update_time: item.last_active_at || null,
      log_path: item.log_path,
      ...(regInfo ? {
        module_key: regInfo.module_key,
        is_main: regInfo.is_main,
        memory_doc: regInfo.memory_doc
      } : {})
    };
  });

  if (reqTags.length > 0) {
    mapped = mapped.filter(c => reqTags.every(t => (c.tags || []).includes(t)));
  }

  return {
    ok: true,
    source: 'disk_fallback',
    available: false,
    reason: serviceFailureReason || (opts.offline ? 'Offline mode requested' : 'ConversationService unavailable'),
    total: mapped.length,
    conversations: mapped,
    next_page_token: ''
  };
}

async function getAction(opts = {}, deps = {}) {
  const service = deps.service || agyService;
  const env = opts.env || process.env;
  const config = service.getServiceConfig({ env });
  const targetId = (opts.id || config.conversationId || '').trim();
  if (!targetId) {
    return {
      ok: false,
      code: 'INVALID_ARGUMENT',
      reason: 'conversationId is required (--id <uuid>)'
    };
  }

  const wsRoot = opts.workspace ? path.resolve(opts.workspace) : null;
  const regIndex = wsRoot ? buildRegistryIndex(wsRoot) : { partition: null, byId: new Map() };
  const regInfo = regIndex.byId.get(targetId) || null;

  if (!opts.offline && config.available) {
    const res = await service.getConversation(targetId, { env, timeoutMs: opts.timeoutMs });
    if (res.ok && res.conversation) {
      return {
        ok: true,
        source: 'conversation_service',
        available: true,
        conversation: normalizeConversationRecord(res.conversation, regInfo)
      };
    }
    if (res.available) {
      return {
        ok: false,
        source: 'conversation_service',
        available: true,
        status: res.status,
        code: res.code,
        reason: res.reason
      };
    }
  }

  // Fallback to disk/registry lookup
  const brainDir = opts.brainPath
    ? path.resolve(opts.brainPath)
    : path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
  let logFile = path.join(brainDir, targetId, '.system_generated', 'logs', 'transcript.jsonl');
  if (!fs.existsSync(logFile)) {
    logFile = path.join(brainDir, targetId, '.system_generated', 'logs', 'transcript_full.jsonl');
  }
  const hasDisk = fs.existsSync(logFile);
  if (!hasDisk && !regInfo) {
    return {
      ok: false,
      source: 'disk_fallback',
      available: false,
      code: 'NOT_FOUND',
      reason: config.reason || `Conversation ${targetId} not found locally and ConversationService is unavailable`
    };
  }

  let firstPrompt = null;
  let lastActiveAt = null;
  if (hasDisk) {
    try {
      const stat = fs.statSync(logFile);
      lastActiveAt = stat.mtime.toISOString();
      const lines = fs.readFileSync(logFile, 'utf8').split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line);
          if (parsed.type === 'USER_INPUT' && parsed.content) {
            firstPrompt = String(parsed.content).replace(/<[^>]+>/g, '').trim().slice(0, 120);
            break;
          }
        } catch (_) {}
      }
    } catch (_) {}
  }

  const title = (regInfo && regInfo.title) || firstPrompt || `Session ${targetId}`;
  return {
    ok: true,
    source: 'disk_fallback',
    available: false,
    reason: config.reason || (opts.offline ? 'Offline mode requested' : 'ConversationService unavailable'),
    conversation: {
      id: targetId,
      session_id: targetId,
      title,
      sidebar_title: title,
      summary: firstPrompt || '',
      run_state: null,
      runState: null,
      project_id: null,
      tags: (regInfo && regInfo.tags) || [],
      update_time: lastActiveAt,
      ...(regInfo ? {
        module_key: regInfo.module_key,
        is_main: regInfo.is_main,
        memory_doc: regInfo.memory_doc
      } : {})
    }
  };
}

function syncWorkspaceStateAnnotations({ workspace, conversationId, moduleKey, annotations, conversation }) {
  const wsRoot = path.resolve(workspace);
  const taskLoopDir = stateStore.resolveStateDir(wsRoot);
  fs.mkdirSync(taskLoopDir, { recursive: true });

  const sessionsPath = path.join(taskLoopDir, 'sessions.json');
  const sessionsMirrorPath = path.join(taskLoopDir, 'sessions.antigravity.json');
  const topicsPath = path.join(taskLoopDir, 'topics.json');
  const topicsMirrorPath = path.join(taskLoopDir, 'topics.antigravity.json');

  let part = stateStore.getPartition(sessionsPath, 'antigravity');
  if (!part) {
    const mirror = stateStore.readJson(sessionsMirrorPath);
    if (mirror && typeof mirror === 'object') {
      part = mirror.vendors && mirror.vendors.antigravity ? mirror.vendors.antigravity : mirror;
    }
  }
  if (!part || typeof part !== 'object') {
    part = stateStore.emptyPartition('antigravity');
  }

  const modules = part.modules && typeof part.modules === 'object' ? { ...part.modules } : {};
  const sessions = Array.isArray(part.sessions) ? part.sessions.map(s => ({ ...s })) : [];

  let resolvedModuleKey = moduleKey || null;
  if (!resolvedModuleKey) {
    for (const [k, mod] of Object.entries(modules)) {
      if (mod && mod.session_id === conversationId) {
        resolvedModuleKey = k;
        break;
      }
    }
  }

  const effectiveTitle = annotations.title !== undefined
    ? annotations.title
    : (conversation && conversation.annotations && conversation.annotations.title) || undefined;
  const effectiveTags = annotations.tags !== undefined
    ? annotations.tags
    : (conversation && conversation.annotations && conversation.annotations.tags) || undefined;

  const annotationPatch = {};
  if (effectiveTitle !== undefined) annotationPatch.title = effectiveTitle;
  if (effectiveTags !== undefined) annotationPatch.tags = effectiveTags;
  if (annotations.archived !== undefined) annotationPatch.archived = annotations.archived;
  if (annotations.pinned !== undefined) annotationPatch.pinned = annotations.pinned;
  if (annotations.starred !== undefined) annotationPatch.starred = annotations.starred;
  if (annotations.conversationGroupId !== undefined) {
    annotationPatch.conversation_group_id = annotations.conversationGroupId;
  }

  if (resolvedModuleKey) {
    const existingMod = modules[resolvedModuleKey] && typeof modules[resolvedModuleKey] === 'object'
      ? { ...modules[resolvedModuleKey] }
      : {
          session_id: conversationId,
          vendor: 'antigravity',
          id_kind: 'conversationId',
          resumable: true,
          physical_session: true,
          lifecycle_status: stateStore.SESSION_STATUS.BOUND,
          is_main: resolvedModuleKey === 'main' || part.main_thread_id === conversationId,
          title: effectiveTitle || `[${resolvedModuleKey}]`,
          tags: effectiveTags || [resolvedModuleKey, 'topic']
        };
    if (!existingMod.session_id) existingMod.session_id = conversationId;
    Object.assign(existingMod, annotationPatch);
    if (effectiveTitle !== undefined) {
      existingMod.summary = `专题模块: ${effectiveTitle}`;
    }
    modules[resolvedModuleKey] = existingMod;
  }

  let matchedSessIdx = sessions.findIndex(s => s && s.session_id === conversationId);
  if (matchedSessIdx === -1 && resolvedModuleKey) {
    matchedSessIdx = sessions.findIndex(s => s && s.module_key === resolvedModuleKey);
  }
  if (matchedSessIdx !== -1) {
    Object.assign(sessions[matchedSessIdx], annotationPatch);
    if (effectiveTitle !== undefined) {
      sessions[matchedSessIdx].summary = `专题模块: ${effectiveTitle}`;
    }
  } else if (resolvedModuleKey) {
    const modEntry = modules[resolvedModuleKey];
    sessions.push({
      session_id: conversationId,
      vendor: 'antigravity',
      id_kind: 'conversationId',
      resumable: true,
      physical_session: true,
      lifecycle_status: modEntry.lifecycle_status || stateStore.SESSION_STATUS.BOUND,
      title: modEntry.title,
      is_main: Boolean(modEntry.is_main),
      module_key: resolvedModuleKey,
      summary: modEntry.summary || `专题模块: ${modEntry.title}`,
      memory_docs: modEntry.memory_doc ? [modEntry.memory_doc] : [],
      ...annotationPatch
    });
  }

  const mainThreadId = part.main_thread_id || (resolvedModuleKey === 'main' ? conversationId : null);
  const partitionData = {
    main_thread_id: mainThreadId,
    modules,
    sessions
  };

  const writtenSessionsDoc = stateStore.writePartition(sessionsPath, 'antigravity', partitionData, { kind: 'sessions' });
  const mirrorDoc = {
    schema_version: 3,
    vendor: 'antigravity',
    updated_at: new Date().toISOString(),
    main_thread_id: mainThreadId,
    modules,
    sessions
  };
  stateStore.atomicWriteJson(sessionsMirrorPath, mirrorDoc);

  // Sync topics.json
  const existingTopicsPart = stateStore.getPartition(topicsPath, 'antigravity') || stateStore.emptyTopicsPartition('antigravity');
  const topics = Array.isArray(existingTopicsPart.topics)
    ? existingTopicsPart.topics.map(t => ({ ...t }))
    : [];

  let topicIdx = topics.findIndex(t => t && ((resolvedModuleKey && t.topic_key === resolvedModuleKey) || t.session_id === conversationId));
  const topicPatch = {};
  if (effectiveTitle !== undefined) topicPatch.name = effectiveTitle;
  if (effectiveTags !== undefined) topicPatch.tags = effectiveTags;
  if (annotations.archived !== undefined) topicPatch.archived = annotations.archived;
  if (annotations.pinned !== undefined) topicPatch.pinned = annotations.pinned;
  if (annotations.starred !== undefined) topicPatch.starred = annotations.starred;
  if (annotations.conversationGroupId !== undefined) topicPatch.conversation_group_id = annotations.conversationGroupId;

  if (topicIdx !== -1) {
    Object.assign(topics[topicIdx], topicPatch);
  } else if (resolvedModuleKey) {
    const modEntry = modules[resolvedModuleKey];
    topics.push({
      topic_key: resolvedModuleKey,
      name: modEntry.title,
      session_id: conversationId,
      vendor: 'antigravity',
      resumable: true,
      lifecycle_status: modEntry.lifecycle_status || stateStore.SESSION_STATUS.BOUND,
      is_main: Boolean(modEntry.is_main),
      id_kind: 'conversationId',
      tags: modEntry.tags || [resolvedModuleKey, 'topic'],
      memory_doc: modEntry.memory_doc || null,
      ...topicPatch
    });
  }

  stateStore.writePartition(topicsPath, 'antigravity', { topics }, { kind: 'topics' });
  const syncedFiles = [sessionsPath, sessionsMirrorPath, topicsPath];

  if (fs.existsSync(topicsMirrorPath)) {
    stateStore.atomicWriteJson(topicsMirrorPath, {
      schema_version: 3,
      vendor: 'antigravity',
      updated_at: new Date().toISOString(),
      topics
    });
    syncedFiles.push(topicsMirrorPath);
  }

  return {
    module_key: resolvedModuleKey,
    revision: writtenSessionsDoc.revision,
    synced_files: syncedFiles.map(f => f.replace(/\\/g, '/'))
  };
}

async function createAction(opts = {}, deps = {}) {
  const service = deps.service || agyService;
  const env = opts.env || process.env;
  const res = await service.createConversation({
    title: opts.title,
    prompt: opts.prompt,
    projectId: opts.projectId,
    environmentId: opts.environmentId,
    tags: opts.tags,
    model: opts.model
  }, { env, timeoutMs: opts.timeoutMs });

  if (!res.ok) return res;
  return {
    ok: true,
    source: 'conversation_service',
    available: true,
    conversation_id: res.conversation_id,
    conversation: normalizeConversationRecord(res.conversation)
  };
}

async function updateAction(opts = {}, requireTitle = false, deps = {}) {
  const service = deps.service || agyService;
  const env = opts.env || process.env;
  const config = service.getServiceConfig({ env });
  const targetId = (opts.id || config.conversationId || '').trim();

  if (!targetId) {
    return {
      ok: false,
      code: 'INVALID_ARGUMENT',
      reason: 'conversationId is required (--id <uuid>)'
    };
  }
  if (requireTitle && (!opts.title || !String(opts.title).trim())) {
    return {
      ok: false,
      code: 'INVALID_ARGUMENT',
      reason: '--title is required for rename'
    };
  }

  const annotations = {};
  if (opts.title !== undefined) annotations.title = String(opts.title);
  if (typeof opts.archived === 'boolean') annotations.archived = opts.archived;
  if (typeof opts.pinned === 'boolean') annotations.pinned = opts.pinned;
  if (typeof opts.starred === 'boolean') annotations.starred = opts.starred;
  if (opts.tags !== undefined) {
    annotations.tags = Array.isArray(opts.tags)
      ? opts.tags
      : String(opts.tags).split(',').map(s => s.trim()).filter(Boolean);
  }
  if (opts.groupId !== undefined) annotations.conversationGroupId = String(opts.groupId);

  if (Object.keys(annotations).length === 0) {
    return {
      ok: false,
      code: 'INVALID_ARGUMENT',
      reason: 'At least one annotation (--title, --pinned, --starred, --archived, --tags, --group-id) is required'
    };
  }

  const res = await service.updateConversation(targetId, annotations, { env, timeoutMs: opts.timeoutMs });
  if (!res.ok) {
    return res;
  }

  let syncResult = null;
  if (opts.workspace) {
    syncResult = syncWorkspaceStateAnnotations({
      workspace: opts.workspace,
      conversationId: targetId,
      moduleKey: opts.module || null,
      annotations,
      conversation: res.conversation
    });
  }

  return {
    ok: true,
    source: 'conversation_service',
    available: true,
    conversation_id: targetId,
    annotations,
    conversation: normalizeConversationRecord(res.conversation),
    ...(syncResult ? { workspace_sync: syncResult } : {})
  };
}

async function deleteAction(opts = {}, deps = {}) {
  const service = deps.service || agyService;
  const env = opts.env || process.env;
  const targetId = (opts.id || '').trim();
  if (!targetId) {
    return {
      ok: false,
      code: 'INVALID_ARGUMENT',
      reason: '--id <uuid> is required for delete'
    };
  }
  return await service.deleteConversation(targetId, { env, timeoutMs: opts.timeoutMs });
}

function extractReturnedConversationId(receipt) {
  if (!receipt || typeof receipt !== 'object') return null;
  return (
    receipt?.response?.sendMessage?.conversationId ||
    receipt?.response?.newConversation?.conversationId ||
    receipt?.sendMessage?.conversationId ||
    receipt?.conversationId ||
    receipt?.recipientId ||
    receipt?.id ||
    null
  );
}

async function crossSendAction(opts = {}, deps = {}) {
  const service = deps.service || agyService;
  const env = opts.env || process.env;
  const message = opts.message == null ? '' : String(opts.message);
  if (!message.trim()) {
    return {
      ok: false,
      code: 'INVALID_ARGUMENT',
      reason: '--message is required for cross-send'
    };
  }

  const targetWorkspace = opts.targetWorkspace ? path.resolve(opts.targetWorkspace) : null;
  const moduleKey = opts.module || null;
  let targetId = opts.targetId ? String(opts.targetId).trim() : '';

  if (!targetId && targetWorkspace) {
    if (!moduleKey) {
      return {
        ok: false,
        code: 'INVALID_ARGUMENT',
        reason: '--module <key> is required when using --target-workspace'
      };
    }
    const part = loadAntigravityPartition(targetWorkspace);
    if (part) {
      const mod = part.modules && part.modules[moduleKey];
      targetId = (mod && mod.session_id) || (moduleKey === 'main' ? part.main_thread_id : '') || '';
      targetId = targetId ? String(targetId).trim() : '';
    }
  } else if (!targetId && !targetWorkspace) {
    return {
      ok: false,
      code: 'INVALID_ARGUMENT',
      reason: 'Either --target-id or (--target-workspace + --module) is required'
    };
  }

  if (!targetId) {
    if (opts.createIfMissing) {
      if (!opts.targetProjectId) {
        return {
          ok: false,
          code: 'INVALID_ARGUMENT',
          reason: '--target-project-id is required when --create-if-missing is set'
        };
      }
      const createTitle = opts.title || (moduleKey ? `[${moduleKey}] Cross-project session` : 'Cross-project session');
      const createRes = await service.createConversation({
        projectId: opts.targetProjectId,
        environmentId: opts.environmentId,
        title: createTitle,
        prompt: message,
        model: opts.model,
        tags: opts.tags
      }, { env, timeoutMs: opts.timeoutMs });

      if (!createRes.ok) {
        return {
          ok: false,
          action: 'create_if_missing_failed',
          ...createRes
        };
      }

      return {
        ok: true,
        action: 'created',
        created: true,
        transport: 'conversation_service',
        target_id: createRes.conversation_id,
        target_project_id: opts.targetProjectId,
        target_workspace: targetWorkspace,
        module_key: moduleKey,
        title: createTitle,
        sanitized_env_keys: GOTCHA_002_SANITIZED_KEYS,
        conversation: normalizeConversationRecord(createRes.conversation),
        receipt: createRes.data
      };
    }

    return {
      ok: false,
      code: 'TARGET_NOT_FOUND',
      reason: targetWorkspace
        ? `Target session_id not found in ${targetWorkspace} for module "${moduleKey}"`
        : 'Target session_id is missing'
    };
  }

  const bin = opts.agentApiPath || findAgentApiBinary(env);
  if (!bin) {
    return {
      ok: false,
      code: 'TL_PROVIDER_CLI_MISSING',
      reason: 'agentapi binary not found'
    };
  }

  // GOTCHA-002 environment sanitization before spawning agentapi
  const cleanEnv = sanitizeCrossProjectEnv(env);
  const args = ['send-message'];
  if (opts.title) {
    args.push(`--title=${opts.title}`);
  }
  args.push(targetId, message);

  const cwd = targetWorkspace && fs.existsSync(targetWorkspace) ? targetWorkspace : process.cwd();
  const res = typeof deps.invokeAgentApi === 'function'
    ? deps.invokeAgentApi(bin, args, cleanEnv, cwd)
    : invokeAgentApiSendMessage(bin, args, cleanEnv, cwd);

  if (res.error) {
    return {
      ok: false,
      code: 'AGENTAPI_EXEC_ERROR',
      reason: res.error.message,
      target_id: targetId,
      sanitized_env_keys: GOTCHA_002_SANITIZED_KEYS
    };
  }

  if (res.status !== 0) {
    const errText = (res.stderr && res.stderr.trim()) || (res.stdout && res.stdout.trim()) || `exit code ${res.status}`;
    return {
      ok: false,
      code: 'AGENTAPI_FAILED',
      status: res.status,
      reason: errText,
      target_id: targetId,
      sanitized_env_keys: GOTCHA_002_SANITIZED_KEYS
    };
  }

  const rawOut = (res.stdout || '').trim();
  let parsedReceipt = null;
  if (rawOut) {
    try {
      parsedReceipt = JSON.parse(rawOut);
    } catch (_) {
      parsedReceipt = rawOut;
    }
  }

  const returnedId = extractReturnedConversationId(parsedReceipt);
  if (returnedId && returnedId !== targetId) {
    return {
      ok: false,
      code: 'CONVERSATION_ID_MISMATCH',
      reason: `GOTCHA-002 verification failed: returned conversationId (${returnedId}) !== target_id (${targetId})`,
      target_id: targetId,
      returned_conversation_id: returnedId,
      sanitized_env_keys: GOTCHA_002_SANITIZED_KEYS,
      receipt: parsedReceipt
    };
  }

  return {
    ok: true,
    action: 'sent',
    created: false,
    transport: 'agentapi',
    target_id: targetId,
    returned_conversation_id: returnedId || targetId,
    target_workspace: targetWorkspace,
    module_key: moduleKey,
    title: opts.title || null,
    sanitized_env_keys: GOTCHA_002_SANITIZED_KEYS,
    receipt: parsedReceipt
  };
}

function parseBooleanToken(val) {
  if (val === undefined) return true;
  const s = String(val).trim().toLowerCase();
  if (['true', '1', 'yes'].includes(s)) return true;
  if (['false', '0', 'no'].includes(s)) return false;
  return true;
}

function parseCliArgs(argv) {
  const args = Array.isArray(argv) ? argv.slice() : [];
  const opts = {};
  let command = null;

  for (let i = 0; i < args.length; i++) {
    const tok = args[i];
    if (!command && !tok.startsWith('-')) {
      command = tok;
      continue;
    }
    if (tok === '-h' || tok === '--help') {
      opts.help = true;
      continue;
    }

    const eqIdx = tok.indexOf('=');
    const flag = eqIdx !== -1 ? tok.slice(0, eqIdx) : tok;
    const inlineVal = eqIdx !== -1 ? tok.slice(eqIdx + 1) : undefined;
    const nextVal = () => (inlineVal !== undefined ? inlineVal : (i + 1 < args.length ? args[++i] : undefined));

    switch (flag) {
      case '--id': opts.id = nextVal(); break;
      case '--project-id': opts.projectId = nextVal(); break;
      case '--target-project-id': opts.targetProjectId = nextVal(); break;
      case '--environment-id': opts.environmentId = nextVal(); break;
      case '--workspace':
      case '--root': opts.workspace = nextVal(); break;
      case '--target-workspace': opts.targetWorkspace = nextVal(); break;
      case '--target-id': opts.targetId = nextVal(); break;
      case '--module': opts.module = nextVal(); break;
      case '--title': opts.title = nextVal(); break;
      case '--prompt': opts.prompt = nextVal(); break;
      case '--message': opts.message = nextVal(); break;
      case '--model': opts.model = nextVal(); break;
      case '--tags': opts.tags = nextVal(); break;
      case '--parent-id': opts.parentId = nextVal(); break;
      case '--page-size': opts.pageSize = Number(nextVal()); break;
      case '--page-token': opts.pageToken = nextVal(); break;
      case '--group-id':
      case '--conversation-group-id': opts.groupId = nextVal(); break;
      case '--brain-path': opts.brainPath = nextVal(); break;
      case '--all': opts.all = true; break;
      case '--include-archived': opts.includeArchived = true; break;
      case '--offline': opts.offline = true; break;
      case '--create-if-missing': opts.createIfMissing = true; break;
      case '--pin': opts.pinned = true; break;
      case '--unpin': opts.pinned = false; break;
      case '--pinned': opts.pinned = inlineVal !== undefined ? parseBooleanToken(inlineVal) : (i + 1 < args.length && !args[i + 1].startsWith('-') ? parseBooleanToken(args[++i]) : true); break;
      case '--star': opts.starred = true; break;
      case '--unstar': opts.starred = false; break;
      case '--starred': opts.starred = inlineVal !== undefined ? parseBooleanToken(inlineVal) : (i + 1 < args.length && !args[i + 1].startsWith('-') ? parseBooleanToken(args[++i]) : true); break;
      case '--archive': opts.archived = true; break;
      case '--unarchive': opts.archived = false; break;
      case '--archived': opts.archived = inlineVal !== undefined ? parseBooleanToken(inlineVal) : (i + 1 < args.length && !args[i + 1].startsWith('-') ? parseBooleanToken(args[++i]) : true); break;
      case '--json': opts.json = true; break;
      default:
        if (!tok.startsWith('-') && !opts.id && command === 'get') {
          opts.id = tok;
        }
        break;
    }
  }

  return { command, opts };
}

function printHelp() {
  console.log([
    'Usage: node scripts/manage_agy_conversation.js <command> [options]',
    '',
    'Commands:',
    '  list        List conversations via ConversationService (or fallback to disk scan)',
    '  get         Get conversation details, annotations, and state.runState',
    '  create      Create a new conversation via CreateConversation',
    '  rename      Rename sidebar title via UpdateConversation (and sync workspace state)',
    '  update      Update annotations (title/pinned/starred/archived/tags/group-id)',
    '  delete      Permanently delete a conversation via DeleteConversation',
    '  cross-send  Send cross-project message via sanitized agentapi (or create-if-missing)'
  ].join('\n'));
}

async function main() {
  const { command, opts } = parseCliArgs(process.argv.slice(2));
  if (opts.help || !command) {
    printHelp();
    process.exit(opts.help ? 0 : 1);
  }

  let result;
  if (command === 'list') {
    result = await listAction(opts);
  } else if (command === 'get') {
    result = await getAction(opts);
  } else if (command === 'create') {
    result = await createAction(opts);
  } else if (command === 'rename') {
    result = await updateAction(opts, true);
  } else if (command === 'update') {
    result = await updateAction(opts, false);
  } else if (command === 'delete') {
    result = await deleteAction(opts);
  } else if (command === 'cross-send') {
    result = await crossSendAction(opts);
  } else {
    result = { ok: false, code: 'UNKNOWN_COMMAND', reason: `Unknown command: ${command}` };
  }

  console.log(JSON.stringify(result, null, 2));
  process.exit(result && result.ok ? 0 : 1);
}

if (require.main === module) {
  main();
}

module.exports = {
  GOTCHA_002_SANITIZED_KEYS,
  sanitizeCrossProjectEnv,
  findAgentApiBinary,
  normalizeConversationRecord,
  syncWorkspaceStateAnnotations,
  parseCliArgs,
  listAction,
  getAction,
  createAction,
  updateAction,
  deleteAction,
  crossSendAction
};
