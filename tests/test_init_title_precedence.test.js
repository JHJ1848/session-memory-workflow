/**
 * [Test Suite] tests/test_init_title_precedence.test.js
 * 
 * 验证 /init 流程中终态标题解析四级优先级与 [00~100]-[xxx] 序列命名规范:
 * Priority 1 (跨分区继承): 优先检查同工程 sessions.json 中其他 vendor 分区对同一 module_key 已确立的高置信度成熟 title (已是干净 [NN]-[xxx] 直接继承，否则规范化并分配序号)
 * Priority 2 (记忆文档 H1): 若无既有跨分区成熟命名，使用 doc.title (清洗 [受控记忆] 并规范化为 [NN]-[xxx])
 * Priority 3 (启发式语义推断): 若无标题，结合该模块职责/Tags/预置表推断标准格式 (如 [01]-[Blender])
 * Priority 4 (兜底模板): 最后降级为 [NN]-[${moduleKey}]
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const {
  resolveOptimalTopicTitle,
  isGenericTemplate,
  normalizeH1Title,
  formatSequence,
  allocateSequence,
  initTaskLoop
} = require('../scripts/init_task_loop');

function runTitlePrecedenceTests() {
  console.log('=== Running tests/test_init_title_precedence.test.js ===');

  // ---------------------------------------------------------------------------
  // 1. 辅助函数测试: formatSequence, isGenericTemplate & normalizeH1Title
  // ---------------------------------------------------------------------------
  console.log('- Testing formatSequence...');
  assert.strictEqual(formatSequence(0), '00');
  assert.strictEqual(formatSequence(1), '01');
  assert.strictEqual(formatSequence(9), '09');
  assert.strictEqual(formatSequence(10), '10');
  assert.strictEqual(formatSequence(99), '99');
  assert.strictEqual(formatSequence(100), '100');

  console.log('- Testing isGenericTemplate...');
  assert.strictEqual(isGenericTemplate('[hook专题] 核心功能维护 & 记忆沉淀', 'hook'), true);
  assert.strictEqual(isGenericTemplate('[hook专题]', 'hook'), true);
  assert.strictEqual(isGenericTemplate('[hook]', 'hook'), true);
  assert.strictEqual(isGenericTemplate('hook', 'hook'), true);
  assert.strictEqual(isGenericTemplate('[业务专题] 通用开发', 'any'), true);
  assert.strictEqual(isGenericTemplate('', 'hook'), true);
  assert.strictEqual(isGenericTemplate(null, 'hook'), true);

  // 规范新格式与成熟标题必须判定为 false
  assert.strictEqual(isGenericTemplate('[00]-[主会话]', 'main'), false);
  assert.strictEqual(isGenericTemplate('[01]-[钩子专题]', 'hook'), false);
  assert.strictEqual(isGenericTemplate('[02]-[Blender]', 'blender'), false);
  assert.strictEqual(isGenericTemplate('[03]-[unknown_xyz]', 'unknown_xyz'), false);
  assert.strictEqual(isGenericTemplate('[Application] 场景搭建交互 & 应用系统开发', 'application'), false);
  assert.strictEqual(isGenericTemplate('[Session] SDK & Scripting', 'session_control'), false);

  console.log('- Testing normalizeH1Title...');
  // 清洗 [受控记忆] 并去掉 & 副标题，生成 [NN]-[xxx]
  assert.strictEqual(
    normalizeH1Title('[受控记忆] [钩子专题] 生命周期 & 安全门禁', 'hook'),
    '[01]-[钩子专题]'
  );
  assert.strictEqual(
    normalizeH1Title('# [受控记忆文档] [Session] SDK & Scripting', 'session_control'),
    '[01]-[Session]'
  );
  // 已有合法 [NN]-[xxx] 直接保留
  assert.strictEqual(
    normalizeH1Title('[02]-[Blender]', 'blender'),
    '[02]-[Blender]'
  );
  assert.strictEqual(
    normalizeH1Title('# [受控记忆] [03]-[钩子专题]', 'hook'),
    '[03]-[钩子专题]'
  );
  // 显式指定 sequence
  assert.strictEqual(
    normalizeH1Title('[钩子专题] 生命周期 & 安全门禁', 'hook', { sequence: 5 }),
    '[05]-[钩子专题]'
  );
  assert.strictEqual(
    normalizeH1Title('[03]-[钩子专题]', 'hook', { sequence: 100 }),
    '[100]-[钩子专题]'
  );
  // 无方括号但含 & 或 moduleKey 前缀时提取标准域标签
  assert.strictEqual(
    normalizeH1Title('场景搭建交互 & 应用系统开发', 'application'),
    '[01]-[Application]'
  );
  assert.strictEqual(
    normalizeH1Title('application: 场景搭建交互 & 应用系统开发', 'application'),
    '[01]-[Application]'
  );

  // ---------------------------------------------------------------------------
  // 2. 隔离临时环境准备
  // ---------------------------------------------------------------------------
  const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'task_loop_title_test_'));
  const taskLoopDir = path.join(tmpWs, '.agents', 'task-loop');
  const memoryDir = path.join(tmpWs, 'docs', 'memory');
  fs.mkdirSync(taskLoopDir, { recursive: true });
  fs.mkdirSync(memoryDir, { recursive: true });

  try {
    // -------------------------------------------------------------------------
    // 3. Priority 1 (跨分区继承测试)
    // -------------------------------------------------------------------------
    console.log('- Testing Priority 1: Cross-vendor partition inheritance...');
    // 在同工程 sessions.json 中写入 codex 分区标题 (旧成熟格式 + 新格式)
    const multiVendorSessions = {
      schema_version: 5,
      revision: 1,
      vendors: {
        codex: {
          vendor: 'codex',
          main_thread_id: 'thread_codex_main',
          modules: {
            application: {
              session_id: 'thread_app_001',
              vendor: 'codex',
              title: '[Application] 场景搭建交互 & 应用系统开发'
            },
            clean_mod: {
              session_id: 'thread_clean_004',
              vendor: 'codex',
              title: '[04]-[CleanMod]'
            }
          }
        },
        antigravity: {
          vendor: 'antigravity',
          main_thread_id: 'sess_agy_main',
          modules: {}
        }
      }
    };
    fs.writeFileSync(
      path.join(taskLoopDir, 'sessions.json'),
      JSON.stringify(multiVendorSessions, null, 2),
      'utf8'
    );

    const docApp = { module_key: 'application' };
    const p1Title = resolveOptimalTopicTitle(docApp, {}, null, 'antigravity', tmpWs);
    assert.strictEqual(
      p1Title,
      '[01]-[Application]',
      'Priority 1: 跨分区旧格式应规范化并分配序号产出 [NN]-[xxx]'
    );

    const docClean = { module_key: 'clean_mod' };
    const p1CleanTitle = resolveOptimalTopicTitle(docClean, {}, null, 'antigravity', tmpWs);
    assert.strictEqual(
      p1CleanTitle,
      '[04]-[CleanMod]',
      'Priority 1: 跨分区已是干净 [NN]-[xxx] 时直接继承'
    );

    // -------------------------------------------------------------------------
    // 4. Priority 2 (记忆文档 H1 提取与规范化清洗测试)
    // -------------------------------------------------------------------------
    console.log('- Testing Priority 2: Memory doc H1 extraction & normalization...');
    fs.writeFileSync(
      path.join(memoryDir, 'custom_mod.md'),
      '# [受控记忆] [自定义专题] 复杂流转 & 异常防护\n\n受控记忆正文...',
      'utf8'
    );
    const docCustom = {
      module_key: 'custom_mod',
      relative_path: 'docs/memory/custom_mod.md',
      absolute_path: path.join(memoryDir, 'custom_mod.md')
    };
    const p2Title = resolveOptimalTopicTitle(docCustom, {}, null, 'antigravity', tmpWs);
    assert.strictEqual(
      p2Title,
      '[01]-[自定义专题]',
      'Priority 2: 必须正确从 H1 提取简洁域标签并分配序列号'
    );

    // -------------------------------------------------------------------------
    // 5. Priority 3 (启发式语义推断测试)
    // -------------------------------------------------------------------------
    console.log('- Testing Priority 3: Semantic heuristic preset & tags inference...');
    const existingWith01 = {
      hook: { session_id: 's1', title: '[01]-[钩子专题]' }
    };
    const docBlender = {
      module_key: 'blender',
      title: '[blender专题] 核心功能维护 & 记忆沉淀' // 死模板必须被忽略
    };
    const p3TitlePreset = resolveOptimalTopicTitle(docBlender, existingWith01, null, 'antigravity', tmpWs);
    assert.strictEqual(
      p3TitlePreset,
      '[02]-[Blender]',
      'Priority 3: 命中语义预置表时应跳过已占用序号并推导为 [02]-[Blender]'
    );

    const docTagged = {
      module_key: 'renderer',
      tags: ['renderer', '着色器编译', '几何光栅化']
    };
    const p3TitleTagged = resolveOptimalTopicTitle(docTagged, {}, null, 'antigravity', tmpWs);
    assert.strictEqual(
      p3TitleTagged,
      '[01]-[Renderer]',
      'Priority 3: 应根据 tags 推导简洁标准结构 [NN]-[xxx]'
    );

    // -------------------------------------------------------------------------
    // 6. Priority 4 (兜底模板降级测试)
    // -------------------------------------------------------------------------
    console.log('- Testing Priority 4: Fallback generic template & sticky sequence...');
    const existingWith0102 = {
      hook: { session_id: 's1', title: '[01]-[钩子专题]' },
      blender: { session_id: 's2', title: '[02]-[Blender]' },
      sticky_mod: { session_id: 's5', title: '[05]-[StickyMod]' }
    };
    const docUnknown = {
      module_key: 'unknown_xyz'
    };
    const p4Title = resolveOptimalTopicTitle(docUnknown, existingWith0102, null, 'antigravity', tmpWs);
    assert.strictEqual(
      p4Title,
      '[03]-[unknown_xyz]',
      'Priority 4: 无任何线索时分配最小未占用序号并降级为 [NN]-[moduleKey]'
    );

    assert.strictEqual(
      allocateSequence('sticky_mod', existingWith0102),
      5,
      '已绑定且符合新格式的模块必须粘性保留原序号'
    );
    assert.strictEqual(
      allocateSequence('sticky_mod', existingWith0102, { sequence: 99 }),
      99,
      '显式传入 options.sequence 时优先使用'
    );

    // -------------------------------------------------------------------------
    // 7. initTaskLoop 端到端物理创建 title、序列递增与可选标题同步验证
    // -------------------------------------------------------------------------
    console.log('- Testing End-to-End initTaskLoop mock spawn title & sequence...');
    const capturedSpawns = [];
    const mockSpawn = (title, prompt, wsRoot, opt) => {
      capturedSpawns.push({ title, prompt, opt });
      return {
        status: 'CREATED',
        vendor: opt.vendor || 'antigravity',
        id: `mock_sess_${opt.role || 'topic'}_${capturedSpawns.length}`,
        id_kind: 'conversationId',
        resumable: true,
        physical_session: true,
        title
      };
    };

    const e2eWs = fs.mkdtempSync(path.join(os.tmpdir(), 'task_loop_e2e_title_'));
    const e2eMemDir = path.join(e2eWs, 'docs', 'memory');
    fs.mkdirSync(e2eMemDir, { recursive: true });
    fs.writeFileSync(
      path.join(e2eMemDir, 'blender.md'),
      '# [受控记忆] [Blender] 模型创建编辑 & 场景检查\n\n正文',
      'utf8'
    );
    fs.writeFileSync(
      path.join(e2eMemDir, 'unknown_xyz.md'),
      '# unknown_xyz\n\n正文',
      'utf8'
    );

    const syncedCalls = [];
    const mockConvSvc = {
      updateConversation: (id, patch) => {
        syncedCalls.push({ id, patch });
      }
    };

    const e2eRes = initTaskLoop({
      wsRoot: e2eWs,
      vendor: 'antigravity',
      mainSessionId: 'agy-main-001',
      dryRun: false,
      forceMain: true,
      createMissing: true,
      spawnConversation: mockSpawn,
      syncTitles: true,
      conversationService: mockConvSvc
    });

    const blenderSpawn = capturedSpawns.find(s => s.title.includes('Blender'));
    const unknownSpawn = capturedSpawns.find(s => s.title.includes('unknown_xyz'));
    assert.ok(blenderSpawn, 'E2E: 必须触发 Blender 专题物理创建');
    assert.ok(unknownSpawn, 'E2E: 必须触发 unknown_xyz 专题物理创建');
    assert.strictEqual(blenderSpawn.title, '[01]-[Blender]');
    assert.strictEqual(unknownSpawn.title, '[02]-[unknown_xyz]');

    const saved = JSON.parse(fs.readFileSync(e2eRes.storage_files.sessions_json, 'utf8'));
    assert.strictEqual(saved.vendors.antigravity.modules.main.title, '[00]-[主会话]');
    assert.strictEqual(saved.vendors.antigravity.modules.blender.title, '[01]-[Blender]');
    assert.strictEqual(saved.vendors.antigravity.modules.unknown_xyz.title, '[02]-[unknown_xyz]');
    assert.strictEqual(syncedCalls.length, 3, '开启 syncTitles 时应同步所有已绑定会话标题');
    assert.ok(syncedCalls.some(c => c.id === 'agy-main-001' && c.patch.title === '[00]-[主会话]'));

    // 未提供 conversationService 时也必须零依赖静默跳过
    initTaskLoop({
      wsRoot: e2eWs,
      vendor: 'antigravity',
      mainSessionId: 'agy-main-001',
      dryRun: false,
      forceMain: true,
      syncTitles: true
    });

    fs.rmSync(e2eWs, { recursive: true, force: true });

    console.log('ALL Title Precedence Tests PASSED SUCCESSFULLY!');
  } finally {
    fs.rmSync(tmpWs, { recursive: true, force: true });
  }
}

if (require.main === module) {
  runTitlePrecedenceTests();
}

module.exports = { runTitlePrecedenceTests };
