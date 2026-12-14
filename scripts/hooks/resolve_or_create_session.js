#!/usr/bin/env node
/**
 * [Hook Script] Resolve or Auto-Create Topic Session (PreToolUse)
 * 
 * Google Antigravity PreToolUse Hook for send_message
 * 1. 拦截 send_message 工具调用；
 * 2. 防御检查：若 Recipient 是有效已存在 UUID，直接放行；
 * 3. 别名解析：若 Recipient 为专题别名（如 "hook", "session_control", "subagent"），检查 sessions.json；
 * 4. 幂等复用与防重复创建：若 sessions.json 中已存在该专题的活跃未归档会话，通过 overwrite.Recipient 动态复用；
 * 5. 归档检测：若既有会话已标记归档 (archived: true / status: "archived")，视同已删除，允许重新拉起新专题会话；
 * 6. 自动拉起：调用 agentapi new-conversation 拉起顶层独立会话，登记 sessions.json，并 overwrite 替换；
 * 7. 兜底策略：若拉起失败或环境不支持，安全拦截并输出引导错误信息，杜绝宿主崩溃与误拉起。
 * 
 * Input: stdin JSON ({ toolCall: { name, args: { Recipient, Message } }, conversationId, workspacePaths, ... })
 * Output: stdout JSON ({ decision: "allow" | "deny", reason?: string, overwrite?: { Recipient: string } })
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync, execSync } = require('child_process');

const KNOWN_TOPICS = {
  'hook': {
    tag: '钩子专题',
    title: '[01]-[钩子专题]',
    memory_doc: 'docs/memory/hook.md'
  },
  'session_control': {
    tag: '会话专题',
    title: '[01]-[会话专题]',
    memory_doc: 'docs/memory/session_control.md'
  },
  'session': {
    alias_for: 'session_control'
  },
  'subagent': {
    tag: '子代理专题',
    title: '[01]-[子代理专题]',
    memory_doc: 'docs/memory/subagent.md'
  },
  'dispatch': {
    tag: '调度专题',
    title: '[01]-[调度专题]',
    memory_doc: 'docs/memory/dispatch.md'
  },
  'memory': {
    tag: '记忆专题',
    title: '[01]-[记忆专题]',
    memory_doc: 'docs/MEMORY.md'
  }
};

const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const STANDARD_TOPIC_TITLE_RE = /^\[(\d{2}|100)\]-\[([^\[\]]+)\]$/;

function formatSequence(seq) {
  const n = parseInt(seq, 10);
  if (!Number.isFinite(n) || n < 0) return '01';
  if (n < 100) return String(n).padStart(2, '0');
  return String(n);
}

function extractSequenceNumber(title) {
  if (!title || typeof title !== 'string') return null;
  const m = title.trim().match(STANDARD_TOPIC_TITLE_RE);
  if (!m || !m[2].trim()) return null;
  const n = parseInt(m[1], 10);
  return Number.isInteger(n) && n >= 0 && n <= 100 ? n : null;
}

function getRegistryModules(registryData) {
  if (!registryData || typeof registryData !== 'object') return {};
  if (registryData.modules && typeof registryData.modules === 'object') return registryData.modules;
  const agyPart = registryData.vendors && registryData.vendors.antigravity;
  if (agyPart && agyPart.modules && typeof agyPart.modules === 'object') return agyPart.modules;
  return {};
}

function getRegistrySessions(registryData) {
  if (!registryData || typeof registryData !== 'object') return [];
  if (Array.isArray(registryData.sessions)) return registryData.sessions;
  const agyPart = registryData.vendors && registryData.vendors.antigravity;
  if (agyPart && Array.isArray(agyPart.sessions)) return agyPart.sessions;
  return [];
}

function allocateSequence(topicKey, registryData = null, options = {}) {
  if (options && options.sequence !== undefined && options.sequence !== null && String(options.sequence).trim() !== '') {
    const explicit = parseInt(options.sequence, 10);
    if (Number.isInteger(explicit) && explicit >= 0 && explicit <= 100) return explicit;
  }
  const modules = getRegistryModules(registryData);
  const mod = topicKey && modules[topicKey];
  if (mod && isSessionActive(mod)) {
    const stickySeq = extractSequenceNumber(mod.title || mod.suggested_topic_name);
    if (stickySeq !== null && stickySeq >= 1 && stickySeq <= 100) return stickySeq;
  }
  const used = new Set();
  for (const m of Object.values(modules)) {
    if (!m || !isSessionActive(m)) continue;
    const seq = extractSequenceNumber(m.title || m.suggested_topic_name);
    if (seq !== null) used.add(seq);
  }
  for (const s of getRegistrySessions(registryData)) {
    if (!s || !isSessionActive(s)) continue;
    const seq = extractSequenceNumber(s.title);
    if (seq !== null) used.add(seq);
  }
  for (let n = 1; n <= 100; n += 1) {
    if (!used.has(n)) return n;
  }
  let fallback = 101;
  while (used.has(fallback)) fallback += 1;
  return fallback;
}

function extractCleanDomainTag(rawTitle, topicKey) {
  if (!rawTitle || typeof rawTitle !== 'string') return topicKey || '专题';
  let cleaned = rawTitle
    .replace(/^(?:专题)?受控记忆(?:文档)?[:：]\s*/i, '')
    .replace(/\[\s*(?:专题)?受控记忆(?:文档)?\s*\]/gi, '')
    .replace(/\[\s*MEMORY\s*\]/gi, '')
    .replace(/[#*`]/g, '')
    .trim();
  const stdMatch = cleaned.match(/^\[(\d{2}|100)\]\s*[-–—]\s*\[([^\[\]]+)\](.*)$/);
  if (stdMatch && stdMatch[2].trim()) return stdMatch[2].trim();
  const bracketMatch = cleaned.match(/^\[([^\[\]]+)\]\s*(.*)$/);
  if (bracketMatch && bracketMatch[1].trim()) return bracketMatch[1].trim();
  if (cleaned.includes('&')) return topicKey || '专题';
  return cleaned || topicKey || '专题';
}

function resolveTopicTitle(topicKey, topicMeta = {}, registryData = null, options = {}) {
  if (topicKey === 'main') return '[00]-[主会话]';
  const seq = allocateSequence(topicKey, registryData, options);
  const tag = (topicMeta && topicMeta.tag)
    || extractCleanDomainTag(topicMeta && topicMeta.title, topicKey)
    || topicKey;
  return `[${formatSequence(seq)}]-[${tag}]`;
}

function trySyncAgyConversationTitle(sessionId, title, options = {}) {
  const syncEnabled = Boolean(
    (options && (options.syncTitles === true || options.sync_titles === true)) ||
    process.env.TASK_LOOP_SYNC_TITLES === '1'
  );
  if (!syncEnabled || !sessionId || !title) return false;
  const injected = options && (options.conversationService || options.agyConversationService);
  let svc = injected || null;
  if (!svc) {
    for (const modPath of ['../providers/agy_conversation_service', '../agy_conversation_service', 'agy_conversation_service']) {
      try {
        const mod = require(modPath);
        if (mod && (typeof mod.updateConversationSync === 'function' || typeof mod.updateConversation === 'function')) {
          svc = mod;
          break;
        }
      } catch (_) {}
    }
  }
  if (!svc) return false;
  try {
    if (typeof svc.updateConversationSync === 'function') {
      const res = svc.updateConversationSync(sessionId, { title });
      return Boolean(res && res.ok);
    }
    if (typeof svc.updateConversation === 'function') {
      const res = svc.updateConversation(sessionId, { title });
      if (res && typeof res.catch === 'function') res.catch(() => {});
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

function resolveWorkspaceRoot(workspacePaths) {
  if (Array.isArray(workspacePaths) && workspacePaths.length > 0) {
    return workspacePaths[0];
  }
  return process.cwd();
}

function findSessionsRegistry(wsRoot) {
  const candidates = [
    path.join(wsRoot, '.agents', 'session-memory-workflow', 'sessions.json'),
    path.join(wsRoot, '.agents', 'task-loop', 'sessions.json'),
    path.join(wsRoot, '.agents', 'sessions.json'),
    path.join(process.cwd(), '.agents', 'session-memory-workflow', 'sessions.json'),
    path.join(process.cwd(), '.agents', 'task-loop', 'sessions.json')
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        const raw = fs.readFileSync(c, 'utf8');
        return { path: c, data: JSON.parse(raw) };
      } catch {
        // ignore parse error
      }
    }
  }
  return null;
}

function isSessionActive(sessionItem) {
  if (!sessionItem) return false;
  if (sessionItem.archived === true || sessionItem.status === 'archived' || sessionItem.status === 'deleted') {
    return false;
  }
  return true;
}

function findAgentApiBinary() {
  if (process.env.AGENTAPI_PATH && fs.existsSync(process.env.AGENTAPI_PATH)) {
    return process.env.AGENTAPI_PATH;
  }

  const homeDir = os.homedir();
  const candidates = [
    path.join(homeDir, '.gemini', 'antigravity', 'bin', 'agentapi.exe'),
    path.join(homeDir, '.gemini', 'antigravity', 'bin', 'agentapi'),
    path.join(homeDir, '.antigravity', 'bin', 'agentapi.exe'),
    path.join(homeDir, '.antigravity', 'bin', 'agentapi')
  ];

  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return c;
    }
  }

  try {
    const cmd = process.platform === 'win32' ? 'where.exe agentapi' : 'which agentapi';
    const out = execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
    const firstLine = out.split(/\r?\n/)[0];
    if (firstLine && fs.existsSync(firstLine)) {
      return firstLine;
    }
  } catch {
    // ignore
  }

  return null;
}

function normalizeTopicKey(key) {
  if (!key || typeof key !== 'string') return '';
  let cleaned = key.trim().toLowerCase();
  cleaned = cleaned.replace(/^(topic|module):/, '');
  if (KNOWN_TOPICS[cleaned] && KNOWN_TOPICS[cleaned].alias_for) {
    cleaned = KNOWN_TOPICS[cleaned].alias_for;
  }
  return cleaned;
}

function createTopicSessionViaAgentApi(agentApiPath, topicKey, topicMeta, registryData = null, options = {}) {
  const title = resolveTopicTitle(topicKey, topicMeta, registryData, options);
  const initPrompt = `[${topicKey}专题初始化] 你是 task-loop 项目的【${topicKey}专题负责人】(topic: ${topicKey})。请阅读 ${topicMeta.memory_doc || '相关记忆文档'} 并承接任务。`;

  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const output = execFileSync(agentApiPath, [
        'new-conversation',
        `--title=${title}`,
        initPrompt
      ], {
        encoding: 'utf8',
        timeout: 8000
      }).trim();

      let newId = null;
      if (UUID_REGEX.test(output)) {
        newId = output;
      } else {
        try {
          const parsed = JSON.parse(output);
          newId = parsed.conversationId || parsed.conversation_id || parsed.id || null;
        } catch {
          const match = output.match(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/);
          if (match) {
            newId = match[0];
          }
        }
      }

      if (newId) {
        return { success: true, conversationId: newId, title: title };
      } else {
        lastError = new Error(`未能从 agentapi 输出中提取有效 UUID: ${output}`);
      }
    } catch (err) {
      lastError = err;
    }
  }

  return { success: false, error: (lastError && lastError.message) || '拉起会话超时或执行异常' };
}

function processPayload(payload) {
  try {
    const toolCall = payload.toolCall;
    if (!toolCall || toolCall.name !== 'send_message') {
      return { decision: 'allow' };
    }

    const args = toolCall.args || {};
    const recipient = (args.Recipient || args.recipient || '').trim();

    if (!recipient) {
      return {
        decision: 'deny',
        reason: '[Session Resolver] send_message 缺少必填参数 Recipient。'
      };
    }

    const wsRoot = resolveWorkspaceRoot(payload.workspacePaths);
    const registryObj = findSessionsRegistry(wsRoot);

    const targetRegistry = (registryObj && registryObj.data && registryObj.data.vendors && registryObj.data.vendors.antigravity && !registryObj.data.modules)
      ? registryObj.data.vendors.antigravity
      : (registryObj && registryObj.data);
    const modulesMap = getRegistryModules(registryObj && registryObj.data);
    const sessionsList = getRegistrySessions(registryObj && registryObj.data);

    // =========================================================================
    // 防御策略 1: 规范 UUID 处理
    // =========================================================================
    if (UUID_REGEX.test(recipient)) {
      if (registryObj) {
        const found = sessionsList.find(s => s.session_id === recipient);
        // 如果是已归档会话，提醒用户/调用方
        if (found && !isSessionActive(found)) {
          return {
            decision: 'deny',
            reason: `[Session Resolver] 目标会话 '${recipient}' 已归档 (Archived)。已归档会话不可再接收新消息，请使用专题别名自动拉起新会话。`
          };
        }
      }
      return { decision: 'allow' };
    }

    // =========================================================================
    // 防御策略 2: 专题别名校验与白名单过滤
    // =========================================================================
    const topicKey = normalizeTopicKey(recipient);
    const knownMeta = KNOWN_TOPICS[topicKey];

    let isConfiguredTopic = !!knownMeta;
    if (modulesMap && modulesMap[topicKey]) {
      isConfiguredTopic = true;
    }

    if (!isConfiguredTopic) {
      return {
        decision: 'deny',
        reason: `[Session Resolver] 拦截未知目标 '${recipient}'！未在已知专题清单中注册。为避免误拉起无用会话，请使用合法专题别名 (如 hook, session_control, subagent) 或直接传入有效会话 UUID。`
      };
    }

    // =========================================================================
    // 防御策略 3: 幂等性与防重复创建（排除已归档会话）
    // =========================================================================
    if (modulesMap && modulesMap[topicKey]) {
      const modEntry = modulesMap[topicKey];
      const existingId = modEntry.session_id;
      if (existingId && UUID_REGEX.test(existingId)) {
        // 查找对应 session 对象，验证是否活跃
        const sessionItem = sessionsList.find(s => s.session_id === existingId);
        if (isSessionActive(sessionItem) && isSessionActive(modEntry)) {
          return {
            decision: 'allow',
            overwrite: {
              Recipient: existingId
            }
          };
        }
        // 若已归档，则继续往下执行拉起新会话逻辑（已归档视同已删除）
      }
    }

    const matchesTopicSession = (s) => {
      if (!s) return false;
      if (s.module_key && String(s.module_key).toLowerCase() === topicKey) return true;
      if (s.title && s.title.toLowerCase().includes(topicKey)) return true;
      if (knownMeta && knownMeta.tag && s.title && s.title.includes(knownMeta.tag)) return true;
      return false;
    };

    // 检查 sessions 列表是否有活跃且标题匹配的专题会话
    if (registryObj && Array.isArray(sessionsList)) {
      const activeMatched = sessionsList.find(s => isSessionActive(s) && matchesTopicSession(s));
      if (activeMatched && activeMatched.session_id) {
        if (!targetRegistry.modules) targetRegistry.modules = {};
        targetRegistry.modules[topicKey] = {
          session_id: activeMatched.session_id,
          title: activeMatched.title,
          memory_doc: (knownMeta && knownMeta.memory_doc) || `docs/memory/${topicKey}.md`
        };
        try {
          fs.writeFileSync(registryObj.path, JSON.stringify(registryObj.data, null, 2), 'utf8');
        } catch {}

        return {
          decision: 'allow',
          overwrite: {
            Recipient: activeMatched.session_id
          }
        };
      }
    }

    // =========================================================================
    // 自动拉起流程: 调用 agentapi new-conversation
    // =========================================================================
    const agentApiPath = findAgentApiBinary();
    if (!agentApiPath) {
      return {
        decision: 'deny',
        reason: `[Session Resolver] 目标专题 '${topicKey}' 尚未初始化（或旧会话已归档），且当前环境未找到 'agentapi' 工具。请先在终端运行初始化脚本或由主会话使用 invoke_subagent 创建临时子代理。`
      };
    }

    const topicMeta = knownMeta || {
      tag: topicKey,
      memory_doc: `docs/memory/${topicKey}.md`
    };

    const createRes = createTopicSessionViaAgentApi(agentApiPath, topicKey, topicMeta, registryObj && registryObj.data, payload);
    if (!createRes.success) {
      return {
        decision: 'deny',
        reason: `[Session Resolver] 自动拉起专题会话 '${topicKey}' 失败: ${createRes.error}。请检查宿主 agentapi 状态。`
      };
    }

    const newSessionId = createRes.conversationId;
    trySyncAgyConversationTitle(newSessionId, createRes.title, payload);

    // 持久化更新 sessions.json
    if (registryObj && targetRegistry) {
      if (!targetRegistry.modules) targetRegistry.modules = {};
      targetRegistry.modules[topicKey] = {
        session_id: newSessionId,
        title: createRes.title,
        memory_doc: topicMeta.memory_doc
      };

      if (!Array.isArray(targetRegistry.sessions)) {
        targetRegistry.sessions = [];
      }

      // 若之前有旧的同模块条目，将其标记为 archived
      for (const s of targetRegistry.sessions) {
        if (s.session_id !== newSessionId && matchesTopicSession(s)) {
          s.archived = true;
          s.archived_at = new Date().toISOString();
        }
      }

      targetRegistry.sessions.push({
        session_id: newSessionId,
        vendor: 'antigravity',
        title: createRes.title,
        module_key: topicKey,
        is_main: false,
        archived: false,
        created_at: new Date().toISOString(),
        last_active_at: new Date().toISOString(),
        memory_docs: [topicMeta.memory_doc]
      });

      try {
        fs.writeFileSync(registryObj.path, JSON.stringify(registryObj.data, null, 2), 'utf8');
      } catch {
        // ignore write error
      }
    }

    return {
      decision: 'allow',
      overwrite: {
        Recipient: newSessionId
      }
    };
  } catch (err) {
    return { decision: 'allow' };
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

    const result = processPayload(payload);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  });
}

if (require.main === module) {
  main();
}

module.exports = {
  processPayload,
  normalizeTopicKey,
  isSessionActive,
  findAgentApiBinary,
  KNOWN_TOPICS,
  formatSequence,
  extractSequenceNumber,
  allocateSequence,
  resolveTopicTitle
};
