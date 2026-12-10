#!/usr/bin/env node
/**
 * Antigravity (AGY) ConversationService Connect HTTP+JSON Client (Node.js)
 * Zero external dependencies — built purely on Node.js built-in http/https/child_process modules.
 *
 * Official RPC methods:
 *   - CreateConversation
 *   - ListConversations
 *   - GetConversation
 *   - UpdateConversation
 *   - DeleteConversation
 */

'use strict';

const http = require('http');
const https = require('https');
const { spawnSync } = require('child_process');

const SERVICE_PATH = '/product.v1.ConversationService';
const DEFAULT_TIMEOUT_MS = 5000;

/**
 * Normalize ANTIGRAVITY_LS_ADDRESS (supports "host:port" or "http(s)://host:port").
 * @param {string} rawAddress
 * @returns {{ valid: boolean, baseUrl: string|null, reason: string|null }}
 */
function normalizeLsAddress(rawAddress) {
  const trimmed = rawAddress == null ? '' : String(rawAddress).trim();
  if (!trimmed) {
    return { valid: false, baseUrl: null, reason: 'ANTIGRAVITY_LS_ADDRESS is not set' };
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (!parsed.host) {
      return { valid: false, baseUrl: null, reason: `Invalid ANTIGRAVITY_LS_ADDRESS: ${trimmed}` };
    }
    const baseUrl = `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`;
    return { valid: true, baseUrl, reason: null };
  } catch (err) {
    return { valid: false, baseUrl: null, reason: `Invalid ANTIGRAVITY_LS_ADDRESS: ${err.message}` };
  }
}

/**
 * Resolve ConversationService configuration from environment variables and optional overrides.
 * @param {Object} [options]
 * @returns {Object}
 */
function getServiceConfig(options = {}) {
  const env = (options && options.env) || process.env;
  const rawAddress = options.lsAddress ?? options.ls_address ?? env.ANTIGRAVITY_LS_ADDRESS ?? '';
  const rawToken = options.csrfToken ?? options.csrf_token ?? env.ANTIGRAVITY_CSRF_TOKEN ?? '';
  const projectId = (options.projectId ?? options.project_id ?? env.ANTIGRAVITY_PROJECT_ID ?? '').trim() || null;
  const conversationId = (options.conversationId ?? options.conversation_id ?? env.ANTIGRAVITY_CONVERSATION_ID ?? '').trim() || null;
  const timeoutMs = Number(options.timeoutMs ?? options.timeout_ms) > 0
    ? Number(options.timeoutMs ?? options.timeout_ms)
    : DEFAULT_TIMEOUT_MS;

  const addrInfo = normalizeLsAddress(rawAddress);
  const csrfToken = String(rawToken || '').trim();
  const missing = [];
  if (!rawAddress || !String(rawAddress).trim()) missing.push('ANTIGRAVITY_LS_ADDRESS');
  if (!csrfToken) missing.push('ANTIGRAVITY_CSRF_TOKEN');

  if (!addrInfo.valid) {
    return {
      available: false,
      address: String(rawAddress || '').trim() || null,
      baseUrl: null,
      csrfToken: csrfToken || null,
      projectId,
      conversationId,
      timeoutMs,
      missing,
      reason: addrInfo.reason
    };
  }

  if (!csrfToken) {
    return {
      available: false,
      address: String(rawAddress).trim(),
      baseUrl: addrInfo.baseUrl,
      csrfToken: null,
      projectId,
      conversationId,
      timeoutMs,
      missing,
      reason: 'ANTIGRAVITY_CSRF_TOKEN is not set'
    };
  }

  return {
    available: true,
    address: String(rawAddress).trim(),
    baseUrl: addrInfo.baseUrl,
    csrfToken,
    projectId,
    conversationId,
    timeoutMs,
    missing: [],
    reason: null
  };
}

/**
 * Quick availability check without performing network I/O.
 * @param {Object} [options]
 * @returns {boolean}
 */
function isAvailable(options = {}) {
  return getServiceConfig(options).available;
}

function unavailableResult(method, reason, extra = {}) {
  return {
    available: false,
    ok: false,
    method,
    status: null,
    code: 'UNAVAILABLE',
    reason: reason || 'ConversationService is unavailable',
    ...extra
  };
}

function parseTags(tags) {
  if (Array.isArray(tags)) {
    return tags.map(t => String(t).trim()).filter(Boolean);
  }
  if (typeof tags === 'string') {
    return tags.split(',').map(t => t.trim()).filter(Boolean);
  }
  return undefined;
}

function unwrapConversation(data) {
  if (!data || typeof data !== 'object') return null;
  if (data.conversation && typeof data.conversation === 'object') {
    return data.conversation;
  }
  if (data.id) return data;
  return data;
}

/**
 * Execute a Connect HTTP+JSON POST call against ConversationService/<method>.
 * Never throws uncaught exceptions.
 * @param {string} method
 * @param {Object} [payload]
 * @param {Object} [options]
 * @returns {Promise<Object>}
 */
async function callMethod(method, payload = {}, options = {}) {
  const config = getServiceConfig(options);
  if (!config.available) {
    return unavailableResult(method, config.reason, { missing: config.missing });
  }

  const endpoint = `${config.baseUrl}${SERVICE_PATH}/${method}`;
  const bodyStr = JSON.stringify(payload || {});
  const headers = {
    'Content-Type': 'application/json',
    'Connect-Protocol-Version': '1',
    'x-antigravity-csrf-token': config.csrfToken
  };

  if (typeof options.mockRequest === 'function') {
    try {
      const mocked = await options.mockRequest({ method, endpoint, headers, payload: payload || {}, config });
      return normalizeTransportResponse(method, mocked);
    } catch (err) {
      return unavailableResult(method, err && err.message ? err.message : String(err));
    }
  }

  return new Promise(resolve => {
    let settled = false;
    const finish = resObj => {
      if (settled) return;
      settled = true;
      resolve(resObj);
    };

    try {
      const parsedUrl = new URL(endpoint);
      const client = parsedUrl.protocol === 'https:' ? https : http;
      const req = client.request(
        {
          protocol: parsedUrl.protocol,
          hostname: parsedUrl.hostname,
          port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
          path: `${parsedUrl.pathname}${parsedUrl.search}`,
          method: 'POST',
          headers: {
            ...headers,
            'Content-Length': Buffer.byteLength(bodyStr, 'utf8')
          }
        },
        res => {
          const chunks = [];
          res.on('data', chunk => chunks.push(chunk));
          res.on('end', () => {
            const rawText = Buffer.concat(chunks).toString('utf8');
            finish(normalizeTransportResponse(method, {
              status: res.statusCode || 0,
              body: rawText
            }));
          });
          res.on('error', err => {
            finish(unavailableResult(method, `Response error: ${err.message}`));
          });
        }
      );

      req.setTimeout(config.timeoutMs, () => {
        req.destroy(new Error(`Request timed out after ${config.timeoutMs}ms`));
      });

      req.on('error', err => {
        finish(unavailableResult(method, `Connection failed: ${err.message}`, { code: err.code || 'NETWORK_ERROR' }));
      });

      req.write(bodyStr);
      req.end();
    } catch (err) {
      finish(unavailableResult(method, `Request setup failed: ${err.message}`));
    }
  });
}

function normalizeTransportResponse(method, rawResponse) {
  if (!rawResponse || typeof rawResponse !== 'object') {
    return unavailableResult(method, 'Empty response from transport');
  }
  const status = typeof rawResponse.status === 'number' ? rawResponse.status : 200;
  const rawBody = rawResponse.body;
  let parsed = null;

  if (rawBody !== undefined && rawBody !== null && typeof rawBody !== 'string') {
    parsed = rawBody;
  } else {
    const text = String(rawBody || '').trim();
    if (!text) {
      parsed = {};
    } else {
      try {
        parsed = JSON.parse(text);
      } catch (err) {
        if (status === 403 && text.includes('not allowed for HTTP')) {
          return unavailableResult(method, text, { status });
        }
        return {
          available: status >= 200 && status < 500 && status !== 403,
          ok: false,
          method,
          status,
          code: 'INVALID_JSON',
          reason: `Non-JSON response (HTTP ${status}): ${text.slice(0, 200)}`,
          raw: text
        };
      }
    }
  }

  if (status >= 200 && status < 300) {
    return {
      available: true,
      ok: true,
      method,
      status,
      data: parsed
    };
  }

  const errMsg = (parsed && (parsed.message || parsed.error || parsed.reason)) || `HTTP ${status}`;
  const isSandboxBlock = status === 403 && String(errMsg).includes('not allowed for HTTP');
  return {
    available: !isSandboxBlock,
    ok: false,
    method,
    status,
    code: (parsed && parsed.code) || `HTTP_${status}`,
    reason: errMsg,
    data: parsed
  };
}

/**
 * Synchronous Connect HTTP+JSON wrapper for legacy synchronous providers/inspectors.
 * Returns immediately without spawning a subprocess if env vars are absent.
 * @param {string} method
 * @param {Object} [payload]
 * @param {Object} [options]
 * @returns {Object}
 */
function callMethodSync(method, payload = {}, options = {}) {
  const config = getServiceConfig(options);
  if (!config.available) {
    return unavailableResult(method, config.reason, { missing: config.missing });
  }

  if (typeof options.mockRequestSync === 'function') {
    try {
      return normalizeTransportResponse(method, options.mockRequestSync({ method, payload, config }));
    } catch (err) {
      return unavailableResult(method, err && err.message ? err.message : String(err));
    }
  }

  try {
    const childEnv = {
      ...((options && options.env) || process.env),
      ANTIGRAVITY_LS_ADDRESS: config.address,
      ANTIGRAVITY_CSRF_TOKEN: config.csrfToken
    };
    const res = spawnSync(
      process.execPath,
      [__filename, '--rpc-internal'],
      {
        input: JSON.stringify({ method, payload: payload || {}, timeoutMs: config.timeoutMs }),
        env: childEnv,
        encoding: 'utf8',
        timeout: config.timeoutMs + 1000,
        windowsHide: true
      }
    );
    if (res.error) {
      return unavailableResult(method, `Sync bridge error: ${res.error.message}`);
    }
    if (!res.stdout || !res.stdout.trim()) {
      return unavailableResult(method, (res.stderr && res.stderr.trim()) || `Sync bridge exited ${res.status}`);
    }
    return JSON.parse(res.stdout.trim());
  } catch (err) {
    return unavailableResult(method, `Sync bridge parse failed: ${err.message}`);
  }
}

function buildCreatePayload(params = {}, config = {}) {
  const p = params && typeof params === 'object' ? params : {};
  const body = {};

  const hasExplicitProjectId = Object.prototype.hasOwnProperty.call(p, 'projectId') ||
    Object.prototype.hasOwnProperty.call(p, 'project_id');
  const rawProjectId = hasExplicitProjectId ? (p.projectId ?? p.project_id) : config.projectId;
  if (rawProjectId !== undefined && rawProjectId !== null && String(rawProjectId).trim() !== '') {
    body.projectId = String(rawProjectId).trim();
  }

  const envId = p.environmentId ?? p.environment_id;
  if (envId !== undefined && envId !== null && String(envId).trim() !== '') {
    body.environmentId = String(envId).trim();
  }

  if (p.title !== undefined && p.title !== null && String(p.title) !== '') {
    body.title = String(p.title);
  }

  const tags = parseTags(p.tags);
  if (tags && tags.length > 0) {
    body.tags = tags;
  }

  if (p.model !== undefined && p.model !== null && String(p.model).trim() !== '') {
    body.model = String(p.model).trim();
  }

  if (p.prompt !== undefined && p.prompt !== null) {
    if (typeof p.prompt === 'string') {
      if (p.prompt !== '') {
        body.prompt = [{ text: p.prompt }];
      }
    } else if (Array.isArray(p.prompt) && p.prompt.length > 0) {
      body.prompt = p.prompt;
    }
  }

  return body;
}

function buildListPayload(params = {}) {
  const p = params && typeof params === 'object' ? params : {};
  const body = {};

  const pageSize = p.pageSize ?? p.page_size;
  if (pageSize !== undefined && pageSize !== null && Number(pageSize) > 0) {
    body.pageSize = Number(pageSize);
  }

  const pageToken = p.pageToken ?? p.page_token;
  if (pageToken !== undefined && pageToken !== null && String(pageToken) !== '') {
    body.pageToken = String(pageToken);
  }

  const projectId = p.projectId ?? p.project_id;
  if (projectId !== undefined && projectId !== null && String(projectId).trim() !== '') {
    body.projectId = String(projectId).trim();
  }

  const parentId = p.parentConversationId ?? p.parent_conversation_id;
  if (parentId !== undefined && parentId !== null) {
    body.parentConversationId = String(parentId);
  }

  const tags = parseTags(p.tags);
  if (tags && tags.length > 0) {
    body.tags = tags;
  }

  const includeArchived = p.includeArchived ?? p.include_archived;
  if (typeof includeArchived === 'boolean') {
    body.includeArchived = includeArchived;
  }

  return body;
}

function formatCreateResult(res) {
  if (!res.ok) return res;
  const conversation = unwrapConversation(res.data);
  return {
    ...res,
    conversation,
    conversation_id: (conversation && conversation.id) || null
  };
}

function formatListResult(res) {
  if (!res.ok) return res;
  const conversations = Array.isArray(res.data && res.data.conversations) ? res.data.conversations : [];
  return {
    ...res,
    conversations,
    nextPageToken: (res.data && res.data.nextPageToken) || ''
  };
}

function formatConversationResult(res) {
  if (!res.ok) return res;
  const conversation = unwrapConversation(res.data);
  return {
    ...res,
    conversation,
    conversation_id: (conversation && conversation.id) || null
  };
}

function resolveConversationIdInput(input, config = {}) {
  if (typeof input === 'string') {
    return input.trim() || config.conversationId || null;
  }
  if (input && typeof input === 'object') {
    const cid = input.conversationId ?? input.conversation_id ?? input.id;
    if (cid !== undefined && cid !== null && String(cid).trim()) {
      return String(cid).trim();
    }
  }
  return config.conversationId || null;
}

function normalizeAnnotations(input = {}) {
  const src = input.annotations && typeof input.annotations === 'object' ? input.annotations : input;
  const annotations = {};
  if (src.title !== undefined && src.title !== null) {
    annotations.title = String(src.title);
  }
  if (typeof src.archived === 'boolean') {
    annotations.archived = src.archived;
  }
  if (typeof src.pinned === 'boolean') {
    annotations.pinned = src.pinned;
  }
  if (typeof src.starred === 'boolean') {
    annotations.starred = src.starred;
  }
  if (src.tags !== undefined && src.tags !== null) {
    const parsed = parseTags(src.tags);
    if (parsed !== undefined) {
      annotations.tags = parsed;
    }
  }
  const groupId = src.conversationGroupId ?? src.conversation_group_id;
  if (groupId !== undefined && groupId !== null) {
    annotations.conversationGroupId = String(groupId);
  }
  return annotations;
}

function parseUpdateArgs(conversationIdOrParams, annotationsOrOptions, maybeOptions) {
  if (typeof conversationIdOrParams === 'string') {
    const annotations = normalizeAnnotations(annotationsOrOptions || {});
    return {
      conversationId: conversationIdOrParams.trim(),
      annotations,
      options: maybeOptions || {}
    };
  }
  const params = conversationIdOrParams && typeof conversationIdOrParams === 'object' ? conversationIdOrParams : {};
  const annotations = normalizeAnnotations(params);
  return {
    conversationId: params.conversationId ?? params.conversation_id ?? params.id ?? '',
    annotations,
    options: (annotationsOrOptions && typeof annotationsOrOptions === 'object') ? annotationsOrOptions : {}
  };
}

/**
 * 1. CreateConversation
 * @param {Object} [params]
 * @param {Object} [options]
 * @returns {Promise<Object>}
 */
async function createConversation(params = {}, options = {}) {
  const config = getServiceConfig(options);
  const body = buildCreatePayload(params, config);
  const res = await callMethod('CreateConversation', body, options);
  return formatCreateResult(res);
}

/**
 * 2. ListConversations
 * @param {Object} [params]
 * @param {Object} [options]
 * @returns {Promise<Object>}
 */
async function listConversations(params = {}, options = {}) {
  const body = buildListPayload(params);
  const res = await callMethod('ListConversations', body, options);
  return formatListResult(res);
}

/**
 * 3. GetConversation
 * @param {string|Object} [conversationIdOrParams]
 * @param {Object} [options]
 * @returns {Promise<Object>}
 */
async function getConversation(conversationIdOrParams, options = {}) {
  const config = getServiceConfig(options);
  const conversationId = resolveConversationIdInput(conversationIdOrParams, config);
  if (!conversationId) {
    return {
      available: config.available,
      ok: false,
      method: 'GetConversation',
      code: 'INVALID_ARGUMENT',
      reason: 'conversationId is required'
    };
  }
  const res = await callMethod('GetConversation', { conversationId }, options);
  return formatConversationResult(res);
}

function prepareUpdateRequest(conversationIdOrParams, annotationsOrOptions, maybeOptions) {
  const parsed = parseUpdateArgs(conversationIdOrParams, annotationsOrOptions, maybeOptions);
  const config = getServiceConfig(parsed.options);
  const conversationId = String(parsed.conversationId || config.conversationId || '').trim();
  if (!conversationId) {
    return {
      error: {
        available: config.available,
        ok: false,
        method: 'UpdateConversation',
        code: 'INVALID_ARGUMENT',
        reason: 'conversationId is required'
      }
    };
  }
  if (Object.keys(parsed.annotations).length === 0) {
    return {
      error: {
        available: config.available,
        ok: false,
        method: 'UpdateConversation',
        code: 'INVALID_ARGUMENT',
        reason: 'At least one annotation field (title, archived, pinned, starred, tags, conversationGroupId) is required'
      }
    };
  }
  return {
    payload: { conversationId, annotations: parsed.annotations },
    options: parsed.options
  };
}

/**
 * 4. UpdateConversation
 * @param {string|Object} conversationIdOrParams
 * @param {Object} [annotationsOrOptions]
 * @param {Object} [maybeOptions]
 * @returns {Promise<Object>}
 */
async function updateConversation(conversationIdOrParams, annotationsOrOptions, maybeOptions) {
  const prepared = prepareUpdateRequest(conversationIdOrParams, annotationsOrOptions, maybeOptions);
  if (prepared.error) return prepared.error;
  const res = await callMethod('UpdateConversation', prepared.payload, prepared.options);
  return formatConversationResult(res);
}

/**
 * 5. DeleteConversation
 * @param {string|Object} conversationIdOrParams
 * @param {Object} [options]
 * @returns {Promise<Object>}
 */
async function deleteConversation(conversationIdOrParams, options = {}) {
  const config = getServiceConfig(options);
  const conversationId = typeof conversationIdOrParams === 'string'
    ? conversationIdOrParams.trim()
    : (conversationIdOrParams && typeof conversationIdOrParams === 'object'
      ? String(conversationIdOrParams.conversationId ?? conversationIdOrParams.conversation_id ?? conversationIdOrParams.id ?? '').trim()
      : '');
  if (!conversationId) {
    return {
      available: config.available,
      ok: false,
      method: 'DeleteConversation',
      code: 'INVALID_ARGUMENT',
      reason: 'conversationId is required for deleteConversation'
    };
  }
  const res = await callMethod('DeleteConversation', { conversationId }, options);
  if (!res.ok) return res;
  return { ...res, deleted: true, conversation_id: conversationId };
}

function listConversationsSync(params = {}, options = {}) {
  return formatListResult(callMethodSync('ListConversations', buildListPayload(params), options));
}

function getConversationSync(conversationIdOrParams, options = {}) {
  const config = getServiceConfig(options);
  const conversationId = resolveConversationIdInput(conversationIdOrParams, config);
  if (!conversationId) {
    return {
      available: config.available,
      ok: false,
      method: 'GetConversation',
      code: 'INVALID_ARGUMENT',
      reason: 'conversationId is required'
    };
  }
  return formatConversationResult(callMethodSync('GetConversation', { conversationId }, options));
}

function updateConversationSync(conversationIdOrParams, annotationsOrOptions, maybeOptions) {
  const prepared = prepareUpdateRequest(conversationIdOrParams, annotationsOrOptions, maybeOptions);
  if (prepared.error) return prepared.error;
  return formatConversationResult(callMethodSync('UpdateConversation', prepared.payload, prepared.options));
}

async function main() {
  if (process.argv.includes('--rpc-internal')) {
    const fs = require('fs');
    try {
      const raw = fs.readFileSync(0, 'utf8');
      const req = raw ? JSON.parse(raw) : {};
      const res = await callMethod(req.method, req.payload || {}, { timeoutMs: req.timeoutMs });
      process.stdout.write(JSON.stringify(res));
    } catch (err) {
      process.stdout.write(JSON.stringify(unavailableResult('Unknown', err.message)));
    }
    return;
  }

  console.log(JSON.stringify(getServiceConfig(), null, 2));
}

if (require.main === module) {
  main();
}

module.exports = {
  SERVICE_PATH,
  normalizeLsAddress,
  getServiceConfig,
  isAvailable,
  callMethod,
  callMethodSync,
  createConversation,
  listConversations,
  getConversation,
  updateConversation,
  deleteConversation,
  listConversationsSync,
  getConversationSync,
  updateConversationSync
};
