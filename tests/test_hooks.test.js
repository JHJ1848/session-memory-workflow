#!/usr/bin/env node
/**
 * Unit Tests for Antigravity Hooks (Node.js)
 * Covers:
 * 1. PreInvocation: inject_session_context.js (session_id, is_main, title, module_key, timestamps, memory_docs, todo)
 * 2. PreToolUse: enforce_allowlist.js (read-only tools, allowed write, directory write, denied write)
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');

const { processPayload: processInjectPayload, getSessionDetails } = require('../scripts/hooks/inject_session_context');
const { processPayload: processAllowlistPayload } = require('../scripts/hooks/enforce_allowlist');

function testHooks() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'test_hooks_js_'));
  try {
    const agentDir = path.join(tempDir, '.agents', 'task-loop');
    fs.mkdirSync(agentDir, { recursive: true });

    const sessionsData = {
      schema_version: 1,
      main_thread_id: 'main-thread-uuid-1234',
      sessions: [
        {
          session_id: 'main-thread-uuid-1234',
          title: '[主会话] 任务编排 & 治理中枢',
          is_main: true,
          created_at: '2026-08-21T08:54:04Z',
          last_active_at: '2026-08-25T02:02:46Z'
        },
        {
          session_id: 'hook-topic-uuid-5678',
          title: '[钩子专题] Hooks体系 & 状态拦截',
          summary: 'Google Antigravity 钩子体系与事件拦截',
          memory_docs: ['docs/memory/hook.md'],
          is_main: false,
          created_at: '2026-08-25T05:48:23Z',
          last_active_at: '2026-08-25T05:48:23Z'
        },
        {
          session_id: 'idle-topic-uuid-7777',
          title: '[空闲专题] 无阻塞任务专题',
          summary: '空闲专题协同测试',
          memory_docs: ['docs/memory/idle.md'],
          is_main: false,
          created_at: '2026-08-25T05:48:23Z',
          last_active_at: '2026-08-25T05:48:23Z'
        }
      ],
      modules: {
        hook: {
          session_id: 'hook-topic-uuid-5678',
          title: '[钩子专题] Hooks体系 & 状态拦截',
          memory_docs: ['docs/memory/hook.md']
        },
        idle_mod: {
          session_id: 'idle-topic-uuid-7777',
          title: '[空闲专题] 无阻塞任务专题',
          memory_docs: ['docs/memory/idle.md']
        }
      }
    };
    fs.writeFileSync(path.join(agentDir, 'sessions.json'), JSON.stringify(sessionsData, null, 2), 'utf8');

    const todoData = {
      items: [
        {
          id: 'TASK-HOOK-01',
          title: '开发并验证 Hooks 体系',
          assignee_thread_id: 'hook-topic-uuid-5678',
          status: 'in_progress',
          allowlist: ['docs/memory/hook.md', 'scripts/hooks/', 'contracts/rules.json']
        }
      ]
    };
    fs.writeFileSync(path.join(agentDir, 'todo.json'), JSON.stringify(todoData, null, 2), 'utf8');

    // ==========================================
    // 1. Test PreInvocation Context Injection & Metadata Matching
    // ==========================================
    console.log('Testing PreInvocation context injection and metadata matching...');

    // 1.1 Main session test
    const mainDetails = getSessionDetails('main-thread-uuid-1234', sessionsData);
    assert.strictEqual(mainDetails.is_main, true);
    assert.strictEqual(mainDetails.session_id, 'main-thread-uuid-1234');
    assert.strictEqual(mainDetails.title, '[主会话] 任务编排 & 治理中枢');

    const mainPayload = {
      conversationId: 'main-thread-uuid-1234',
      workspacePaths: [tempDir],
      invocationNum: 1,
      isTest: true
    };
    const mainRes = processInjectPayload(mainPayload);
    assert.ok(Array.isArray(mainRes.injectSteps), 'injectSteps must be an array');
    assert.strictEqual(mainRes.injectSteps.length, 1);
    const mainMsg = mainRes.injectSteps[0].ephemeralMessage;
    assert.ok(mainMsg.includes('身份: 主会话 (Main Thread) | 专题: [主会话] 任务编排 & 治理中枢'));
    assert.ok(mainMsg.includes('关联记忆: docs/MEMORY.md'));
    assert.ok(mainMsg.includes('session-memory-workflow'));
    assert.ok(mainMsg.includes('/run-workflow'));
    assert.ok(mainMsg.includes('/swarm'));
    assert.strictEqual(mainMsg.includes('Turn #'), false);
    assert.strictEqual(mainMsg.includes('专题集群态势:'), false);
    assert.strictEqual(mainMsg.includes('严禁主会话自身直接编辑模块业务代码'), false);
    assert.ok(mainMsg.length <= 350, `Main hook injection must stay <= 350 chars, got ${mainMsg.length}`);

    const mainResTurn15 = processInjectPayload({ ...mainPayload, invocationNum: 15 });
    assert.strictEqual(mainResTurn15.injectSteps[0].ephemeralMessage, mainMsg, 'Hook output must stay byte-identical across turns for KV Cache');

    // 1.2 Topic session test (with active task and memory docs)
    const topicDetails = getSessionDetails('hook-topic-uuid-5678', sessionsData);
    assert.strictEqual(topicDetails.is_main, false);
    assert.strictEqual(topicDetails.module_key, 'hook');
    assert.deepStrictEqual(topicDetails.memory_docs, ['docs/memory/hook.md']);
    assert.strictEqual(topicDetails.created_at, '2026-08-25T05:48:23Z');

    const topicPayload = {
      conversationId: 'hook-topic-uuid-5678',
      workspacePaths: [tempDir],
      invocationNum: 2,
      isTest: true
    };
    const topicRes = processInjectPayload(topicPayload);
    assert.strictEqual(topicRes.injectSteps.length, 1);
    const msg = topicRes.injectSteps[0].ephemeralMessage;
    assert.ok(msg.includes('会话 ID: hook-topic-uuid-5678'));
    assert.ok(msg.includes('身份: 专题会话 (Topic Session) | 模块: hook | 专题: [钩子专题] Hooks体系 & 状态拦截'));
    assert.ok(msg.includes('关联记忆: docs/memory/hook.md'));
    assert.ok(msg.includes('活跃任务 [TASK-HOOK-01]:'));
    assert.ok(msg.includes('Allowlist:'));
    assert.ok(msg.includes('send_message(recipient='));
    assert.strictEqual(msg.includes('Turn #'), false);
    assert.ok(msg.length <= 420, `Topic hook injection must stay <= 420 chars, got ${msg.length}`);

    // 1.2b Idle topic session (without blocking task) allows direct user assistance + optional send_message
    const idleTopicRes = processInjectPayload({
      conversationId: 'idle-topic-uuid-7777',
      workspacePaths: [tempDir],
      invocationNum: 1,
      isTest: true
    });
    assert.strictEqual(idleTopicRes.injectSteps.length, 1);
    const idleMsg = idleTopicRes.injectSteps[0].ephemeralMessage;
    assert.ok(idleMsg.includes('身份: 专题会话 (Topic Session)'));
    assert.ok(idleMsg.includes('无阻塞派单时可直接协助本领域'));
    assert.ok(idleMsg.includes('send_message(recipient='));
    assert.strictEqual(idleMsg.includes('严禁擅自修改业务代码'), false);

    // 1.3 Unregistered session fallback
    const unknownDetails = getSessionDetails('unknown-uuid-9999', sessionsData);
    assert.strictEqual(unknownDetails.is_unregistered, true);
    assert.strictEqual(unknownDetails.title, '未注册会话 (Unregistered Session)');

    const unknownPayload = {
      conversationId: 'unknown-uuid-9999',
      workspacePaths: [tempDir],
      invocationNum: 1,
      isTest: true
    };
    const unknownRes = processInjectPayload(unknownPayload);
    assert.strictEqual(unknownRes.injectSteps.length, 1);
    const unknownMsg = unknownRes.injectSteps[0].ephemeralMessage;
    assert.ok(unknownMsg.includes('unknown-uuid-9999'));
    assert.ok(unknownMsg.includes('身份: 未注册会话 (Unregistered)'));
    assert.ok(unknownMsg.includes('main-thread-uuid-1234'));
    assert.ok(unknownMsg.includes('/swarm'));
    assert.ok(unknownMsg.includes('/run-workflow'));
    assert.ok(unknownMsg.includes('/session-init'));
    assert.ok(unknownMsg.includes('session-memory-workflow'));
    assert.strictEqual(unknownMsg.includes('Turn #'), false);
    assert.strictEqual(unknownMsg.includes('严禁执行 /init'), false);
    assert.strictEqual(unknownMsg.includes('[Plugin: task-loop | 专题会话约束规则]'), false);

    // 1.4 Skip injection when workspace lacks .agents/task-loop registry
    const emptyWs = fs.mkdtempSync(path.join(os.tmpdir(), 'test_hooks_empty_'));
    try {
      const emptyRes = processInjectPayload({
        conversationId: 'any-uuid-0000',
        workspacePaths: [emptyWs],
        vendor: 'antigravity',
        isTest: true
      });
      assert.deepStrictEqual(emptyRes.injectSteps, [], 'Must skip injection when workspace has no task-loop registry');
    } finally {
      fs.rmSync(emptyWs, { recursive: true, force: true });
    }

    // ==========================================
    // 2. Test PreToolUse Allowlist Enforcement
    // ==========================================
    console.log('Testing PreToolUse Allowlist enforcement...');

    // 2.1 Read tool (view_file) -> Always allowed
    const readToolPayload = {
      conversationId: 'hook-topic-uuid-5678',
      workspacePaths: [tempDir],
      toolCall: {
        name: 'view_file',
        args: {
          AbsolutePath: path.join(tempDir, 'secret.env')
        }
      }
    };
    const readRes = processAllowlistPayload(readToolPayload);
    assert.strictEqual(readRes.decision, 'allow');

    // 2.2 Write tool within allowlist (docs/memory/hook.md) -> Allowed
    const writeAllowedPayload = {
      conversationId: 'hook-topic-uuid-5678',
      workspacePaths: [tempDir],
      toolCall: {
        name: 'replace_file_content',
        args: {
          TargetFile: path.join(tempDir, 'docs', 'memory', 'hook.md'),
          Instruction: 'update'
        }
      }
    };
    const writeAllowedRes = processAllowlistPayload(writeAllowedPayload);
    assert.strictEqual(writeAllowedRes.decision, 'allow');

    // 2.3 Write tool within directory allowlist (scripts/hooks/test.js) -> Allowed
    const writeDirAllowedPayload = {
      conversationId: 'hook-topic-uuid-5678',
      workspacePaths: [tempDir],
      toolCall: {
        name: 'write_to_file',
        args: {
          TargetFile: path.join(tempDir, 'scripts', 'hooks', 'test.js'),
          CodeContent: '// test'
        }
      }
    };
    const writeDirAllowedRes = processAllowlistPayload(writeDirAllowedPayload);
    assert.strictEqual(writeDirAllowedRes.decision, 'allow');

    // 2.4 Write tool OUTSIDE allowlist (src/auth/dangerous.js) -> Denied
    const writeDeniedPayload = {
      conversationId: 'hook-topic-uuid-5678',
      workspacePaths: [tempDir],
      toolCall: {
        name: 'write_to_file',
        args: {
          TargetFile: path.join(tempDir, 'src', 'auth', 'dangerous.js'),
          CodeContent: '// dangerous'
        }
      }
    };
    const writeDeniedRes = processAllowlistPayload(writeDeniedPayload);
    assert.strictEqual(writeDeniedRes.decision, 'deny');
    assert.ok(writeDeniedRes.reason.includes('不在当前任务白名单'));

    // 2.5 Security v2: Directory Prefix Collision Guard
    // Allowlist has 'scripts/hooks/'. 'scripts/hooks-evil/a.js' must NOT collide and must be denied!
    const collisionPrefixPayload1 = {
      conversationId: 'hook-topic-uuid-5678',
      workspacePaths: [tempDir],
      toolCall: {
        name: 'write_to_file',
        args: {
          TargetFile: path.join(tempDir, 'scripts', 'hooks-evil', 'hack.js'),
          CodeContent: '// hack'
        }
      }
    };
    const colRes1 = processAllowlistPayload(collisionPrefixPayload1);
    assert.strictEqual(colRes1.decision, 'deny', 'Prefix collision scripts/hooks-evil must be denied');

    // Allowlist has 'docs/memory/hook.md'. 'docs/memory/hook.md.bak' must be denied!
    const collisionPrefixPayload2 = {
      conversationId: 'hook-topic-uuid-5678',
      workspacePaths: [tempDir],
      toolCall: {
        name: 'write_to_file',
        args: {
          TargetFile: path.join(tempDir, 'contracts', 'rules.json.bak'),
          CodeContent: '// backup'
        }
      }
    };
    const colRes2 = processAllowlistPayload(collisionPrefixPayload2);
    assert.strictEqual(colRes2.decision, 'deny', 'Prefix collision contracts/rules.json.bak must be denied');

    // 2.6 Security v2: Path Traversal Guard
    // Traversal hopping out of allowlist into src/
    const traversalPayload = {
      conversationId: 'hook-topic-uuid-5678',
      workspacePaths: [tempDir],
      toolCall: {
        name: 'write_to_file',
        args: {
          TargetFile: path.join(tempDir, 'scripts', 'hooks', '..', '..', 'src', 'secret.js'),
          CodeContent: '// secret'
        }
      }
    };
    const travRes = processAllowlistPayload(traversalPayload);
    assert.strictEqual(travRes.decision, 'deny', 'Path traversal outside allowlist must be denied');

    // Safe traversal remaining inside allowlist
    const safeTravPayload = {
      conversationId: 'hook-topic-uuid-5678',
      workspacePaths: [tempDir],
      toolCall: {
        name: 'write_to_file',
        args: {
          TargetFile: path.join(tempDir, 'scripts', 'hooks', 'sub', '..', 'normalized.js'),
          CodeContent: '// ok'
        }
      }
    };
    const safeTravRes = processAllowlistPayload(safeTravPayload);
    assert.strictEqual(safeTravRes.decision, 'allow', 'Safe traversal inside allowlist must be allowed');

    // 2.7 Security v2: Mixed Slashes & Windows Drive Case Insensitivity
    const mixedTarget = process.platform === 'win32'
      ? tempDir.toUpperCase() + '/scripts\\hooks/mixed\\case.js'
      : tempDir + '/scripts//hooks///mixed/case.js';
    const mixedSlashPayload = {
      conversationId: 'hook-topic-uuid-5678',
      workspacePaths: [tempDir],
      toolCall: {
        name: 'write_to_file',
        args: {
          TargetFile: mixedTarget,
          CodeContent: '// mixed'
        }
      }
    };
    const mixedRes = processAllowlistPayload(mixedSlashPayload);
    assert.strictEqual(mixedRes.decision, 'allow', 'Mixed slashes and case variations must be allowed');

    // 2.8 Security v2: UNC Path Normalization
    const uncAllowedPayload = {
      conversationId: 'hook-topic-uuid-5678',
      workspacePaths: [tempDir],
      toolCall: {
        name: 'write_to_file',
        args: {
          TargetFile: '\\\\?\\' + path.join(tempDir, 'scripts', 'hooks', 'unc.js'),
          CodeContent: '// unc'
        }
      }
    };
    const uncAllowedRes = processAllowlistPayload(uncAllowedPayload);
    assert.strictEqual(uncAllowedRes.decision, 'allow', 'Allowed UNC path must be allowed');

    const uncDeniedPayload = {
      conversationId: 'hook-topic-uuid-5678',
      workspacePaths: [tempDir],
      toolCall: {
        name: 'write_to_file',
        args: {
          TargetFile: '\\\\?\\' + path.join(tempDir, 'src', 'unc_evil.js'),
          CodeContent: '// evil'
        }
      }
    };
    const uncDeniedRes = processAllowlistPayload(uncDeniedPayload);
    assert.strictEqual(uncDeniedRes.decision, 'deny', 'Disallowed UNC path must be denied');

    // 2.9 Security v2: Symlink / Junction Escape Guard
    const srcDir = path.join(tempDir, 'src');
    fs.mkdirSync(srcDir, { recursive: true });
    const hooksDir = path.join(tempDir, 'scripts', 'hooks');
    fs.mkdirSync(hooksDir, { recursive: true });

    let linkCreated = false;
    const linkPath = path.join(hooksDir, 'escape_link');
    try {
      if (process.platform === 'win32') {
        fs.symlinkSync(srcDir, linkPath, 'junction');
      } else {
        fs.symlinkSync(srcDir, linkPath);
      }
      linkCreated = true;
    } catch (_) {}

    if (linkCreated) {
      const symlinkEscapePayload = {
        conversationId: 'hook-topic-uuid-5678',
        workspacePaths: [tempDir],
        toolCall: {
          name: 'write_to_file',
          args: {
            TargetFile: path.join(linkPath, 'evil_payload.js'),
            CodeContent: '// escape'
          }
        }
      };
      const symlinkRes = processAllowlistPayload(symlinkEscapePayload);
      assert.strictEqual(symlinkRes.decision, 'deny', 'Symlink escaping into src/ must be denied');
      assert.ok(symlinkRes.reason.includes('不在当前任务白名单'));
    }

    // 2.10 Security v2: contracts/vendor-aliases.json Resolution
    const { VENDOR_ALIASES } = require('../scripts/hooks/enforce_allowlist');
    assert.strictEqual(VENDOR_ALIASES.agy, 'antigravity');
    assert.strictEqual(VENDOR_ALIASES['z-code'], 'zcode');
    assert.strictEqual(VENDOR_ALIASES['claude-code'], 'claude');
    assert.strictEqual(VENDOR_ALIASES.claudecode, 'claude');

    // 2.11 AGY 2.0 Runtime Envelope: hookEventName + real UUID + write_file / edit_file / mcp_agy-fast_fast_apply_edits
    const realMainUuid = '11111111-2222-4333-8444-555555555555';
    const realTopicUuid = '22222222-3333-4444-8555-666666666666';
    const agy2Sessions = JSON.parse(fs.readFileSync(path.join(agentDir, 'sessions.json'), 'utf8'));
    agy2Sessions.sessions.push({
      session_id: realTopicUuid,
      title: '[钩子专题] AGY 2.0',
      module_key: 'hook',
      memory_docs: ['docs/memory/hook.md'],
      is_main: false
    });
    fs.writeFileSync(path.join(agentDir, 'sessions.json'), JSON.stringify(agy2Sessions, null, 2), 'utf8');
    fs.writeFileSync(path.join(agentDir, 'todo.json'), JSON.stringify({
      items: [
        ...todoData.items,
        {
          id: 'TASK-AGY2-01',
          title: '验证 AGY 2.0 Hook',
          assignee_thread_id: realTopicUuid,
          status: 'in_progress',
          allowlist: ['docs/memory/hook.md', 'scripts/hooks/']
        }
      ]
    }, null, 2), 'utf8');

    const agy2PreInvRes = processInjectPayload({
      conversationId: realTopicUuid,
      workspacePaths: [tempDir],
      cwd: tempDir,
      hookEventName: 'PreInvocation',
      invocationNum: 1,
      isTest: true
    }, {}, ['node', 'inject_session_context.js']);
    assert.ok(Array.isArray(agy2PreInvRes.injectSteps) && agy2PreInvRes.injectSteps.length === 1, 'AGY 2.0 real UUID with hookEventName=PreInvocation must emit injectSteps');
    assert.ok(agy2PreInvRes.injectSteps[0].ephemeralMessage.includes(realTopicUuid));

    const agy2UnregRes = processInjectPayload({
      conversationId: realMainUuid,
      workspacePaths: [tempDir],
      cwd: tempDir,
      hookEventName: 'PreInvocation',
      invocationNum: 1,
      isTest: true
    }, {}, ['node', 'inject_session_context.js', '--vendor', 'antigravity']);
    assert.ok(Array.isArray(agy2UnregRes.injectSteps) && agy2UnregRes.injectSteps.length === 1, 'Unregistered AGY 2.0 UUID with --vendor antigravity must emit injectSteps');
    assert.ok(agy2UnregRes.injectSteps[0].ephemeralMessage.includes('未注册会话'));

    const agy2WriteDeny = processAllowlistPayload({
      conversationId: realTopicUuid,
      workspacePaths: [tempDir],
      cwd: tempDir,
      hookEventName: 'PreToolUse',
      toolCall: {
        name: 'write_file',
        args: { Path: path.join(tempDir, 'src', 'forbidden.js'), Content: '// x' }
      }
    }, {}, ['node', 'enforce_allowlist.js', '--vendor', 'antigravity']);
    assert.strictEqual(agy2WriteDeny.decision, 'deny');
    assert.strictEqual(agy2WriteDeny.hookSpecificOutput, undefined, 'AGY PreToolUse must return AGY schema, not hookSpecificOutput');

    const agy2EditAllow = processAllowlistPayload({
      conversationId: realTopicUuid,
      workspacePaths: [tempDir],
      cwd: tempDir,
      hookEventName: 'PreToolUse',
      toolCall: {
        name: 'edit_file',
        args: { Path: path.join(tempDir, 'scripts', 'hooks', 'ok.js'), Target: 'a', Replacement: 'b' }
      }
    }, {}, ['node', 'enforce_allowlist.js']);
    assert.strictEqual(agy2EditAllow.decision, 'allow');

    const agy2BatchDeny = processAllowlistPayload({
      conversationId: realTopicUuid,
      workspacePaths: [tempDir],
      cwd: tempDir,
      hookEventName: 'PreToolUse',
      toolCall: {
        name: 'mcp_agy-fast_fast_apply_edits',
        args: {
          cwd: tempDir,
          edits: [
            { path: 'scripts/hooks/ok.js' },
            { path: 'src/sneaky_out_of_allowlist.js' }
          ]
        }
      }
    }, {}, ['node', 'enforce_allowlist.js', '--vendor', 'antigravity']);
    assert.strictEqual(agy2BatchDeny.decision, 'deny');
    assert.ok(agy2BatchDeny.reason.includes('sneaky_out_of_allowlist.js'));

    const agy2BatchAllow = processAllowlistPayload({
      conversationId: realTopicUuid,
      workspacePaths: [tempDir],
      cwd: tempDir,
      hookEventName: 'PreToolUse',
      toolCall: {
        name: 'mcp_agy-fast_fast_apply_edits',
        args: {
          cwd: tempDir,
          edits: [
            { path: 'scripts/hooks/ok.js' },
            { path: 'docs/memory/hook.md' }
          ]
        }
      }
    }, {}, ['node', 'enforce_allowlist.js', '--vendor', 'antigravity']);
    assert.strictEqual(agy2BatchAllow.decision, 'allow');

    // 2.12 Coexistence & Active Task-Scoped Gate:
    // (a) Main session direct edit of business code -> Allowed in default mode; Denied under TASK_LOOP_STRICT_GATE=1
    const mainDirectPayload = {
      conversationId: 'main-thread-uuid-1234',
      workspacePaths: [tempDir],
      cwd: tempDir,
      hookEventName: 'PreToolUse',
      toolCall: {
        name: 'write_file',
        args: { Path: path.join(tempDir, 'src', 'main_direct.js'), Content: '// ok' }
      }
    };
    assert.strictEqual(
      processAllowlistPayload(mainDirectPayload, { TASK_LOOP_ALLOWLIST: '' }, ['node', 'enforce_allowlist.js', '--vendor', 'antigravity']).decision,
      'allow',
      'Main session direct business code edit must be allowed in default mode'
    );
    assert.strictEqual(
      processAllowlistPayload(mainDirectPayload, { TASK_LOOP_ALLOWLIST: '', TASK_LOOP_STRICT_GATE: '1' }, ['node', 'enforce_allowlist.js', '--vendor', 'antigravity']).decision,
      'deny',
      'Main session business code edit must be denied under TASK_LOOP_STRICT_GATE=1'
    );

    // (b) Unregistered /swarm, /run-workflow, invoke_subagent workers -> Allowed in default mode; Denied under TASK_LOOP_STRICT_GATE=1
    const swarmWorkerUuid = '33333333-4444-4555-8666-777777777777';
    for (const toolCall of [
      { name: 'write_file', args: { Path: path.join(tempDir, 'src', 'swarm_worker.js'), Content: '// swarm' } },
      { name: 'edit_file', args: { Path: path.join(tempDir, 'src', 'workflow_agent.js'), Target: 'a', Replacement: 'b' } },
      { name: 'mcp_agy-fast_fast_apply_edits', args: { cwd: tempDir, edits: [{ path: 'src/subagent_batch.js' }] } }
    ]) {
      const swarmRes = processAllowlistPayload({
        conversationId: swarmWorkerUuid,
        workspacePaths: [tempDir],
        cwd: tempDir,
        hookEventName: 'PreToolUse',
        toolCall
      }, { TASK_LOOP_ALLOWLIST: '' }, ['node', 'enforce_allowlist.js']);
      assert.strictEqual(swarmRes.decision, 'allow', `Unregistered worker ${toolCall.name} must be allowed in default mode`);

      const swarmStrictRes = processAllowlistPayload({
        conversationId: swarmWorkerUuid,
        workspacePaths: [tempDir],
        cwd: tempDir,
        hookEventName: 'PreToolUse',
        toolCall
      }, { TASK_LOOP_ALLOWLIST: '', TASK_LOOP_STRICT_GATE: '1' }, ['node', 'enforce_allowlist.js']);
      assert.strictEqual(swarmStrictRes.decision, 'deny', `Unregistered worker ${toolCall.name} must be denied under TASK_LOOP_STRICT_GATE=1`);
    }

    // (c) Idle topic session without active task -> Allowed in default mode; Denied under TASK_LOOP_STRICT_GATE=1
    const idleWritePayload = {
      conversationId: 'idle-topic-uuid-7777',
      workspacePaths: [tempDir],
      cwd: tempDir,
      hookEventName: 'PreToolUse',
      toolCall: { name: 'write_file', args: { Path: path.join(tempDir, 'src', 'idle_topic.js'), Content: '// idle' } }
    };
    assert.strictEqual(
      processAllowlistPayload(idleWritePayload, { TASK_LOOP_ALLOWLIST: '' }, ['node', 'enforce_allowlist.js', '--vendor', 'antigravity']).decision,
      'allow',
      'Idle topic without active allowlist task must be allowed in default mode'
    );
    assert.strictEqual(
      processAllowlistPayload(idleWritePayload, { TASK_LOOP_ALLOWLIST: '', TASK_LOOP_STRICT_GATE: '1' }, ['node', 'enforce_allowlist.js', '--vendor', 'antigravity']).decision,
      'deny',
      'Idle topic without allowlist must be denied under TASK_LOOP_STRICT_GATE=1'
    );

    // (d) Active task claimed via dispatch/*.json -> Enforces allowlist strictly on AGY 2.0 tools
    const dispatchDir = path.join(agentDir, 'dispatch');
    fs.mkdirSync(dispatchDir, { recursive: true });
    fs.writeFileSync(path.join(dispatchDir, 'run-dispatch-01.json'), JSON.stringify({
      task_id: 'TASK-DISPATCH-01',
      target_thread_id: 'idle-topic-uuid-7777',
      allowlist: ['scripts/dispatch_only/'],
      created_at: '2026-12-07T00:00:00Z'
    }, null, 2), 'utf8');

    assert.strictEqual(
      processAllowlistPayload({
        conversationId: 'idle-topic-uuid-7777',
        workspacePaths: [tempDir],
        cwd: tempDir,
        hookEventName: 'PreToolUse',
        toolCall: { name: 'write_file', args: { Path: path.join(tempDir, 'scripts', 'dispatch_only', 'ok.js'), Content: '// ok' } }
      }, { TASK_LOOP_ALLOWLIST: '' }, ['node', 'enforce_allowlist.js', '--vendor', 'antigravity']).decision,
      'allow'
    );
    const dispatchDeny = processAllowlistPayload({
      conversationId: 'idle-topic-uuid-7777',
      workspacePaths: [tempDir],
      cwd: tempDir,
      hookEventName: 'PreToolUse',
      toolCall: { name: 'edit_file', args: { Path: path.join(tempDir, 'src', 'out_of_dispatch.js'), Target: 'a', Replacement: 'b' } }
    }, { TASK_LOOP_ALLOWLIST: '' }, ['node', 'enforce_allowlist.js', '--vendor', 'antigravity']);
    assert.strictEqual(dispatchDeny.decision, 'deny');
    assert.ok(dispatchDeny.reason.includes('ALLOWLIST_EXPANSION_REQUEST'));

    // (e) Active task claimed via TASK_LOOP_ALLOWLIST on unregistered worker -> Enforces allowlist strictly
    const envAllowRes = processAllowlistPayload({
      conversationId: swarmWorkerUuid,
      workspacePaths: [tempDir],
      cwd: tempDir,
      hookEventName: 'PreToolUse',
      toolCall: { name: 'write_file', args: { Path: path.join(tempDir, 'scripts', 'hooks', 'scoped_worker.js'), Content: '// ok' } }
    }, { TASK_LOOP_ALLOWLIST: JSON.stringify(['scripts/hooks/']) }, ['node', 'enforce_allowlist.js', '--vendor', 'antigravity']);
    assert.strictEqual(envAllowRes.decision, 'allow');

    const envDenyRes = processAllowlistPayload({
      conversationId: swarmWorkerUuid,
      workspacePaths: [tempDir],
      cwd: tempDir,
      hookEventName: 'PreToolUse',
      toolCall: {
        name: 'mcp_agy-fast_fast_apply_edits',
        args: { cwd: tempDir, edits: [{ path: 'src/worker_oob.js' }] }
      }
    }, { TASK_LOOP_ALLOWLIST: JSON.stringify(['scripts/hooks/']) }, ['node', 'enforce_allowlist.js', '--vendor', 'antigravity']);
    assert.strictEqual(envDenyRes.decision, 'deny');
    assert.ok(envDenyRes.reason.includes('ALLOWLIST_EXPANSION_REQUEST'));

    console.log('All Node.js Hook Unit Tests PASSED!');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

testHooks();
