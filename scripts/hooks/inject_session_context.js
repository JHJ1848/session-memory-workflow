#!/usr/bin/env node
/**
 * [Hook Script] Inject Session Context (PreInvocation)
 *
 * Google Antigravity PreInvocation Hook (默认静默优化)
 * 1. 从 stdin (或环境变量) 获取当前会话 ID (conversationId) 并执行跨厂商身份隔离校验
 * 2. AGY 协议下普通主会话/空闲专题/未注册会话默认静默 ({ injectSteps: [] })，保护 KV Cache
 * 3. 仅在确有活动派单 (todo.json / dispatch/*.json / TASK_LOOP_ALLOWLIST) 时注入一次短差量，
 *    不含身份 ID 与通用教程，保留收尾脱敏差异与禁自动写记忆提示
 * 4. ZCode / Claude / Codex 宿主分支保持原有协议与行为不变
 *
 * Input: stdin JSON ({ conversationId, workspacePaths, modelName, invocationNum, ... })
 * Output: stdout JSON ({ injectSteps: [] | [{ ephemeralMessage: "..." }] })
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const hostVendor = require('./host_vendor.js');

const UUID_SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TERMINAL_TASK_STATUSES = new Set(['done', 'completed', 'cancelled', 'canceled', 'closed', 'archived']);
const ACTIVE_DISPATCH_STATUSES = new Set(['in_progress', 'dispatched', 'working', 'revising', 'rejected', 'awaiting_approval']);
const READ_ONLY_TASK_TYPES = new Set(['explore', 'read_only', 'readonly', 'read-only']);
const AGY_DISPATCH_ONCE_TTL_MS = 24 * 60 * 60 * 1000;

const VENDOR_ALIASES = {
  agy: 'antigravity',
  antigravity: 'antigravity',
  zcode: 'zcode',
  'z-code': 'zcode',
  codex: 'codex',
  claude: 'claude',
  'claude-code': 'claude',
  claudecode: 'claude'
};

function normalizeVendor(name) {
  if (!name) return null;
  const key = String(name).trim().toLowerCase();
  return VENDOR_ALIASES[key] || (/^[a-z][a-z0-9_-]{0,31}$/.test(key) ? key : null);
}

function normalizePath(p) {
  if (!p) return '';
  return p.replace(/\\/g, '/');
}

function resolveWorkspaceRoot(workspacePaths) {
  if (Array.isArray(workspacePaths) && workspacePaths.length > 0) {
    return workspacePaths[0];
  }
  return process.cwd();
}

function findSessionsRegistry(wsRoot, targetVendor) {
  const candidates = [];
  const vendor = normalizeVendor(targetVendor);
  if (wsRoot) {
    for (const dirName of ['session-memory-workflow', 'task-loop']) {
      if (vendor) {
        candidates.push(path.join(wsRoot, '.agents', dirName, `sessions.${vendor}.json`));
      }
      candidates.push(path.join(wsRoot, '.agents', dirName, 'sessions.json'));
    }
    candidates.push(path.join(wsRoot, '.agents', 'sessions.json'));
  } else if (process.cwd()) {
    for (const dirName of ['session-memory-workflow', 'task-loop']) {
      if (vendor) {
        candidates.push(path.join(process.cwd(), '.agents', dirName, `sessions.${vendor}.json`));
      }
      candidates.push(path.join(process.cwd(), '.agents', dirName, 'sessions.json'));
    }
    candidates.push(path.join(process.cwd(), '.agents', 'sessions.json'));
  }
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        const raw = fs.readFileSync(c, 'utf8');
        return JSON.parse(raw);
      } catch {
        // ignore parse error
      }
    }
  }
  return null;
}

function findPromptTemplates(wsRoot) {
  const roots = [wsRoot];
  if (process.cwd() && process.cwd() !== wsRoot) {
    roots.push(process.cwd());
  }
  for (const root of roots) {
    const tplPath = path.join(root, 'templates', 'prompt_templates.json');
    if (fs.existsSync(tplPath)) {
      try {
        return JSON.parse(fs.readFileSync(tplPath, 'utf8'));
      } catch {}
    }
  }
  return null;
}

function findActiveTodo(wsRoot, conversationId) {
  const todoCandidates = [
    path.join(wsRoot, '.agents', 'session-memory-workflow', 'todo.json'),
    path.join(wsRoot, '.agents', 'task-loop', 'todo.json')
  ];
  const todoPath = todoCandidates.find(p => fs.existsSync(p));
  if (todoPath) {
    try {
      const todoData = JSON.parse(fs.readFileSync(todoPath, 'utf8'));
      if (Array.isArray(todoData.items)) {
        return todoData.items.find(item => {
          if (!item || item.assignee_thread_id !== conversationId) return false;
          const st = item.status !== undefined ? item.status : item.state;
          return ['in_progress', 'dispatched'].includes(st);
        }) || null;
      }
    } catch {}
  }
  return null;
}

function parseEnvAllowlist(env) {
  const raw = env && Object.prototype.hasOwnProperty.call(env, 'TASK_LOOP_ALLOWLIST')
    ? env.TASK_LOOP_ALLOWLIST
    : null;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const cleaned = parsed
        .filter(item => typeof item === 'string' && item.trim())
        .map(item => item.trim());
      return cleaned.length > 0 ? cleaned : null;
    }
  } catch {}
  const parts = raw.split(',').map(s => s.trim()).filter(Boolean);
  return parts.length > 0 ? parts : null;
}

function sanitizeAllowlist(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/**
 * 只读检索当前会话的活动派单 (todo.json -> dispatch/*.json -> TASK_LOOP_ALLOWLIST)
 * 与 PreToolUse 白名单来源对齐，无活动派单时返回 null 以保持 AGY 默认静默。
 */
function findActiveDispatch(wsRoot, conversationId, env) {
  if (!conversationId) return null;

  const closedTaskIds = new Set();
  let matchedTodo = null;

  if (wsRoot) {
    const todoPath = [
      path.join(wsRoot, '.agents', 'session-memory-workflow', 'todo.json'),
      path.join(wsRoot, '.agents', 'task-loop', 'todo.json')
    ].find(p => fs.existsSync(p));

    if (todoPath) {
      try {
        const todoData = JSON.parse(fs.readFileSync(todoPath, 'utf8'));
        if (Array.isArray(todoData.items)) {
          for (const item of todoData.items) {
            if (!item || typeof item !== 'object') continue;
            const st = String(item.status !== undefined ? item.status : (item.state || '')).trim().toLowerCase();
            if (item.id && TERMINAL_TASK_STATUSES.has(st)) {
              closedTaskIds.add(String(item.id));
            }
          }
          for (const item of todoData.items) {
            if (!item || typeof item !== 'object') continue;
            if (item.assignee_thread_id !== conversationId) continue;
            const st = String(item.status !== undefined ? item.status : (item.state || '')).trim().toLowerCase();
            if (ACTIVE_DISPATCH_STATUSES.has(st)) {
              matchedTodo = item;
              break;
            }
          }
        }
      } catch {}
    }
  }

  let matchedPackets = [];
  if (wsRoot) {
    const dispatchDir = [
      path.join(wsRoot, '.agents', 'session-memory-workflow', 'dispatch'),
      path.join(wsRoot, '.agents', 'task-loop', 'dispatch')
    ].find(p => {
      try {
        return fs.existsSync(p) && fs.statSync(p).isDirectory();
      } catch {
        return false;
      }
    });

    if (dispatchDir) {
      try {
        const files = fs.readdirSync(dispatchDir).filter(f => f.endsWith('.json')).sort();
        const packets = [];
        for (const f of files) {
          try {
            const raw = fs.readFileSync(path.join(dispatchDir, f), 'utf8');
            const pkt = JSON.parse(raw);
            if (pkt && typeof pkt === 'object') {
              packets.push({ file: f, pkt });
            }
          } catch {}
        }
        packets.sort((a, b) => {
          const ca = String(a.pkt.created_at || '');
          const cb = String(b.pkt.created_at || '');
          if (cb !== ca) return cb < ca ? -1 : 1;
          if (b.file !== a.file) return b.file < a.file ? -1 : 1;
          return 0;
        });
        for (const { pkt } of packets) {
          if (pkt.target_thread_id !== conversationId) continue;
          const pktStatus = String(pkt.status !== undefined ? pkt.status : (pkt.state || '')).trim().toLowerCase();
          if (TERMINAL_TASK_STATUSES.has(pktStatus)) continue;
          if (pkt.task_id && closedTaskIds.has(String(pkt.task_id))) {
            continue;
          }
          matchedPackets.push(pkt);
        }
      } catch {}
    }
  }

  if (matchedTodo) {
    const todoId = matchedTodo.id ? String(matchedTodo.id) : null;
    const companionPkt = (todoId && matchedPackets.find(p => p.task_id && String(p.task_id) === todoId)) || (!todoId && matchedPackets[0]) || null;
    const goal = (matchedTodo.agent_goal && typeof matchedTodo.agent_goal === 'object') ? matchedTodo.agent_goal : {};
    const todoAllow = sanitizeAllowlist(
      Array.isArray(matchedTodo.allowlist) && matchedTodo.allowlist.length > 0
        ? matchedTodo.allowlist
        : goal.allowlist
    );
    const pktAllow = companionPkt ? sanitizeAllowlist(companionPkt.allowlist) : [];
    const st = String(matchedTodo.status !== undefined ? matchedTodo.status : (matchedTodo.state || 'in_progress')).trim().toLowerCase();
    return {
      id: todoId || (companionPkt && (companionPkt.task_id || companionPkt.run_id) ? String(companionPkt.task_id || companionPkt.run_id) : null),
      run_id: (matchedTodo.run_id ? String(matchedTodo.run_id) : null) || (companionPkt && companionPkt.run_id ? String(companionPkt.run_id) : null),
      title: String(matchedTodo.title || goal.objective || matchedTodo.objective || (companionPkt && (companionPkt.title || companionPkt.objective)) || '').trim(),
      status: st || 'in_progress',
      allowlist: todoAllow.length > 0 ? todoAllow : pktAllow,
      task_type: matchedTodo.task_type || goal.change_intent || (companionPkt && (companionPkt.task_type || (companionPkt.authorization && companionPkt.authorization.change_intent))) || null,
      created_at: matchedTodo.created_at || (companionPkt && companionPkt.created_at) || null,
      updated_at: matchedTodo.updated_at || (companionPkt && companionPkt.updated_at) || null,
      source: 'todo'
    };
  }

  if (matchedPackets.length > 0) {
    const pkt = matchedPackets[0];
    const pktStatus = String(pkt.status !== undefined ? pkt.status : (pkt.state || '')).trim().toLowerCase();
    return {
      id: pkt.task_id ? String(pkt.task_id) : (pkt.run_id ? String(pkt.run_id) : null),
      run_id: pkt.run_id ? String(pkt.run_id) : null,
      title: String(pkt.title || pkt.objective || '').trim(),
      status: pktStatus || 'dispatched',
      allowlist: sanitizeAllowlist(pkt.allowlist),
      task_type: pkt.task_type || (pkt.authorization && pkt.authorization.change_intent) || null,
      created_at: pkt.created_at || null,
      updated_at: pkt.updated_at || null,
      source: 'dispatch'
    };
  }

  const envAllowlist = parseEnvAllowlist(env);
  if (envAllowlist && envAllowlist.length > 0) {
    return {
      id: 'env-allowlist',
      run_id: null,
      title: '',
      status: 'dispatched',
      allowlist: sanitizeAllowlist(envAllowlist),
      task_type: null,
      created_at: null,
      updated_at: null,
      source: 'env'
    };
  }

  return null;
}

function normalizePathForFingerprint(p) {
  if (!p) return '';
  let resolved = normalizePath(path.resolve(p));
  if (process.platform === 'win32' || /^[a-zA-Z]:\//.test(resolved)) {
    resolved = resolved.toLowerCase();
  }
  while (resolved.length > 1 && resolved.endsWith('/') && !/^[a-zA-Z]:\/$/.test(resolved)) {
    resolved = resolved.slice(0, -1);
  }
  return resolved;
}

function computeDispatchFingerprint(wsRoot, conversationId, activeDispatch) {
  const sortedAllowlist = sanitizeAllowlist(activeDispatch && activeDispatch.allowlist).slice().sort();
  const tuple = [
    normalizePathForFingerprint(wsRoot),
    String(conversationId || ''),
    String((activeDispatch && activeDispatch.id) || ''),
    String((activeDispatch && activeDispatch.run_id) || ''),
    String((activeDispatch && activeDispatch.status) || ''),
    String((activeDispatch && activeDispatch.title) || ''),
    String((activeDispatch && activeDispatch.task_type) || ''),
    String((activeDispatch && activeDispatch.created_at) || ''),
    sortedAllowlist
  ];
  return crypto.createHash('sha256').update(JSON.stringify(tuple), 'utf8').digest('hex').slice(0, 32);
}

/**
 * 同一活动派单指纹仅放行一次注入；状态文件仅落盘于临时目录（绝不写入工作区）。
 * 若临时目录不可写则按 invocationNum 只读保守降级，避免重复刷屏。
 */
function claimAgyDispatchOnce(fingerprint, env, invocationNum) {
  const customDir = env && typeof env.SMW_HOOK_STATE_DIR === 'string' && env.SMW_HOOK_STATE_DIR.trim()
    ? env.SMW_HOOK_STATE_DIR.trim()
    : null;
  const stateDir = customDir || os.tmpdir();
  const lockPath = path.join(stateDir, `.smw-agy-dispatch-once-${fingerprint}.lock`);
  const now = Date.now();

  try {
    if (customDir && !fs.existsSync(customDir)) {
      fs.mkdirSync(customDir, { recursive: true });
    }
    const fd = fs.openSync(lockPath, 'wx');
    fs.writeSync(fd, String(now));
    fs.closeSync(fd);
    return true;
  } catch (err) {
    if (err && err.code === 'EEXIST') {
      try {
        let timestamp = NaN;
        try {
          const content = fs.readFileSync(lockPath, 'utf8').trim();
          timestamp = parseInt(content, 10);
        } catch (_) {}
        if (!isNaN(timestamp)) {
          const age = now - timestamp;
          if (age >= 0 && age < AGY_DISPATCH_ONCE_TTL_MS) {
            return false;
          }
        }
        const stats = fs.statSync(lockPath);
        if (stats && stats.mtimeMs > 0) {
          const mtimeAge = now - stats.mtimeMs;
          if (mtimeAge >= 0 && mtimeAge < AGY_DISPATCH_ONCE_TTL_MS) {
            return false;
          }
        }
        try { fs.unlinkSync(lockPath); } catch (_) {}
        const fd2 = fs.openSync(lockPath, 'wx');
        fs.writeSync(fd2, String(now));
        fs.closeSync(fd2);
        return true;
      } catch (_) {
        return false;
      }
    }
    if (
      invocationNum === null ||
      invocationNum === undefined ||
      typeof invocationNum === 'boolean' ||
      (typeof invocationNum === 'string' && !invocationNum.trim())
    ) {
      return false;
    }
    const num = Number(invocationNum);
    return Number.isFinite(num) && (num === 0 || num === 1);
  }
}

/**
 * 构造 AGY 活动派单单次短差量：
 * - 不含会话 ID / 主会话 ID 等身份 ID
 * - 不含通用教程与编排长文案
 * - 保留派单边界、收尾脱敏差异提示及不得自动写记忆约束
 */
function generateAgyDispatchDelta(dispatch) {
  return READ_ONLY_TASK_TYPES.has(String(dispatch.task_type || '').trim().toLowerCase())
    ? '只读取证，收尾仅报脱敏差异。' : '限白名单，回报验收证据。记忆有差异时脱敏提示，确认后归档。';
}

function matchInVendorData(conversationId, data) {
  if (!data || typeof data !== 'object') {
    return {
      session_id: conversationId,
      is_main: false,
      is_unregistered: true,
      title: '未注册会话 (Unregistered Session)',
      module_key: 'unknown',
      created_at: null,
      last_active_at: null,
      summary: null,
      memory_docs: []
    };
  }

  const isMain = (data.main_thread_id === conversationId);
  let sessionItem = null;

  if (Array.isArray(data.sessions)) {
    sessionItem = data.sessions.find(s => s.session_id === conversationId);
  }

  let moduleKey = null;
  let moduleMemDocs = [];

  if (data.modules) {
    for (const [key, val] of Object.entries(data.modules)) {
      if (val && typeof val === 'object' && val.session_id === conversationId) {
        moduleKey = key;
        if (val.memory_doc) {
          moduleMemDocs.push(val.memory_doc);
        } else if (Array.isArray(val.memory_docs)) {
          moduleMemDocs.push(...val.memory_docs);
        }
        break;
      }
    }
  }

  const isRegistered = Boolean(isMain || sessionItem || moduleKey);

  if (!isRegistered) {
    return {
      session_id: conversationId,
      is_main: false,
      is_unregistered: true,
      title: '未注册会话 (Unregistered Session)',
      module_key: 'unknown',
      created_at: null,
      last_active_at: null,
      summary: null,
      memory_docs: []
    };
  }

  const finalIsMain = sessionItem ? (sessionItem.is_main || isMain) : isMain;
  let memoryDocs = (sessionItem && Array.isArray(sessionItem.memory_docs) && sessionItem.memory_docs.length > 0)
    ? sessionItem.memory_docs
    : moduleMemDocs;

  if (finalIsMain && memoryDocs.length === 0) {
    memoryDocs = ['docs/MEMORY.md'];
  }

  return {
    session_id: conversationId,
    is_main: finalIsMain,
    is_unregistered: false,
    title: sessionItem ? sessionItem.title : (isMain ? '[主会话] 任务编排 & 治理中枢' : '专题会话'),
    module_key: moduleKey || (isMain ? 'main' : 'unknown'),
    created_at: sessionItem ? sessionItem.created_at : null,
    last_active_at: sessionItem ? sessionItem.last_active_at : null,
    summary: (sessionItem && sessionItem.summary) || (moduleKey ? `专题模块: ${moduleKey}` : null),
    memory_docs: memoryDocs
  };
}

function detectVendorFromSessionId(sessionId, fallbackVendor) {
  // Session ID shapes are shared or vendor-specific aliases owned by an explicit adapter.
  // The generic AGY hook must never infer ZCode from sess_* or CLAUDE_SESSION_ID.
  return normalizeVendor(fallbackVendor);
}

function isRegisteredForVendor(sessionData, conversationId, vendor) {
  const normalized = normalizeVendor(vendor);
  if (!sessionData || !conversationId || !normalized) return false;
  if (sessionData.vendors && typeof sessionData.vendors === 'object') {
    const vendorData = sessionData.vendors[normalized];
    return Boolean(vendorData && !matchInVendorData(conversationId, vendorData).is_unregistered);
  }
  return normalized === 'antigravity' && !matchInVendorData(conversationId, sessionData).is_unregistered;
}

function resolveTargetVendor(payload, conversationId, declaredVendor) {
  if (declaredVendor) return normalizeVendor(declaredVendor);
  if (payload && payload.vendor) return normalizeVendor(payload.vendor);
  if (process.env.CODEX_THREAD_ID && (!conversationId || process.env.CODEX_THREAD_ID === conversationId)) return 'codex';
  if (process.env.CODEX_SESSION_ID && (!conversationId || process.env.CODEX_SESSION_ID === conversationId)) return 'codex';
  if (process.env.ZCODE_SESSION_ID && (!conversationId || process.env.ZCODE_SESSION_ID === conversationId)) return 'zcode';
  if (process.env.ANTIGRAVITY_CONVERSATION_ID && (!conversationId || process.env.ANTIGRAVITY_CONVERSATION_ID === conversationId)) return 'antigravity';
  if (typeof conversationId === 'string' && /^sess_/i.test(conversationId)) return null;
  if (payload && (payload.hookEventName === 'PreInvocation' || (payload.conversationId && Array.isArray(payload.workspacePaths)))) {
    return 'antigravity';
  }
  return typeof conversationId === 'string' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(conversationId)
    ? 'antigravity'
    : null;
}

function checkAndAcquireDedupeLock(conversationId) {
  const dedupeLock = path.join(os.tmpdir(), `.task-loop-hook-${conversationId || 'default'}.lock`);
  const now = Date.now();

  try {
    const fd = fs.openSync(dedupeLock, 'wx');
    fs.writeSync(fd, String(now));
    fs.closeSync(fd);
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') {
      try {
        let content = '';
        try { content = fs.readFileSync(dedupeLock, 'utf8').trim(); } catch (_) {}
        const timestamp = parseInt(content, 10);
        if (!isNaN(timestamp)) {
          const age = now - timestamp;
          if (age >= 0 && age < 2000) {
            return false;
          }
        }
        const stats = fs.statSync(dedupeLock);
        if (stats && stats.mtimeMs > 0) {
          const mtimeAge = now - stats.mtimeMs;
          if (mtimeAge >= 0 && mtimeAge < 2000) {
            return false;
          }
        }
        try { fs.unlinkSync(dedupeLock); } catch (_) {}
        const fd2 = fs.openSync(dedupeLock, 'wx');
        fs.writeSync(fd2, String(now));
        fs.closeSync(fd2);
        return true;
      } catch (_) {
        return false;
      }
    }
    return false;
  }
}

/**
 * 匹配 sessions.json (或 sessions.<vendor>.json) 解析会话详细属性
 * 支持 Schema v4/v3 vendors 命名空间分区检索与自适应厂商判定
 */
function getSessionDetails(conversationId, sessionData, targetVendor) {
  if (!sessionData) {
    return {
      session_id: conversationId,
      is_main: false,
      is_unregistered: true,
      title: '未注册会话 (Unregistered Session)',
      module_key: 'unknown',
      created_at: null,
      last_active_at: null,
      summary: null,
      memory_docs: []
    };
  }

  const effectiveVendor = normalizeVendor(targetVendor) || detectVendorFromSessionId(conversationId);

  if (effectiveVendor === 'codex') {
    return {
      session_id: conversationId,
      is_main: false,
      is_unregistered: true,
      title: 'Codex vendor unsupported',
      module_key: 'unknown',
      created_at: null,
      last_active_at: null,
      summary: null,
      memory_docs: []
    };
  }

  // 1. 如果包含 vendors 分区 (Schema v4 / v3)
  if (sessionData.vendors && typeof sessionData.vendors === 'object') {
    const vendorData = effectiveVendor ? sessionData.vendors[effectiveVendor] : null;
    if (vendorData) {
      const vDetails = matchInVendorData(conversationId, vendorData);
      if (!vDetails.is_unregistered) {
        return vDetails;
      }
    }
    return matchInVendorData(conversationId, vendorData);
  }

  // 2. 顶层单厂商匹配 (Schema v2 或当前 vendor 顶层数据)
  return matchInVendorData(conversationId, sessionData);
}

/**
 * 获取插件专题专属规则 (全部统一带 [Plugin: task-loop | 前缀)
 */
function extractMainThreadId(sessionData, targetVendor) {
  if (!sessionData) return null;
  if (sessionData.vendors && typeof sessionData.vendors === 'object') {
    const effectiveVendor = normalizeVendor(targetVendor);
    const vendorData = effectiveVendor ? sessionData.vendors[effectiveVendor] : null;
    return vendorData && vendorData.main_thread_id ? vendorData.main_thread_id : null;
  }
  return sessionData.main_thread_id || null;
}

/**
 * 获取插件专题专属规则 (全部统一带 [Plugin: task-loop | 前缀)
 */
function renderRuleLines(ruleList, fallbackLine, targetMainId) {
  if (Array.isArray(ruleList) && ruleList.length > 0) {
    return ruleList.map(line => String(line).replace(/\{main_thread_id\}/g, targetMainId));
  }
  return [fallbackLine];
}

function getPluginTopicRules(details, templates, mainThreadId) {
  const pluginRules = (templates && templates.plugin_rules) || (templates && templates.rules) || {};
  const targetMainId = mainThreadId || '<main_thread_id>';

  if (details.is_unregistered) {
    if (mainThreadId) {
      return renderRuleLines(
        pluginRules.unregistered_with_main,
        `按需登记专题。`,
        targetMainId
      );
    }
    return renderRuleLines(
      pluginRules.unregistered_no_main,
      `按需登记专题。`,
      targetMainId
    );
  }

  if (details.is_main) {
    return renderRuleLines(
      pluginRules.main_session,
      `按授权范围验收。`,
      targetMainId
    );
  }

  const modRules = details.module_key ? pluginRules[details.module_key] : null;
  const topicRuleList = (Array.isArray(modRules) && modRules.length > 0)
    ? modRules
    : ((Array.isArray(pluginRules.topic_session) && pluginRules.topic_session.length > 0)
      ? pluginRules.topic_session
      : pluginRules.generic_topic);

  return renderRuleLines(
    topicRuleList,
    `限派单范围，收尾回报证据和脱敏差异，确认后归档。`,
    targetMainId
  );
}

function extractSessionId(payload, env) {
  env = env || process.env;
  return (
    payload.conversationId ||
    payload.conversation_id ||
    payload.sessionId ||
    payload.session_id ||
    (env && env.ANTIGRAVITY_CONVERSATION_ID) ||
    (env && env.CLAUDE_CODE_SESSION_ID) ||
    (env && env.CLAUDE_SESSION_ID) ||
    (env && env.ZCODE_SESSION_ID) ||
    null
  );
}

function resolveWorkspace(payload, env) {
  env = env || process.env;
  if (Array.isArray(payload.workspacePaths) && payload.workspacePaths.length > 0) {
    return payload.workspacePaths[0];
  }
  if (payload.cwd && typeof payload.cwd === 'string') {
    return payload.cwd;
  }
  return (
    (env && env.ZCODE_PROJECT_DIR) ||
    (env && env.CLAUDE_PROJECT_DIR) ||
    process.cwd()
  );
}

function extractEventName(payload) {
  const raw = payload.hook_event_name || payload.hookEventName || '';
  if (raw === 'SessionStart' || raw === 'UserPromptSubmit') {
    return raw;
  }
  return 'UserPromptSubmit';
}

/**
 * 动态计算当前会话运行态 (Lifecycle State)
 */
function computeLifecycleState(details, activeTodo) {
  if (activeTodo) {
    const status = activeTodo.status || 'in_progress';
    if (status === 'in_progress' || status === 'dispatched') {
      return {
        label: '[⚡ 工作中 (WORKING)]',
        code: 'WORKING',
        desc: `当前指派任务 [${activeTodo.id || 'Task'}]: ${activeTodo.title || ''}`
      };
    } else if (status === 'rejected') {
      return {
        label: '[⚠️ 质检打回重修中 (REVISING)]',
        code: 'REVISING',
        desc: `任务 [${activeTodo.id || 'Task'}] 被驳回重修，请重点审查驳回清单中的逻辑破坏项`
      };
    } else if (status === 'awaiting_approval') {
      return {
        label: '[⏳ 等待审批中 (AWAITING_APPROVAL)]',
        code: 'AWAITING_APPROVAL',
        desc: `当前正在等待主会话白名单或方案审批`
      };
    } else {
      return {
        label: `[⚡ 任务中 (${status.toUpperCase()})]`,
        code: status.toUpperCase(),
        desc: `当前任务 [${activeTodo.id || 'Task'}]`
      };
    }
  }

  if (details.is_main) {
    return {
      label: '[🧭 协同编排中 (ORCHESTRATING)]',
      code: 'ORCHESTRATING',
      desc: '作为主会话协同中枢，可按任务需求就地直改、编排 /run-workflow / /swarm / invoke_subagent，或派单至长期专题会话'
    };
  }

  if (!details.is_unregistered) {
    return {
      label: '[🟢 空闲待命 (IDLE)]',
      code: 'IDLE',
      desc: '当前无进行中阻塞任务，既可等待主会话派单，也可按用户明确指令直接协助本领域任务'
    };
  }

  return {
    label: '[⚪ 未注册 (UNREGISTERED)]',
    code: 'UNREGISTERED',
    desc: '未绑定至专题状态机，可作为临时或独立工作会话自由执行任务'
  };
}

/**
 * 针对主会话计算集群全局态势 (Fleet Overview，含各模块状态与 docs/memory/*.md)
 */
function computeFleetOverview(sessionData, wsRoot, targetVendor) {
  if (!sessionData) return null;
  const effectiveVendor = normalizeVendor(targetVendor);
  let modules = null;
  if (sessionData.vendors && effectiveVendor && sessionData.vendors[effectiveVendor]) {
    modules = sessionData.vendors[effectiveVendor].modules;
  } else if (sessionData.modules) {
    modules = sessionData.modules;
  }

  const activeTodos = [];
  const todoPath = wsRoot
    ? ([
        path.join(wsRoot, '.agents', 'session-memory-workflow', 'todo.json'),
        path.join(wsRoot, '.agents', 'task-loop', 'todo.json')
      ].find(p => fs.existsSync(p)) || null)
    : null;
  if (todoPath && fs.existsSync(todoPath)) {
    try {
      const todoData = JSON.parse(fs.readFileSync(todoPath, 'utf8'));
      if (Array.isArray(todoData.items)) {
        for (const item of todoData.items) {
          if (!item) continue;
          const st = item.status !== undefined ? item.status : item.state;
          if (['in_progress', 'dispatched'].includes(st)) {
            activeTodos.push(item);
          }
        }
      }
    } catch {}
  }

  const parts = [];
  const coveredMemDocs = new Set();

  if (modules && typeof modules === 'object') {
    for (const [modKey, modVal] of Object.entries(modules)) {
      if (!modVal || typeof modVal !== 'object') continue;
      const sessId = modVal.session_id;
      const matchedTodo = activeTodos.find(t => t.assignee_thread_id === sessId || t.assignee === modKey);
      const memDocs = [];
      if (typeof modVal.memory_doc === 'string' && modVal.memory_doc.trim()) {
        memDocs.push(normalizePath(modVal.memory_doc.trim()));
      } else if (Array.isArray(modVal.memory_docs)) {
        for (const d of modVal.memory_docs) {
          if (typeof d === 'string' && d.trim()) {
            memDocs.push(normalizePath(d.trim()));
          }
        }
      }
      if (memDocs.length === 0 && wsRoot && fs.existsSync(path.join(wsRoot, 'docs', 'memory', `${modKey}.md`))) {
        memDocs.push(`docs/memory/${modKey}.md`);
      }
      for (const d of memDocs) {
        coveredMemDocs.add(d);
      }
      const memTag = memDocs.length > 0 ? ` (${memDocs.join(', ')})` : '';
      if (matchedTodo) {
        parts.push(`${modKey} [⚡ WORKING: ${matchedTodo.id}]${memTag}`);
      } else {
        parts.push(`${modKey} [🟢 IDLE]${memTag}`);
      }
    }
  }

  if (wsRoot) {
    const memoryDir = path.join(wsRoot, 'docs', 'memory');
    if (fs.existsSync(memoryDir)) {
      try {
        const extraDocs = fs.readdirSync(memoryDir)
          .filter(f => f.endsWith('.md'))
          .sort()
          .map(f => `docs/memory/${f}`)
          .filter(rel => !coveredMemDocs.has(rel));
        if (extraDocs.length > 0) {
          parts.push(`记忆文档: ${extraDocs.join(', ')}`);
        }
      } catch {}
    }
  }

  return parts.length > 0 ? parts.join(' | ') : null;
}

/**
 * 构造固定静态、精简紧凑的瞬态上下文内容（不含逐轮 Turn 计数与动态扫描，最大化保留 KV Cache）
 */
function generateInjectionMessage(conversationId, sessionData, activeTodo, templates, vendor, dynamicContext) {
  dynamicContext = dynamicContext || {};
  const details = getSessionDetails(conversationId, sessionData, vendor);
  const parts = [];

  const headerNamespace = (templates && templates.header_namespace) || (templates && templates.plugin_namespace) || '[Plugin: session-memory-workflow | 会话上下文感知]';
  parts.push(headerNamespace);
  parts.push(`- 会话 ID: ${details.session_id}`);

  if (details.is_unregistered) {
    parts.push(`- 身份: 未注册会话 (Unregistered)`);
  } else if (details.is_main) {
    parts.push(`- 身份: 主会话 (Main Thread) | 专题: ${details.title}`);
  } else {
    const modTag = (details.module_key && details.module_key !== 'unknown') ? ` | 模块: ${details.module_key}` : '';
    parts.push(`- 身份: 专题会话 (Topic Session)${modTag} | 专题: ${details.title}`);
  }

  if (Array.isArray(details.memory_docs) && details.memory_docs.length > 0) {
    parts.push(`- 关联记忆: ${details.memory_docs.join(', ')}`);
  }

  if (activeTodo) {
    const allowStr = Array.isArray(activeTodo.allowlist) && activeTodo.allowlist.length > 0
      ? ` | Allowlist: [${activeTodo.allowlist.join(', ')}]`
      : '';
    parts.push(`- 活跃任务 [${activeTodo.id || 'Task'}]: ${activeTodo.title || ''}${allowStr}`);
  }

  const mainThreadId = extractMainThreadId(sessionData, vendor);
  parts.push(...getPluginTopicRules(details, templates, mainThreadId));

  return parts.join('\n');
}

function processPayload(payload, env, argv) {
  try {
    env = env || process.env;
    payload = payload || {};
    let conversationId = extractSessionId(payload, env);

    const wsRoot = resolveWorkspace(payload, env);
    const declaredVendor = hostVendor.resolveVendor(payload, env, argv);

    // 协议识别: ZCode/Claude 适配信号优先；Antigravity 宿主会随 workspacePaths 附带 camelCase 的 hookEventName (PreInvocation) 与 cwd，不得误判为 ZCode
    const isAgyEnvelope = Boolean(
      declaredVendor === 'antigravity' ||
      payload.hookEventName === 'PreInvocation' ||
      (payload.conversationId && Array.isArray(payload.workspacePaths))
    );
    const isZcodeProtocol = Boolean(
      payload.requested_vendor === 'zcode' ||
      declaredVendor === 'zcode' ||
      declaredVendor === 'claude' ||
      payload.hook_event_name ||
      payload.requested_event ||
      (argv && argv.includes('--event')) ||
      (env && (env.CLAUDE_SESSION_ID || env.CLAUDE_CODE_SESSION_ID || env.ZCODE_SESSION_ID || env.ZCODE_PROJECT_DIR || env.CLAUDE_PROJECT_DIR)) ||
      (conversationId && conversationId.startsWith('sess_')) ||
      (declaredVendor !== 'antigravity' && !isAgyEnvelope && (
        payload.hookEventName ||
        (payload.cwd && !Array.isArray(payload.workspacePaths))
      ))
    );

    if (isZcodeProtocol) {
      if (!conversationId) return {};
      if (!declaredVendor && !conversationId.startsWith('sess_') && UUID_SESSION_ID.test(conversationId)) {
        return {};
      }
      const vendor = declaredVendor || 'zcode';

      const shouldDedupe = !payload.isTest && !payload.skipDedupe;
      if (shouldDedupe && checkAndAcquireDedupeLock && !checkAndAcquireDedupeLock(conversationId)) {
        return {};
      }

      let eventName = extractEventName(payload);
      if (payload.requested_event === 'SessionStart' || (argv && argv.includes('SessionStart'))) {
        eventName = 'SessionStart';
      }

      const sessionData = findSessionsRegistry(wsRoot, vendor);
      const templates = findPromptTemplates(wsRoot);
      const activeTodo = findActiveTodo(wsRoot, conversationId);

      const dynamicContext = {
        wsRoot,
        invocationNum: payload.invocationNum !== undefined ? payload.invocationNum : (payload.invocation_num !== undefined ? payload.invocation_num : null)
      };

      const additionalContext = generateInjectionMessage(conversationId, sessionData, activeTodo, templates, vendor, dynamicContext);

      return {
        hookSpecificOutput: {
          hookEventName: eventName,
          additionalContext: additionalContext
        },
        suppressOutput: true
      };
    }

    // 默认 AGY 协议
    let targetVendor = resolveTargetVendor(payload, conversationId, declaredVendor);
    if (targetVendor === 'codex') {
      return {
        supported: false,
        vendor: 'codex',
        hook: 'PreInvocation',
        status: 'unsupported',
        reasonCode: 'CODEX_AUTOMATIC_HOOK_UNSUPPORTED',
        reason: 'Codex automatic PreInvocation hook is unsupported; no context injection was performed.'
      };
    }

    if (!conversationId && env.ANTIGRAVITY_CONVERSATION_ID) {
      conversationId = env.ANTIGRAVITY_CONVERSATION_ID;
    }

    const sessionData = findSessionsRegistry(wsRoot, targetVendor || (isAgyEnvelope ? 'antigravity' : null));
    if (!targetVendor && conversationId && isRegisteredForVendor(sessionData, conversationId, 'antigravity')) {
      targetVendor = 'antigravity';
    }
    // 跨厂商身份隔离：会话已注册在其他宿主分区且未在 antigravity 注册时，即使携带 --vendor antigravity 也静默跳过
    // 若当前命中的是单厂商镜像 sessions.antigravity.json，补充只读核对统一 sessions.json 防止跨宿主漏判
    const crossVendorData = (sessionData && sessionData.vendors && typeof sessionData.vendors === 'object')
      ? sessionData
      : (findSessionsRegistry(wsRoot, null) || sessionData);
    if (
      targetVendor === 'antigravity' &&
      conversationId &&
      (
        isRegisteredForVendor(crossVendorData, conversationId, 'codex') ||
        isRegisteredForVendor(crossVendorData, conversationId, 'zcode') ||
        isRegisteredForVendor(crossVendorData, conversationId, 'claude')
      ) &&
      !isRegisteredForVendor(sessionData, conversationId, 'antigravity') &&
      !isRegisteredForVendor(crossVendorData, conversationId, 'antigravity')
    ) {
      targetVendor = null;
    }

    if (!conversationId || targetVendor !== 'antigravity') {
      return { injectSteps: [] };
    }

    // 未接入 task-loop/SMW 的仓库不做非必要注入，减少无关项目上下文与缓存扰动
    if (!sessionData) {
      return { injectSteps: [] };
    }

    // AGY PreInvocation 默认静默：仅在当前会话确有活动派单时注入一次短差量，普通主/专题/未注册会话直接静默
    const activeDispatch = findActiveDispatch(wsRoot, conversationId, env);
    if (!activeDispatch) {
      return { injectSteps: [] };
    }

    const invocationNum = payload.invocationNum !== undefined
      ? payload.invocationNum
      : (payload.invocation_num !== undefined ? payload.invocation_num : null);
    const shouldDedupe = !payload.isTest && !payload.skipDedupe;
    if (shouldDedupe) {
      const fingerprint = computeDispatchFingerprint(wsRoot, conversationId, activeDispatch);
      if (!claimAgyDispatchOnce(fingerprint, env, invocationNum)) {
        return { injectSteps: [] };
      }
    }

    const ephemeralText = generateAgyDispatchDelta(activeDispatch);

    return {
      injectSteps: [
        {
          ephemeralMessage: ephemeralText
        }
      ]
    };
  } catch (err) {
    return { injectSteps: [] };
  }
}

function main() {
  let rawInput = '';
  process.stdin.setEncoding('utf8');

  process.stdin.on('data', chunk => {
    rawInput += chunk;
  });

  process.stdin.on('end', () => {
    let payload = {};
    if (rawInput.trim().length > 0) {
      try {
        payload = JSON.parse(rawInput);
      } catch {
        payload = {};
      }
    } else {
      const argIdx = process.argv.indexOf('--payload');
      if (argIdx !== -1 && process.argv[argIdx + 1]) {
        try {
          payload = JSON.parse(process.argv[argIdx + 1]);
        } catch {
          payload = {};
        }
      }
    }

    // CLI --event flag (ZCode compatibility)
    const eventIdx = process.argv.indexOf('--event');
    if (eventIdx !== -1 && process.argv[eventIdx + 1] === 'SessionStart') {
      payload.hook_event_name = payload.hook_event_name || 'SessionStart';
    }

    const result = processPayload(payload, process.env, process.argv);
    if (Object.keys(result).length === 0) {
      return;
    }
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  });
}

if (require.main === module) {
  main();
}

module.exports = {
  findActiveDispatch, READ_ONLY_TASK_TYPES,
  normalizePath,
  resolveWorkspaceRoot,
  resolveWorkspace,
  findSessionsRegistry,
  findPromptTemplates,
  findActiveTodo,
  parseEnvAllowlist,
  findActiveDispatch,
  computeDispatchFingerprint,
  claimAgyDispatchOnce,
  generateAgyDispatchDelta,
  matchInVendorData,
  detectVendorFromSessionId,
  resolveTargetVendor,
  checkAndAcquireDedupeLock,
  extractMainThreadId,
  extractSessionId,
  extractEventName,
  computeLifecycleState,
  computeFleetOverview,
  getSessionDetails,
  getPluginTopicRules,
  generateInjectionMessage,
  processPayload,
  main
};

