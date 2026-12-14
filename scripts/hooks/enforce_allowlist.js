#!/usr/bin/env node
/**
 * [Hook Script] Enforce Allowlist Guard (PreToolUse)
 * 
 * Google Antigravity PreToolUse Hook
 * Intercepts modifying tools (write_to_file, replace_file_content, etc.),
 * checks whether target file is within the dispatched allowlist.
 * 
 * Input: stdin JSON ({ toolCall: { name, args }, conversationId, workspacePaths, ... })
 * Output: stdout JSON ({ decision: "allow" | "deny", reason?: string })
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const hostVendor = require('./host_vendor.js');

// 影响边界: 宿主级 Agent 状态根目录由各厂商自行读写, 承载 Agent 的记忆、配置、凭据与技能,
// 属于宿主状态而非项目业务文件。按目录列举而非按厂商分支, 接入新宿主只需追加一行,
// 不为每个厂商增加维护点。
const HOST_AGENT_STATE_ROOTS = [
  '.claude',
  '.codex',
  '.zcode',
  '.gemini',
  '.agents'
].map(name => path.join(os.homedir(), name));

// 工作区外可豁免的路径前缀: 操作系统临时目录、桌面, 以及宿主 Agent 状态根目录。
const OUTSIDE_WORKSPACE_EXEMPT_PREFIXES = [
  os.tmpdir(),
  ...HOST_AGENT_STATE_ROOTS,
  path.join(os.homedir(), 'Desktop')
];

function isOutsideWorkspaceExempt(normTarget) {
  if (!normTarget) return false;
  return OUTSIDE_WORKSPACE_EXEMPT_PREFIXES.some(prefix => isPathInside(normTarget, prefix));
}

// 仅当目标位于工作区之外时才视为项目外部。工作区内的业务文件一律仍受门禁治理,
// 避免工作区本身位于桌面或宿主状态目录下时被整体豁免。
function isProjectExternalPath(normTarget, normWsRoot) {
  if (!normTarget) return false;
  if (normWsRoot && isPathInside(normTarget, normWsRoot)) return false;
  return isOutsideWorkspaceExempt(normTarget);
}

function readEnvValue(env, key) {
  if (env && Object.prototype.hasOwnProperty.call(env, key)) {
    return env[key];
  }
  return process.env[key];
}

function parseEnvAllowlist(env) {
  const raw = readEnvValue(env, 'TASK_LOOP_ALLOWLIST');
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.length > 0 ? parsed : null;
    }
  } catch {
    const parts = raw.split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts;
  }
  return null;
}

// 工作区接入 SMW/task-loop 的标记: .agents/session-memory-workflow 或旧 .agents/task-loop 目录。
function isTaskLoopInitialized(wsRoot) {
  if (!wsRoot) return false;
  return fs.existsSync(path.join(wsRoot, '.agents', 'session-memory-workflow')) ||
    fs.existsSync(path.join(wsRoot, '.agents', 'task-loop'));
}

// 门禁的治理依据: 工作区已接入 task-loop, 或存在显式派发的白名单(环境变量)。
// 两者都没有时该工作区与 task-loop 无关, fail-closed 不适用 —— 否则门禁会越过影响边界,
// 在无关项目中拒绝一切写入(含宿主自身的记忆与状态目录)。
function hasGovernanceBasis(wsRoot, env) {
  if (isTaskLoopInitialized(wsRoot)) return true;
  return Boolean(parseEnvAllowlist(env));
}

function stripUncPrefix(p) {
  if (!p || typeof p !== 'string') return '';
  let str = p;
  if (str.startsWith('\\\\?\\') || str.startsWith('//?/')) {
    str = str.slice(4);
    if (str.toUpperCase().startsWith('UNC\\') || str.toUpperCase().startsWith('UNC/')) {
      str = '\\\\' + str.slice(4);
    }
  }
  return str;
}

function normalizePath(p) {
  if (!p) return '';
  let cleaned = stripUncPrefix(p);
  cleaned = path.normalize(cleaned).replace(/\\/g, '/');
  if (process.platform === 'win32' || /^[a-zA-Z]:[\\/]/.test(cleaned)) {
    cleaned = cleaned.toLowerCase();
  }
  return cleaned;
}

function resolveRealPathSafely(p) {
  if (!p) return '';
  const cleaned = process.platform !== 'win32'
    ? stripUncPrefix(p).replace(/\\/g, '/')
    : stripUncPrefix(p);
  const absPath = path.resolve(cleaned);
  try {
    if (fs.existsSync(absPath)) {
      return fs.realpathSync(absPath);
    }
    let curr = absPath;
    const missingSegments = [];
    while (curr && curr !== path.dirname(curr)) {
      missingSegments.unshift(path.basename(curr));
      curr = path.dirname(curr);
      if (fs.existsSync(curr)) {
        const realParent = fs.realpathSync(curr);
        return path.join(realParent, ...missingSegments);
      }
    }
  } catch (_) {}
  return absPath;
}

function isPathInside(candidate, parent) {
  if (!candidate || !parent) return false;
  const cClean = process.platform !== 'win32'
    ? stripUncPrefix(candidate).replace(/\\/g, '/')
    : stripUncPrefix(candidate);
  const pClean = process.platform !== 'win32'
    ? stripUncPrefix(parent).replace(/\\/g, '/')
    : stripUncPrefix(parent);
  const absParent = path.resolve(pClean);
  const absCandidate = path.resolve(cClean);

  let p1 = absParent;
  let p2 = absCandidate;
  if (process.platform === 'win32' || /^[a-zA-Z]:/.test(p1) || /^[a-zA-Z]:/.test(p2)) {
    p1 = p1.toLowerCase();
    p2 = p2.toLowerCase();
  }

  const rel = path.relative(p1, p2);
  if (rel === '') return true;

  const isOutside = rel === '..' ||
    rel.startsWith(`..${path.sep}`) ||
    rel.startsWith('../') ||
    rel.startsWith('..\\') ||
    path.isAbsolute(rel);

  return !isOutside;
}

const DEFAULT_VENDOR_ALIASES = {
  agy: 'antigravity',
  antigravity: 'antigravity',
  zcode: 'zcode',
  'z-code': 'zcode',
  codex: 'codex',
  claude: 'claude',
  'claude-code': 'claude',
  claudecode: 'claude'
};

function loadVendorAliasesContract() {
  const roots = [
    path.resolve(__dirname, '..', '..'),
    process.cwd()
  ];
  for (const r of roots) {
    const p = path.join(r, 'contracts', 'vendor-aliases.json');
    if (fs.existsSync(p)) {
      try {
        const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (raw && typeof raw.aliases === 'object') {
          return Object.freeze(Object.assign({}, DEFAULT_VENDOR_ALIASES, raw.aliases));
        }
      } catch (_) {}
    }
  }
  return Object.freeze(Object.assign({}, DEFAULT_VENDOR_ALIASES));
}

const VENDOR_ALIASES = loadVendorAliasesContract();

function normalizeVendor(name) {
  if (!name) return null;
  const key = String(name).trim().toLowerCase();
  return VENDOR_ALIASES[key] || (/^[a-z][a-z0-9_-]{0,31}$/.test(key) ? key : null);
}

function resolveWorkspaceRoot(workspacePaths) {
  if (Array.isArray(workspacePaths) && workspacePaths.length > 0) {
    return workspacePaths[0];
  }
  return process.cwd();
}

function extractTargetFiles(toolName, args) {
  if (!args || typeof args !== 'object') return [];

  const lowerTool = String(toolName || '').toLowerCase();
  if (lowerTool === 'mcp_agy-fast_fast_apply_edits') {
    if (!Array.isArray(args.edits)) return [];
    const baseCwd = typeof args.cwd === 'string' && args.cwd ? args.cwd : null;
    const targets = [];
    for (const entry of args.edits) {
      if (entry && typeof entry.path === 'string' && entry.path.trim()) {
        const raw = entry.path.trim();
        targets.push(baseCwd && !path.isAbsolute(raw) ? path.resolve(baseCwd, raw) : raw);
      }
    }
    return targets;
  }

  const writeTools = [
    // Antigravity native file-modification tools (Classic IDE + AGY 2.0)
    'write_to_file',
    'replace_file_content',
    'multi_replace_file_content',
    'create_file',
    'write_file',
    'edit_file',
    'delete_file',
    // ZCode / Claude-Code-style file-modification tools
    'write',
    'edit',
    'multiedit',
    'notebookedit'
  ];

  if (!writeTools.includes(lowerTool)) {
    return [];
  }

  const single =
    args.TargetFile ||
    args.FilePath ||
    args.Path ||
    args.target_file ||
    args.target_path ||
    args.file_path ||
    args.filePath ||
    args.path ||
    null;
  return single ? [single] : [];
}

function extractTargetFile(toolName, args) {
  const targets = extractTargetFiles(toolName, args);
  return targets.length > 0 ? targets[0] : null;
}

function findAllowlistForSession(wsRoot, conversationId, env) {
  // 1. 检查环境变量
  const envAllowlist = parseEnvAllowlist(env);
  if (envAllowlist) {
    return envAllowlist;
  }

  if (!conversationId || !wsRoot) {
    return null;
  }

  const closedTaskIds = new Set();
  const terminalStatuses = new Set(['done', 'completed', 'cancelled', 'canceled', 'closed', 'archived']);
  const activeStatuses = new Set(['in_progress', 'dispatched', 'pending', 'working', 'revising']);

  // 2. 检查 wsRoot/.agents/session-memory-workflow/todo.json (兼容旧 .agents/task-loop/todo.json)
  const todoPath = [
    path.join(wsRoot, '.agents', 'session-memory-workflow', 'todo.json'),
    path.join(wsRoot, '.agents', 'task-loop', 'todo.json')
  ].find(p => fs.existsSync(p));
  if (todoPath) {
    try {
      const data = JSON.parse(fs.readFileSync(todoPath, 'utf8'));
      if (Array.isArray(data.items)) {
        for (const item of data.items) {
          if (!item || typeof item !== 'object') continue;
          const st = String(item.status !== undefined ? item.status : (item.state || '')).toLowerCase();
          if (item.id && terminalStatuses.has(st)) {
            closedTaskIds.add(item.id);
          }
        }
        const matched = data.items.find(i => {
          if (!i || typeof i !== 'object') return false;
          if (i.assignee_thread_id !== conversationId) return false;
          const st = String(i.status !== undefined ? i.status : (i.state || '')).toLowerCase();
          return activeStatuses.has(st);
        });
        if (matched) {
          const al = Array.isArray(matched.allowlist) && matched.allowlist.length > 0
            ? matched.allowlist
            : (matched.agent_goal && Array.isArray(matched.agent_goal.allowlist) && matched.agent_goal.allowlist.length > 0
              ? matched.agent_goal.allowlist
              : null);
          if (al) return al;
        }
      }
    } catch {
      // ignore
    }
  }

  // 3. 检查 wsRoot/.agents/session-memory-workflow/dispatch/*.json 包 (兼容旧 .agents/task-loop/dispatch)
  const dispatchDir = [
    path.join(wsRoot, '.agents', 'session-memory-workflow', 'dispatch'),
    path.join(wsRoot, '.agents', 'task-loop', 'dispatch')
  ].find(p => fs.existsSync(p));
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
        } catch {
          // ignore
        }
      }
      packets.sort((a, b) =>
        String(b.pkt.created_at || '').localeCompare(String(a.pkt.created_at || '')) ||
        b.file.localeCompare(a.file)
      );
      for (const { pkt } of packets) {
        if (pkt.target_thread_id !== conversationId) continue;
        const pktStatus = String(pkt.status !== undefined ? pkt.status : (pkt.state || '')).toLowerCase();
        if (terminalStatuses.has(pktStatus)) continue;
        if (pkt.task_id && closedTaskIds.has(pkt.task_id) && !activeStatuses.has(pktStatus)) {
          continue;
        }
        if (Array.isArray(pkt.allowlist) && pkt.allowlist.length > 0) {
          return pkt.allowlist;
        }
      }
    } catch {
      // ignore
    }
  }

  return null;
}

function isExemptPath(normTarget, normWsRoot) {
  if (!normTarget) return false;
  // Inside the workspace, only specific subdirectories are exempt
  if (normWsRoot && isPathInside(normTarget, normWsRoot)) {
    const wsExemptPrefixes = [
      path.join(normWsRoot, 'docs'),
      path.join(normWsRoot, 'doc'),
      path.join(normWsRoot, 'scratch'),
      path.join(normWsRoot, '.agents', 'session-memory-workflow'),
      path.join(normWsRoot, '.agents', 'task-loop')
    ];
    for (const p of wsExemptPrefixes) {
      if (isPathInside(normTarget, p)) return true;
    }
    const wsExemptExact = [
      path.join(normWsRoot, 'MEMORY.md'),
      path.join(normWsRoot, 'README.md')
    ];
    for (const f of wsExemptExact) {
      if (isPathInside(normTarget, f)) return true;
    }
    return false;
  }

  // Outside the workspace: OS tempdir, Desktop, and host agent-state roots
  return isOutsideWorkspaceExempt(normTarget);
}

function isPathAllowed(targetFile, allowlist, wsRoot) {
  if (!targetFile || !Array.isArray(allowlist)) return false;

  const rawWsRoot = resolveWorkspaceRoot([wsRoot]);
  const cleanTarget = process.platform !== 'win32'
    ? stripUncPrefix(targetFile).replace(/\\/g, '/')
    : stripUncPrefix(targetFile);
  const absTarget = path.isAbsolute(cleanTarget) ? path.resolve(cleanTarget) : path.resolve(rawWsRoot, cleanTarget);
  const realTarget = resolveRealPathSafely(absTarget);

  // 1. 豁免路径直接放行 (Desktop, docs, scratch, temp, brain, task-loop state)
  // 逻辑路径与真实路径必须均在豁免范围内，防御符号链接逃逸
  if (isExemptPath(absTarget, rawWsRoot) && isExemptPath(realTarget, rawWsRoot)) {
    return true;
  }

  for (const entry of allowlist) {
    if (entry === '*') return true;
    let cleanEntry = entry;
    if (cleanEntry.endsWith('/**')) cleanEntry = cleanEntry.slice(0, -3);
    else if (cleanEntry.endsWith('/*')) cleanEntry = cleanEntry.slice(0, -2);

    const cleanEntryBase = process.platform !== 'win32'
      ? stripUncPrefix(cleanEntry).replace(/\\/g, '/')
      : stripUncPrefix(cleanEntry);
    const absEntry = path.isAbsolute(cleanEntryBase) ? path.resolve(cleanEntryBase) : path.resolve(rawWsRoot, cleanEntryBase);
    const realEntry = resolveRealPathSafely(absEntry);

    // 逻辑路径与真实路径双重严格子路径校验，防止前缀碰撞与软链接逃逸
    const isLogicalInside = isPathInside(absTarget, absEntry);
    const isRealInside = isPathInside(realTarget, realEntry);

    if (isLogicalInside && isRealInside) {
      return true;
    }
  }

  return false;
}

function findSessionsRegistry(wsRoot, targetVendor) {
  const candidates = [];
  const vendor = normalizeVendor(targetVendor);
  for (const dirName of ['session-memory-workflow', 'task-loop']) {
    if (vendor) {
      candidates.push(path.join(wsRoot, '.agents', dirName, `sessions.${vendor}.json`));
    }
    candidates.push(path.join(wsRoot, '.agents', dirName, 'sessions.json'));
  }
  candidates.push(path.join(wsRoot, '.agents', 'sessions.json'));
  if (process.cwd() && process.cwd() !== wsRoot) {
    for (const dirName of ['session-memory-workflow', 'task-loop']) {
      if (vendor) {
        candidates.push(path.join(process.cwd(), '.agents', dirName, `sessions.${vendor}.json`));
      }
      candidates.push(path.join(process.cwd(), '.agents', dirName, 'sessions.json'));
    }
  }
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        const raw = fs.readFileSync(c, 'utf8');
        return JSON.parse(raw);
      } catch {}
    }
  }
  return null;
}

function isGovernanceOrStateFile(normTarget, normWsRoot) {
  if (!normTarget) return false;
  const absWsRoot = normWsRoot || process.cwd();

  // 允许主会话维护工作区内状态机、治理规则、受控记忆、插件定义；工作区外的系统临时文件与宿主目录另行放行
  const allowedPrefixes = [
    path.join(absWsRoot, '.agents'),
    path.join(absWsRoot, 'docs'),
    path.join(absWsRoot, 'doc'),
    path.join(absWsRoot, 'rules'),
    path.join(absWsRoot, 'templates'),
    path.join(absWsRoot, 'references'),
    path.join(absWsRoot, 'config')
  ];
  if (!normWsRoot || !isPathInside(normTarget, normWsRoot)) {
    allowedPrefixes.push(os.tmpdir(), ...HOST_AGENT_STATE_ROOTS);
  }

  for (const p of allowedPrefixes) {
    if (isPathInside(normTarget, p)) return true;
  }

  const allowedExactFiles = [
    path.join(absWsRoot, 'MEMORY.md'),
    path.join(absWsRoot, 'README.md'),
    path.join(absWsRoot, 'AGENTS.md'),
    path.join(absWsRoot, '.gitignore'),
    path.join(absWsRoot, 'plugin.json'),
    path.join(absWsRoot, 'hooks.json'),
    path.join(absWsRoot, 'SKILL.md')
  ];

  for (const f of allowedExactFiles) {
    if (isPathInside(normTarget, f)) return true;
  }

  return false;
}

function getVendorData(sessionData, vendor) {
  if (!sessionData || !vendor) return null;
  if (sessionData.vendors && typeof sessionData.vendors === 'object') return sessionData.vendors[vendor] || null;
  return vendor === 'antigravity' ? sessionData : null;
}

function checkIsMainSession(sessionData, conversationId, vendor) {
  if (!sessionData || !conversationId) return false;
  const vendorData = getVendorData(sessionData, vendor);
  return Boolean(vendorData && (vendorData.main_thread_id === conversationId ||
    (Array.isArray(vendorData.sessions) && vendorData.sessions.some(s => s && s.session_id === conversationId && s.is_main))));
}

function detectVendor(conversationId, explicitVendor, env) {
  if (explicitVendor) return normalizeVendor(explicitVendor);
  const codexThread = readEnvValue(env, 'CODEX_THREAD_ID');
  if (codexThread && (!conversationId || codexThread === conversationId)) return 'codex';
  const codexSess = readEnvValue(env, 'CODEX_SESSION_ID');
  if (codexSess && (!conversationId || codexSess === conversationId)) return 'codex';
  const zcodeSess = readEnvValue(env, 'ZCODE_SESSION_ID');
  if (zcodeSess && (!conversationId || zcodeSess === conversationId)) return 'zcode';
  const agyConv = readEnvValue(env, 'ANTIGRAVITY_CONVERSATION_ID');
  if (conversationId && agyConv === conversationId) return 'antigravity';
  if (typeof conversationId === 'string' && /^[0-9a-f-]{36}$/i.test(conversationId)) return null;
  if (typeof conversationId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(conversationId)) return 'antigravity';
  return null;
}

function findRegisteredVendors(sessionData, conversationId) {
  if (!sessionData || !conversationId) return [];
  if (sessionData.vendors && typeof sessionData.vendors === 'object') {
    const matched = [];
    for (const v of Object.keys(sessionData.vendors)) {
      if (isRegisteredForVendor(sessionData, conversationId, v)) {
        matched.push(v);
      }
    }
    return matched;
  }
  return isRegisteredForVendor(sessionData, conversationId, 'antigravity') ? ['antigravity'] : [];
}

function isRegisteredForVendor(sessionData, conversationId, vendor) {
  if (!sessionData || !conversationId || !vendor) return false;
  const vendorData = getVendorData(sessionData, vendor);
  if (!vendorData || typeof vendorData !== 'object') return false;
  if (vendorData.main_thread_id === conversationId) return true;
  if (Array.isArray(vendorData.sessions) && vendorData.sessions.some(s => s && s.session_id === conversationId)) return true;
  if (vendorData.modules && typeof vendorData.modules === 'object') {
    return Object.values(vendorData.modules).some(s => s && s.session_id === conversationId);
  }
  return false;
}

function extractMainThreadId(sessionData, vendor) {
  const vendorData = getVendorData(sessionData, vendor);
  return vendorData && vendorData.main_thread_id ? vendorData.main_thread_id : null;
}

function extractSessionId(payload, env) {
  env = env || process.env;
  return (
    payload.conversationId ||
    payload.conversation_id ||
    payload.session_id ||
    payload.sessionId ||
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

function normalizeToolCall(payload) {
  if (payload.toolCall && typeof payload.toolCall === 'object') {
    return payload.toolCall;
  }
  const rawArgs =
    payload.tool_input !== undefined ? payload.tool_input : payload.toolInput;
  if (!rawArgs || typeof rawArgs !== 'object') {
    return null;
  }

  const toolName = payload.tool_name || payload.toolName;
  if (!toolName || typeof toolName !== 'string') {
    return null;
  }

  const args = Object.assign({}, rawArgs);
  const target =
    args.TargetFile !== undefined ? args.TargetFile :
    args.FilePath !== undefined ? args.FilePath :
    args.Path !== undefined ? args.Path :
    args.file_path !== undefined ? args.file_path :
    args.filePath !== undefined ? args.filePath :
    args.target_file !== undefined ? args.target_file :
    args.target_path !== undefined ? args.target_path :
    args.path;
  delete args.file_path;
  delete args.filePath;
  args.TargetFile = target;

  return { name: toolName, args: args };
}

function formatDeny(reason, isZcodeProtocol) {
  if (isZcodeProtocol) {
    return {
      suppressOutput: true,
      systemMessage: '[task-loop Allowlist Guard] blocked an out-of-allowlist write.',
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason || 'Target file is outside the dispatched task allowlist.'
      }
    };
  }
  return { decision: 'deny', reason: reason };
}

function processPayload(payload, env, argv) {
  let isZcodeProtocol = false;
  try {
    env = env || process.env;
    payload = payload || {};

    const declaredVendor = hostVendor.resolveVendor ? hostVendor.resolveVendor(payload, env, argv) : null;
    const hasZcodeToolShape = Boolean(
      payload.tool_name ||
      payload.toolName ||
      payload.hook_event_name === 'PreToolUse' ||
      (payload.hookEventName === 'PreToolUse' && !payload.toolCall) ||
      (payload.cwd && !payload.toolCall && !Array.isArray(payload.workspacePaths))
    );
    isZcodeProtocol = declaredVendor === 'antigravity'
      ? false
      : hasZcodeToolShape;

    const toolCall = normalizeToolCall(payload);
    if (!toolCall || typeof toolCall !== 'object') {
      return isZcodeProtocol ? {} : { decision: 'allow' };
    }

    const toolName = toolCall.name;
    if (!toolName) {
      return isZcodeProtocol ? {} : { decision: 'allow' };
    }

    const targetFiles = extractTargetFiles(toolName, toolCall.args);
    if (targetFiles.length === 0) {
      // 非文件写入工具，放行
      return isZcodeProtocol ? {} : { decision: 'allow' };
    }

    const wsRoot = resolveWorkspace(payload, env);
    const conversationId = extractSessionId(payload, env);
    const normWsRoot = normalizePath(wsRoot);
    const isStrictGate = String(readEnvValue(env, 'TASK_LOOP_STRICT_GATE') || '').trim() === '1';

    if (!hasGovernanceBasis(wsRoot, env)) {
      return isZcodeProtocol ? {} : { decision: 'allow' };
    }

    const governedTargets = [];
    for (const targetFile of targetFiles) {
      const normTarget = normalizePath(path.isAbsolute(targetFile) ? targetFile : path.resolve(wsRoot, targetFile));
      if (!isProjectExternalPath(normTarget, normWsRoot)) {
        governedTargets.push({ targetFile, normTarget });
      }
    }
    if (governedTargets.length === 0) {
      return isZcodeProtocol ? {} : { decision: 'allow' };
    }

    let vendor = detectVendor(conversationId, declaredVendor, env);
    const registryHint = vendor || (!isZcodeProtocol && Array.isArray(payload.workspacePaths) ? 'antigravity' : null);
    const sessionData = findSessionsRegistry(wsRoot, registryHint);
    if (!payload.vendor && !vendor && conversationId && isRegisteredForVendor(sessionData, conversationId, 'antigravity')) vendor = 'antigravity';

    const registeredVendors = findRegisteredVendors(sessionData, conversationId);
    if (!payload.vendor && !declaredVendor && !vendor && !isZcodeProtocol &&
        (payload.hookEventName === 'PreToolUse' || (payload.toolCall && Array.isArray(payload.workspacePaths)))) {
      vendor = registeredVendors.includes('codex') ? 'codex' : 'antigravity';
    }

    // 跨厂商安全检测 (始终启用，不受默认放行影响)
    if (vendor === 'codex' || (!vendor && registeredVendors.includes('codex'))) {
      const reason = '[task-loop PreToolUse DENY] Codex automatic file interception is unsupported; use Skills, Provider, and pre-dispatch allowlist validation.';
      return formatDeny(reason, isZcodeProtocol);
    }
    const hasExplicitVendor = Boolean(declaredVendor || payload.vendor);
    if ((hasExplicitVendor || isStrictGate) && (!vendor || !['antigravity', 'zcode', 'claude'].includes(vendor))) {
      const reason = `[task-loop PreToolUse DENY] Unknown or missing vendor '${payload.vendor || declaredVendor || 'unknown'}' cannot write files.`;
      return formatDeny(reason, isZcodeProtocol);
    }
    if (conversationId && registeredVendors.length > 0 && vendor && !registeredVendors.includes(vendor)) {
      const reason = `[task-loop PreToolUse DENY] Session '${conversationId}' is missing, unregistered, or mismatched for vendor '${vendor}'.`;
      return formatDeny(reason, isZcodeProtocol);
    }
    if (conversationId && isZcodeProtocol && !vendor && registeredVendors.length > 0 &&
        !registeredVendors.includes('zcode') && !registeredVendors.includes('claude')) {
      const reason = `[task-loop PreToolUse DENY] Session '${conversationId}' is missing, unregistered, or mismatched for vendor 'zcode'.`;
      return formatDeny(reason, isZcodeProtocol);
    }

    // 显式严格模式 (TASK_LOOP_STRICT_GATE=1): 恢复全量注册会话校验与主会话只读红线
    if (isStrictGate) {
      if (!conversationId) {
        const reason = `[task-loop PreToolUse DENY] Vendor '${vendor}' file writes require a registered session.`;
        return formatDeny(reason, isZcodeProtocol);
      }
      if (!isRegisteredForVendor(sessionData, conversationId, vendor)) {
        const reason = `[task-loop PreToolUse DENY] Session '${conversationId}' is missing, unregistered, or mismatched for vendor '${vendor || 'unknown'}'.`;
        return formatDeny(reason, isZcodeProtocol);
      }
      const isMain = checkIsMainSession(sessionData, conversationId, vendor);
      if (isMain) {
        for (const item of governedTargets) {
          if (!isGovernanceOrStateFile(item.normTarget, normWsRoot)) {
            const reason = `[task-loop PreToolUse DENY] 主会话硬性治理红线：主会话在业务代码上仅限只读探索 (Explore Only & Docs Stewardship)，允许主理 docs/、MEMORY.md、README.md 等文档资产，严禁直接修改业务代码 (${item.targetFile})！所有具体业务代码实施、功能落地与 BugFix 必须且强制要求派单至专题会话 (Topic Session) 实施，以彻底杜绝多会话并发修改导致的上下文错乱与业务冲突。请先生成派单契约并使用 send_message 派发。`;
            return formatDeny(reason, isZcodeProtocol);
          }
        }
        return isZcodeProtocol ? {} : { decision: 'allow' };
      }

      const strictAllowlist = findAllowlistForSession(wsRoot, conversationId, env);
      if (!strictAllowlist || strictAllowlist.length === 0) {
        const reason = '[task-loop PreToolUse DENY] File writes require a non-empty dispatched allowlist.';
        return formatDeny(reason, isZcodeProtocol);
      }
      for (const item of governedTargets) {
        if (!isPathAllowed(item.targetFile, strictAllowlist, wsRoot)) {
          const mainThreadId = extractMainThreadId(sessionData, vendor) || '<main_thread_id>';
          const reason = `[task-loop Allowlist Guard] 工具调用被拦截！目标文件 '${item.targetFile}' 不在当前任务白名单 (Allowlist: [${strictAllowlist.join(', ')}]) 范围内，严禁越界修改！若确需修改此文件，必须向主治理中枢发起标准化白名单扩展申请 (ALLOWLIST_EXPANSION_REQUEST)：\nsend_message('${mainThreadId}', JSON.stringify({\n  "type": "ALLOWLIST_EXPANSION_REQUEST",\n  "target_files": ["${item.targetFile}"],\n  "reason": "<请在此详细阐述需要修改该文件的理由与影响分析>"\n}, null, 2))`;
          return formatDeny(reason, isZcodeProtocol);
        }
      }
      return isZcodeProtocol ? {} : { decision: 'allow' };
    }

    // 默认活跃任务绑定门禁 (Active Task-Scoped Gate):
    // 仅当当前会话显式认领活跃任务白名单 (TASK_LOOP_ALLOWLIST 或 todo.json/dispatch/*.json 命中该 conversationId) 时拦截越界；
    // Main 会话直改、无活跃受限任务的会话、以及未注册的 /swarm / /run-workflow / invoke_subagent 工作会话默认放行。
    const allowlist = findAllowlistForSession(wsRoot, conversationId, env);
    if (!allowlist || allowlist.length === 0) {
      return isZcodeProtocol ? {} : { decision: 'allow' };
    }

    for (const item of governedTargets) {
      if (!isPathAllowed(item.targetFile, allowlist, wsRoot)) {
        const mainThreadId = extractMainThreadId(sessionData, vendor) || '<main_thread_id>';
        const reason = `[task-loop Allowlist Guard] 工具调用被拦截！目标文件 '${item.targetFile}' 不在当前任务白名单 (Allowlist: [${allowlist.join(', ')}]) 范围内，严禁越界修改！若确需修改此文件，必须向主治理中枢发起标准化白名单扩展申请 (ALLOWLIST_EXPANSION_REQUEST)：\nsend_message('${mainThreadId}', JSON.stringify({\n  "type": "ALLOWLIST_EXPANSION_REQUEST",\n  "target_files": ["${item.targetFile}"],\n  "reason": "<请在此详细阐述需要修改该文件的理由与影响分析>"\n}, null, 2))`;
        return formatDeny(reason, isZcodeProtocol);
      }
    }

    return isZcodeProtocol ? {} : { decision: 'allow' };
  } catch (err) {
    const reason = '[task-loop PreToolUse DENY] File write validation failed.';
    return formatDeny(reason, isZcodeProtocol);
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
  processPayload,
  normalizeToolCall,
  extractSessionId,
  resolveWorkspace,
  extractTargetFile,
  extractTargetFiles,
  isPathAllowed,
  findAllowlistForSession,
  detectVendor,
  isRegisteredForVendor,
  isPathInside,
  normalizePath,
  resolveRealPathSafely,
  stripUncPrefix,
  VENDOR_ALIASES,
  main
};

