#!/usr/bin/env node
/**
 * Test suite for agy_conversation_service.js, manage_agy_conversation.js,
 * and online/offline behavior of get_agy_project_sessions.js & inspect_agy_sessions.js.
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const repoRoot = path.resolve(__dirname, '..');
const agyService = require('../scripts/providers/agy_conversation_service');
const manager = require('../scripts/manage_agy_conversation');
const { scanAgySessions } = require('../scripts/providers/get_agy_project_sessions');
const { inspectAgySessions } = require('../scripts/inspect_agy_sessions');

function spawnAsync(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: options.cwd || repoRoot,
      env: options.env || process.env,
      windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
}

function createMockConversationServer() {
  const requests = [];
  const store = new Map([
    [
      '11111111-1111-4111-8111-111111111111',
      {
        id: '11111111-1111-4111-8111-111111111111',
        metadata: {
          createTime: '2026-12-01T00:00:00Z',
          projectId: 'proj-alpha',
          tags: ['topic', 'session_control']
        },
        annotations: {
          title: '[Session] Live Sidebar Title',
          tags: ['pinned-tag'],
          archived: false,
          pinned: true,
          starred: false,
          conversationGroupId: 'grp-1'
        },
        state: {
          summary: 'Fallback summary',
          runState: 'RUN_STATE_RUNNING',
          updateTime: '2026-12-07T10:00:00Z'
        }
      }
    ]
  ]);
  let createdSeq = 0;

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let body = {};
      try {
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch (_) {}

      requests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body
      });

      const sendJson = (status, obj) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };

      if (req.headers['x-antigravity-csrf-token'] !== 'test-csrf-token') {
        return sendJson(403, { code: 'permission_denied', message: 'Invalid CSRF token' });
      }
      if (req.headers['connect-protocol-version'] !== '1') {
        return sendJson(400, { code: 'invalid_argument', message: 'Missing Connect-Protocol-Version' });
      }

      if (req.url === '/product.v1.ConversationService/CreateConversation') {
        createdSeq += 1;
        const newId = `99999999-9999-4999-8999-00000000000${createdSeq}`;
        const conv = {
          id: newId,
          metadata: {
            createTime: '2026-12-07T12:00:00Z',
            projectId: body.projectId || '',
            environmentId: body.environmentId || '',
            tags: body.tags || []
          },
          annotations: {
            title: body.title || '',
            tags: [],
            archived: false,
            pinned: false,
            starred: false,
            conversationGroupId: ''
          },
          state: {
            summary: (body.prompt && body.prompt[0] && body.prompt[0].text) || 'Empty conversation',
            runState: 'RUN_STATE_IDLE',
            updateTime: '2026-12-07T12:00:00Z'
          }
        };
        store.set(newId, conv);
        return sendJson(200, { conversation: conv });
      }

      if (req.url === '/product.v1.ConversationService/ListConversations') {
        let items = Array.from(store.values());
        if (!body.includeArchived) {
          items = items.filter(c => !(c.annotations && c.annotations.archived));
        }
        if (body.projectId) {
          items = items.filter(c => c.metadata && c.metadata.projectId === body.projectId);
        }
        if (body.parentConversationId !== undefined) {
          items = items.filter(c => (c.metadata && (c.metadata.parentConversationId || '')) === body.parentConversationId);
        }
        if (Array.isArray(body.tags) && body.tags.length > 0) {
          items = items.filter(c => {
            const allTags = new Set([...(c.metadata?.tags || []), ...(c.annotations?.tags || [])]);
            return body.tags.every(t => allTags.has(t));
          });
        }
        if (body.pageSize && items.length > body.pageSize) {
          items = items.slice(0, body.pageSize);
        }
        return sendJson(200, { conversations: items, nextPageToken: '' });
      }

      if (req.url === '/product.v1.ConversationService/GetConversation') {
        const conv = store.get(body.conversationId);
        if (!conv) {
          return sendJson(404, { code: 'not_found', message: `Conversation ${body.conversationId} not found` });
        }
        return sendJson(200, conv);
      }

      if (req.url === '/product.v1.ConversationService/UpdateConversation') {
        const conv = store.get(body.conversationId);
        if (!conv) {
          return sendJson(404, { code: 'not_found', message: `Conversation ${body.conversationId} not found` });
        }
        const ann = body.annotations || {};
        if (ann.title !== undefined) conv.annotations.title = ann.title;
        if (typeof ann.archived === 'boolean') conv.annotations.archived = ann.archived;
        if (typeof ann.pinned === 'boolean') conv.annotations.pinned = ann.pinned;
        if (typeof ann.starred === 'boolean') conv.annotations.starred = ann.starred;
        if (Array.isArray(ann.tags)) conv.annotations.tags = ann.tags;
        if (ann.conversationGroupId !== undefined) conv.annotations.conversationGroupId = ann.conversationGroupId;
        conv.state.updateTime = '2026-12-07T12:05:00Z';
        return sendJson(200, conv);
      }

      if (req.url === '/product.v1.ConversationService/DeleteConversation') {
        if (!store.has(body.conversationId)) {
          return sendJson(404, { code: 'not_found', message: `Conversation ${body.conversationId} not found` });
        }
        store.delete(body.conversationId);
        return sendJson(200, {});
      }

      return sendJson(404, { code: 'unimplemented', message: `Unknown method ${req.url}` });
    });
  });

  return { server, requests, store };
}

async function runTests() {
  console.log('Running test_agy_conversation_service.test.js...');

  // 1. Safe degradation when env vars are missing
  const missingAddr = await agyService.listConversations({}, { env: {} });
  assert.strictEqual(missingAddr.available, false);
  assert.strictEqual(missingAddr.ok, false);
  assert.ok(missingAddr.reason.includes('ANTIGRAVITY_LS_ADDRESS'));

  const missingToken = await agyService.getConversation('11111111-1111-4111-8111-111111111111', {
    env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9999' }
  });
  assert.strictEqual(missingToken.available, false);
  assert.strictEqual(missingToken.ok, false);
  assert.ok(missingToken.reason.includes('ANTIGRAVITY_CSRF_TOKEN'));

  // 2. Start local mock HTTP server
  const mock = createMockConversationServer();
  await new Promise(resolve => mock.server.listen(0, '127.0.0.1', resolve));
  const port = mock.server.address().port;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-conv-svc-js-'));

  try {
    const baseEnv = {
      ...process.env,
      ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${port}`,
      ANTIGRAVITY_CSRF_TOKEN: 'test-csrf-token',
      ANTIGRAVITY_PROJECT_ID: 'proj-alpha',
      ANTIGRAVITY_CONVERSATION_ID: '11111111-1111-4111-8111-111111111111'
    };

    // 2.1 Test CreateConversation (including http:// prefix normalization & string prompt auto-wrap)
    const createRes = await agyService.createConversation(
      {
        title: 'Created Session',
        prompt: 'Run nightly checks',
        environmentId: 'env-default',
        tags: 'automation,ci',
        model: 'flash'
      },
      { env: { ...baseEnv, ANTIGRAVITY_LS_ADDRESS: `http://127.0.0.1:${port}` } }
    );
    assert.strictEqual(createRes.ok, true);
    assert.strictEqual(createRes.available, true);
    assert.ok(createRes.conversation_id);
    const createdReq = mock.requests[mock.requests.length - 1];
    assert.strictEqual(createdReq.method, 'POST');
    assert.strictEqual(createdReq.headers['content-type'], 'application/json');
    assert.strictEqual(createdReq.headers['connect-protocol-version'], '1');
    assert.strictEqual(createdReq.headers['x-antigravity-csrf-token'], 'test-csrf-token');
    assert.deepStrictEqual(createdReq.body.prompt, [{ text: 'Run nightly checks' }]);
    assert.strictEqual(createdReq.body.projectId, 'proj-alpha');
    assert.strictEqual(createdReq.body.environmentId, 'env-default');
    assert.deepStrictEqual(createdReq.body.tags, ['automation', 'ci']);

    // 2.2 Test ListConversations
    const listRes = await agyService.listConversations(
      { pageSize: 10, projectId: 'proj-alpha', parentConversationId: '', tags: ['automation'], includeArchived: false },
      { env: baseEnv }
    );
    assert.strictEqual(listRes.ok, true);
    assert.strictEqual(listRes.conversations.length, 1);
    assert.strictEqual(listRes.conversations[0].id, createRes.conversation_id);

    // 2.3 Test GetConversation (with default ANTIGRAVITY_CONVERSATION_ID)
    const getRes = await agyService.getConversation(undefined, { env: baseEnv });
    assert.strictEqual(getRes.ok, true);
    assert.strictEqual(getRes.conversation.annotations.title, '[Session] Live Sidebar Title');
    assert.strictEqual(getRes.conversation.state.runState, 'RUN_STATE_RUNNING');

    // 2.4 Test UpdateConversation
    const updateRes = await agyService.updateConversation(
      createRes.conversation_id,
      { title: 'Updated Title', pinned: true, starred: true, archived: false, tags: ['renamed'], conversationGroupId: '' },
      { env: baseEnv }
    );
    assert.strictEqual(updateRes.ok, true);
    assert.strictEqual(updateRes.conversation.annotations.title, 'Updated Title');
    assert.strictEqual(updateRes.conversation.annotations.pinned, true);
    assert.strictEqual(updateRes.conversation.annotations.starred, true);

    // 2.5 Test DeleteConversation & 404 handling
    const delRes = await agyService.deleteConversation(createRes.conversation_id, { env: baseEnv });
    assert.strictEqual(delRes.ok, true);
    assert.strictEqual(delRes.deleted, true);

    const notFoundRes = await agyService.getConversation(createRes.conversation_id, { env: baseEnv });
    assert.strictEqual(notFoundRes.available, true);
    assert.strictEqual(notFoundRes.ok, false);
    assert.strictEqual(notFoundRes.status, 404);

    // 3. Test manage_agy_conversation rename + workspace state sync
    const wsDir = path.join(tempDir, 'workspace-a');
    const taskLoopDir = path.join(wsDir, '.agents', 'task-loop');
    fs.mkdirSync(taskLoopDir, { recursive: true });
    const convId = '11111111-1111-4111-8111-111111111111';
    const initialSessions = {
      schema_version: 5,
      revision: 1,
      updated_at: '2026-12-01T00:00:00Z',
      vendors: {
        antigravity: {
          vendor: 'antigravity',
          main_thread_id: convId,
          modules: {
            session_control: {
              session_id: convId,
              vendor: 'antigravity',
              title: '[Old] Session Control',
              tags: ['session_control'],
              memory_doc: 'docs/memory/session_control.md',
              resumable: true,
              is_main: false
            }
          },
          sessions: [
            {
              session_id: convId,
              vendor: 'antigravity',
              module_key: 'session_control',
              title: '[Old] Session Control',
              resumable: true,
              is_main: false,
              memory_docs: ['docs/memory/session_control.md']
            }
          ]
        },
        codex: {
          vendor: 'codex',
          main_thread_id: 'thr_keep_me',
          modules: {},
          sessions: []
        }
      }
    };
    const initialTopics = {
      schema_version: 5,
      revision: 1,
      updated_at: '2026-12-01T00:00:00Z',
      vendors: {
        antigravity: {
          vendor: 'antigravity',
          topics: [
            {
              topic_key: 'session_control',
              name: '[Old] Session Control',
              session_id: convId,
              vendor: 'antigravity',
              resumable: true,
              tags: ['session_control'],
              memory_doc: 'docs/memory/session_control.md'
            }
          ]
        }
      }
    };
    fs.writeFileSync(path.join(taskLoopDir, 'sessions.json'), JSON.stringify(initialSessions, null, 2), 'utf8');
    fs.writeFileSync(path.join(taskLoopDir, 'topics.json'), JSON.stringify(initialTopics, null, 2), 'utf8');

    const renameRes = await manager.updateAction(
      {
        id: convId,
        title: '[Session] Live Renamed Topic',
        pinned: true,
        tags: ['session_control', 'live'],
        workspace: wsDir,
        module: 'session_control',
        env: baseEnv
      },
      true
    );
    assert.strictEqual(renameRes.ok, true);
    assert.strictEqual(renameRes.conversation.sidebar_title, '[Session] Live Renamed Topic');

    const syncedSessions = JSON.parse(fs.readFileSync(path.join(taskLoopDir, 'sessions.json'), 'utf8'));
    const syncedMirror = JSON.parse(fs.readFileSync(path.join(taskLoopDir, 'sessions.antigravity.json'), 'utf8'));
    const syncedTopics = JSON.parse(fs.readFileSync(path.join(taskLoopDir, 'topics.json'), 'utf8'));
    assert.strictEqual(syncedSessions.vendors.antigravity.modules.session_control.title, '[Session] Live Renamed Topic');
    assert.strictEqual(syncedSessions.vendors.codex.main_thread_id, 'thr_keep_me', 'Other vendor partitions must stay intact');
    assert.strictEqual(syncedMirror.modules.session_control.title, '[Session] Live Renamed Topic');
    assert.strictEqual(syncedTopics.vendors.antigravity.topics[0].name, '[Session] Live Renamed Topic');

    // 3.1 Test manage_agy_conversation list (online + offline fallback) and get
    const cliList = await manager.listAction({ workspace: wsDir, env: baseEnv });
    assert.strictEqual(cliList.ok, true);
    assert.strictEqual(cliList.source, 'conversation_service');
    assert.strictEqual(cliList.total, 1);
    assert.strictEqual(cliList.conversations[0].sidebar_title, '[Session] Live Renamed Topic');
    assert.strictEqual(cliList.conversations[0].runState, 'RUN_STATE_RUNNING');

    const cliGet = await manager.getAction({ id: convId, workspace: wsDir, env: baseEnv });
    assert.strictEqual(cliGet.ok, true);
    assert.strictEqual(cliGet.conversation.module_key, 'session_control');
    assert.strictEqual(cliGet.conversation.run_state, 'RUN_STATE_RUNNING');

    // 4. Test cross-send with GOTCHA-002 env sanitization using a real mock agentapi script (.bat on Windows / .js)
    const targetWs = path.join(tempDir, 'target-project');
    const targetTaskLoop = path.join(targetWs, '.agents', 'task-loop');
    fs.mkdirSync(targetTaskLoop, { recursive: true });
    const targetSessionId = '22222222-2222-4222-8222-222222222222';
    fs.writeFileSync(
      path.join(targetTaskLoop, 'sessions.json'),
      JSON.stringify({
        schema_version: 5,
        revision: 1,
        vendors: {
          antigravity: {
            vendor: 'antigravity',
            main_thread_id: targetSessionId,
            modules: {
              api: { session_id: targetSessionId, title: '[API] Target Module', resumable: true }
            },
            sessions: []
          }
        }
      }, null, 2),
      'utf8'
    );

    const mockAgentApiJs = path.join(tempDir, 'mock_agentapi.js');
    const captureFile = path.join(tempDir, 'agentapi_capture.json');
    fs.writeFileSync(
      mockAgentApiJs,
      [
        'const fs = require("fs");',
        `const captureFile = ${JSON.stringify(captureFile)};`,
        'const payload = {',
        '  argv: process.argv.slice(2),',
        '  cwd: process.cwd(),',
        '  leaked: {',
        '    ANTIGRAVITY_CONVERSATION_ID: process.env.ANTIGRAVITY_CONVERSATION_ID || null,',
        '    ANTIGRAVITY_TRAJECTORY_ID: process.env.ANTIGRAVITY_TRAJECTORY_ID || null,',
        '    ANTIGRAVITY_SOURCE_METADATA: process.env.ANTIGRAVITY_SOURCE_METADATA || null,',
        '    ANTIGRAVITY_PROJECT_ID: process.env.ANTIGRAVITY_PROJECT_ID || null',
        '  }',
        '};',
        'fs.writeFileSync(captureFile, JSON.stringify(payload), "utf8");',
        'const recipient = process.argv[process.argv.length - 2];',
        'console.log(JSON.stringify({ response: { sendMessage: { conversationId: recipient } } }));'
      ].join('\n'),
      'utf8'
    );

    let mockBin = mockAgentApiJs;
    if (process.platform === 'win32') {
      const mockBat = path.join(tempDir, 'mock_agentapi.bat');
      fs.writeFileSync(mockBat, `@echo off\r\n"${process.execPath}" "${mockAgentApiJs}" %*\r\n`, 'utf8');
      mockBin = mockBat;
    }

    const pollutedEnv = {
      ...baseEnv,
      ANTIGRAVITY_TRAJECTORY_ID: 'traj-parent-999',
      ANTIGRAVITY_SOURCE_METADATA: '{"parent":"yes"}',
      AGENTAPI_PATH: mockBin
    };

    const crossSendRes = await manager.crossSendAction({
      targetWorkspace: targetWs,
      module: 'api',
      message: 'Please sync contract schema',
      title: 'Cross Project Ping',
      env: pollutedEnv
    });
    assert.strictEqual(crossSendRes.ok, true);
    assert.strictEqual(crossSendRes.action, 'sent');
    assert.strictEqual(crossSendRes.target_id, targetSessionId);
    assert.strictEqual(crossSendRes.returned_conversation_id, targetSessionId);

    const captured = JSON.parse(fs.readFileSync(captureFile, 'utf8'));
    assert.deepStrictEqual(captured.argv, ['send-message', '--title=Cross Project Ping', targetSessionId, 'Please sync contract schema']);
    assert.strictEqual(path.resolve(captured.cwd), path.resolve(targetWs));
    assert.strictEqual(captured.leaked.ANTIGRAVITY_CONVERSATION_ID, null);
    assert.strictEqual(captured.leaked.ANTIGRAVITY_TRAJECTORY_ID, null);
    assert.strictEqual(captured.leaked.ANTIGRAVITY_SOURCE_METADATA, null);
    assert.strictEqual(captured.leaked.ANTIGRAVITY_PROJECT_ID, null);

    // 4.1 Test cross-send --create-if-missing + --target-project-id
    const createMissingRes = await manager.crossSendAction({
      targetWorkspace: targetWs,
      module: 'new_mod',
      message: 'Initialize cross-project module',
      title: '[NewMod] Cross Project',
      createIfMissing: true,
      targetProjectId: 'proj-beta',
      env: pollutedEnv
    });
    assert.strictEqual(createMissingRes.ok, true);
    assert.strictEqual(createMissingRes.created, true);
    assert.strictEqual(createMissingRes.target_project_id, 'proj-beta');
    assert.strictEqual(createMissingRes.conversation.project_id, 'proj-beta');

    // 5. Test get_agy_project_sessions.js & inspect_agy_sessions.js online enrichment + offline protection
    const fakeHome = path.join(tempDir, 'fake-home');
    const brainLogDir = path.join(fakeHome, '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs');
    fs.mkdirSync(brainLogDir, { recursive: true });
    fs.writeFileSync(
      path.join(brainLogDir, 'transcript.jsonl'),
      [
        JSON.stringify({
          type: 'USER_INPUT',
          content: `Inspect task in ${wsDir.replace(/\\/g, '/')}`,
          created_at: new Date().toISOString()
        }),
        JSON.stringify({
          type: 'PLANNER_RESPONSE',
          content: 'Working on it',
          created_at: new Date().toISOString()
        })
      ].join('\n'),
      'utf8'
    );

    const onlineEnv = {
      ...baseEnv,
      HOME: fakeHome,
      USERPROFILE: fakeHome
    };

    const scannerCli = await spawnAsync(
      process.execPath,
      [path.join(repoRoot, 'scripts', 'providers', 'get_agy_project_sessions.js'), wsDir, '--inspect'],
      { env: onlineEnv }
    );
    assert.strictEqual(scannerCli.code, 0, `scannerCli failed: ${scannerCli.stderr}`);
    const scanned = JSON.parse(scannerCli.stdout);
    assert.strictEqual(scanned.length, 1);
    assert.strictEqual(scanned[0].runState, 'RUN_STATE_RUNNING');
    assert.strictEqual(scanned[0].sidebar_title, '[Session] Live Renamed Topic');
    assert.strictEqual(scanned[0].project_id, 'proj-alpha');
    assert.ok(Array.isArray(scanned[0].tags) && scanned[0].tags.includes('live'));

    const inspectCli = await spawnAsync(
      process.execPath,
      [path.join(repoRoot, 'scripts', 'inspect_agy_sessions.js'), '--root', wsDir, '--json'],
      { env: onlineEnv }
    );
    assert.strictEqual(inspectCli.code, 0, `inspectCli failed: ${inspectCli.stderr}`);
    const inspected = JSON.parse(inspectCli.stdout);
    assert.strictEqual(inspected.total, 1);
    assert.strictEqual(inspected.sessions[0].runState, 'RUN_STATE_RUNNING');
    assert.strictEqual(inspected.sessions[0].sidebar_title, '[Session] Live Renamed Topic');
    assert.strictEqual(inspected.sessions[0].project_id, 'proj-alpha');
    assert.ok(inspected.sessions[0].tags.includes('live'));

    // 5.1 Verify offline / customBrainPath does NOT invoke ConversationService
    const reqCountBeforeOffline = mock.requests.length;
    const offlineScanned = scanAgySessions(wsDir, path.join(fakeHome, '.gemini', 'antigravity', 'brain'), true, { env: onlineEnv });
    assert.strictEqual(offlineScanned.length, 1);
    assert.strictEqual(offlineScanned[0].runState, undefined);
    const offlineInspected = inspectAgySessions({ root: wsDir, brainPath: path.join(fakeHome, '.gemini', 'antigravity', 'brain'), env: onlineEnv });
    assert.strictEqual(offlineInspected.total, 1);
    assert.strictEqual(offlineInspected.sessions[0].runState, undefined);
    assert.strictEqual(mock.requests.length, reqCountBeforeOffline, 'customBrainPath must bypass ConversationService');

    const offlineFlagCli = await spawnAsync(
      process.execPath,
      [path.join(repoRoot, 'scripts', 'providers', 'get_agy_project_sessions.js'), wsDir, '--offline'],
      { env: onlineEnv }
    );
    assert.strictEqual(offlineFlagCli.code, 0);
    assert.strictEqual(mock.requests.length, reqCountBeforeOffline, '--offline must bypass ConversationService');

    // 6. Real CLI invocations of manage_agy_conversation.js + GOTCHA-002 mismatch guard
    const cliRename = await spawnAsync(
      process.execPath,
      [
        path.join(repoRoot, 'scripts', 'manage_agy_conversation.js'),
        'rename',
        '--id', convId,
        '--title', '[Session] CLI Renamed',
        '--workspace', wsDir,
        '--module', 'session_control'
      ],
      { env: onlineEnv }
    );
    assert.strictEqual(cliRename.code, 0, `cliRename failed: ${cliRename.stderr}`);
    const cliRenameJson = JSON.parse(cliRename.stdout);
    assert.strictEqual(cliRenameJson.ok, true);
    assert.strictEqual(cliRenameJson.conversation.sidebar_title, '[Session] CLI Renamed');

    const cliCrossSend = await spawnAsync(
      process.execPath,
      [
        path.join(repoRoot, 'scripts', 'manage_agy_conversation.js'),
        'cross-send',
        '--target-id', targetSessionId,
        '--message', 'CLI direct cross-send',
        '--title', 'CLI Ping'
      ],
      { env: pollutedEnv }
    );
    assert.strictEqual(cliCrossSend.code, 0, `cliCrossSend failed: ${cliCrossSend.stderr}`);
    const cliCrossJson = JSON.parse(cliCrossSend.stdout);
    assert.strictEqual(cliCrossJson.ok, true);
    assert.strictEqual(cliCrossJson.returned_conversation_id, targetSessionId);

    const mismatchAgentApiJs = path.join(tempDir, 'mock_mismatch_agentapi.js');
    fs.writeFileSync(
      mismatchAgentApiJs,
      'console.log(JSON.stringify({ response: { sendMessage: { conversationId: "wrong-id-999" } } }));',
      'utf8'
    );
    const mismatchRes = await manager.crossSendAction({
      targetId: targetSessionId,
      message: 'Should fail mismatch',
      agentApiPath: mismatchAgentApiJs,
      env: pollutedEnv
    });
    assert.strictEqual(mismatchRes.ok, false);
    assert.strictEqual(mismatchRes.code, 'CONVERSATION_ID_MISMATCH');

    console.log('test_agy_conversation_service.test.js PASSED!');
  } finally {
    mock.server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

runTests().catch(err => {
  console.error(err);
  process.exit(1);
});
