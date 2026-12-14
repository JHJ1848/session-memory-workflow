#!/usr/bin/env node
/**
 * [Hook Script] Inject Session Context (PreInvocation)
 * 
 * Google Antigravity PreInvocation Hook
 * 1. 从 stdin (或环境变量) 获取当前会话 ID (conversationId)
 * 2. 匹配 sessions.json 获取会话基础信息 (是否主会话 / 主题 / ID / 创建时间 / 更新时间 / 关联记忆等)
 * 3. 读取 templates/prompt_templates.json 标准化模板
 * 4. 仅注入属于本 Plugin 范围的会话感知与专属规则 (全部带 [Plugin: task-loop | 前缀)，零污染全局外部规范
 * 
 * Input: stdin JSON ({ conversationId, workspacePaths, modelName, invocationNum, ... })
 * Output: stdout JSON ({ injectSteps: [{ ephemeralMessage: "..." }] })
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const hostVendor = require('./host_vendor.js');

const UUID_SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
        `- 提示: 未绑定专题（主会话: ${mainThreadId}）；/swarm、/run-workflow 或临时子代理可直接执行，需长期绑定可运行 /session-init（入口技能: session-memory-workflow）。`,
        targetMainId
      );
    }
    return renderRuleLines(
      pluginRules.unregistered_no_main,
      `- 提示: 未绑定专题；/swarm、/run-workflow 或临时子代理可直接执行，需长期绑定可运行 /session-init（入口技能: session-memory-workflow）。`,
      targetMainId
    );
  }

  if (details.is_main) {
    return renderRuleLines(
      pluginRules.main_session,
      `- 指引: 简单直改就地闭环；并发扇出用 /run-workflow；多角色用 /swarm；长期领域派单见 .agents/session-memory-workflow/sessions.json 与技能 session-memory-workflow。`,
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
    `- 指引: 无阻塞派单时可直接协助本领域；承接主会话派单时守 Allowlist 边界并按需 send_message(recipient="${targetMainId}") 回传。`,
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
    if (
      targetVendor === 'antigravity' &&
      !declaredVendor &&
      !payload.vendor &&
      conversationId &&
      (
        isRegisteredForVendor(sessionData, conversationId, 'codex') ||
        isRegisteredForVendor(sessionData, conversationId, 'zcode') ||
        isRegisteredForVendor(sessionData, conversationId, 'claude')
      ) &&
      !isRegisteredForVendor(sessionData, conversationId, 'antigravity')
    ) {
      targetVendor = null;
    }

    if (!conversationId || !targetVendor) {
      return { injectSteps: [] };
    }

    // 未接入 task-loop/SMW 的仓库不做非必要注入，减少无关项目上下文与缓存扰动
    if (!sessionData) {
      return { injectSteps: [] };
    }

    // 避免工作区插件与全局用户插件同时触发 PreInvocation 产生重复注入 (只要非测试模式即执行 2000ms 独占排他去重)
    const shouldDedupe = !payload.isTest && !payload.skipDedupe;

    if (shouldDedupe && !checkAndAcquireDedupeLock(conversationId)) {
      return { injectSteps: [] };
    }

    const templates = findPromptTemplates(wsRoot);
    const activeTodo = findActiveTodo(wsRoot, conversationId);

    const dynamicContext = {
      wsRoot,
      invocationNum: payload.invocationNum !== undefined ? payload.invocationNum : (payload.invocation_num !== undefined ? payload.invocation_num : null)
    };

    const ephemeralText = generateInjectionMessage(conversationId, sessionData, activeTodo, templates, targetVendor, dynamicContext);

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
  normalizePath,
  resolveWorkspaceRoot,
  resolveWorkspace,
  findSessionsRegistry,
  findPromptTemplates,
  findActiveTodo,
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

