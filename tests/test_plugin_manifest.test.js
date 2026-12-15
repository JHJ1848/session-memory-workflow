const fs = require('fs');
const path = require('path');
const assert = require('assert');
const RELEASE_VERSION = '1.9.0';

function runPluginManifestTests() {
  const rootDir = path.resolve(__dirname, '..');
  
  // 1. Verify plugin.json
  const pluginJsonPath = path.join(rootDir, 'plugin.json');
  assert.strictEqual(fs.existsSync(pluginJsonPath), true, 'plugin.json must exist at root');
  const pluginData = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8'));
  assert.strictEqual(pluginData.name, 'session-memory-workflow', 'plugin name must be session-memory-workflow');
  assert.strictEqual(pluginData.version, RELEASE_VERSION, 'plugin version must match the release candidate');
  assert.ok(pluginData.capabilities, 'plugin must declare capabilities');

  // Root upgrade keeps task-loop@task-loop while the Codex-only experiment has a separate identity.
  for (const [relativePath, expectedName] of [
    ['.codex-plugin/plugin.json', 'session-memory-workflow'],
    ['.claude-plugin/plugin.json', 'session-memory-workflow'],
    ['.zcode-plugin/plugin.json', 'session-memory-workflow'],
    ['.codex-plugin/session-memory-workflow/plugin.json', 'session-memory-workflow'],
  ]) {
    const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
    assert.strictEqual(manifest.name, expectedName, `${relativePath} must retain its installation identity`);
    assert.strictEqual(manifest.version, RELEASE_VERSION, `${relativePath} must match the release candidate`);
  }
  for (const relativePath of [
    'marketplace.json',
    '.claude-plugin/marketplace.json',
    '.codex-plugin/session-memory-workflow/marketplace.json',
  ]) {
    const marketplace = JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
    assert.strictEqual(marketplace.metadata.version, RELEASE_VERSION, `${relativePath} must match the release candidate`);
    assert.strictEqual(marketplace.plugins.length, 1, `${relativePath} must expose one installation entry`);
    assert.strictEqual(marketplace.plugins[0].source, './', `${relativePath} must remain an in-place upgrade`);
  }
  const rootMarketplace = JSON.parse(fs.readFileSync(path.join(rootDir, 'marketplace.json'), 'utf8'));
  assert.strictEqual(rootMarketplace.name, 'session-memory-workflow');
  assert.strictEqual(rootMarketplace.plugins[0].name, 'session-memory-workflow');
  
  const codexManifestPath = path.join(rootDir, '.codex-plugin', 'plugin.json');
  assert.strictEqual(fs.existsSync(codexManifestPath), true, '.codex-plugin/plugin.json must exist');
  const codexManifest = JSON.parse(fs.readFileSync(codexManifestPath, 'utf8'));
  assert.deepStrictEqual(codexManifest, JSON.parse(fs.readFileSync(path.join(rootDir, '.codex-plugin/session-memory-workflow/plugin.json'), 'utf8')));
  assert.strictEqual(codexManifest.author.name, codexManifest.interface.developerName);
  for (const key of ['logo', 'composerIcon']) {
    assert.ok(fs.statSync(path.join(rootDir, codexManifest.interface[key])).isFile());
  }
  assert.ok(!('hooks' in codexManifest));
  // 3. Verify rules
  const rulesPath = path.join(rootDir, 'rules', 'task-loop-governance.md');
  assert.strictEqual(fs.existsSync(rulesPath), true, 'rules/task-loop-governance.md must exist');

  // 4. Verify 8 integrated skills (legacy workflow/task-loop/create-task and hook must not exist)
  const expectedSkills = [
    'session-memory-workflow',
    'session-control',
    'session-init',
    'new-session',
    'rebuild-session',
    'memory-get',
    'memory-put',
    'memory-init',
  ];
  assert.deepStrictEqual(
    pluginData.capabilities.skills,
    expectedSkills.map((skillName) => `skills/${skillName}`),
    'plugin.json capabilities.skills must declare the exact 8 integrated skills',
  );
  const active = fs.readdirSync(path.join(rootDir, 'skills')).filter(name =>
    fs.existsSync(path.join(rootDir, 'skills', name, 'SKILL.md')));
  assert.deepStrictEqual(active.sort(), [...expectedSkills].sort());
  for (const skillName of expectedSkills) {
    const skillPath = path.join(rootDir, 'skills', skillName, 'SKILL.md');
    assert.strictEqual(fs.existsSync(skillPath), true, `skills/${skillName}/SKILL.md must exist`);
    const content = fs.readFileSync(skillPath, 'utf8');
    const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    assert.ok(fmMatch, `skills/${skillName}/SKILL.md must have valid YAML frontmatter`);
    assert.ok(new RegExp(`^name:\\s*['"]?${skillName}['"]?\\s*$`, 'm').test(fmMatch[1]), `skills/${skillName}/SKILL.md name must match directory`);
    assert.ok(/^description:\s*\S+/m.test(fmMatch[1]), `skills/${skillName}/SKILL.md must declare non-empty description`);
  }
  const mergedEntryPath = path.join(rootDir, 'skills', 'session-memory-workflow', 'SKILL.md');
  assert.ok(Buffer.byteLength(fs.readFileSync(mergedEntryPath, 'utf8'), 'utf8') <= 2048, 'skills/session-memory-workflow/SKILL.md must fit within 2048 UTF-8 bytes');
  assert.strictEqual(
    fs.existsSync(path.join(rootDir, 'skills', 'session-memory-workflow', 'references', 'dispatch-runtime.md')),
    true,
    'skills/session-memory-workflow/references/dispatch-runtime.md must exist',
  );
  for (const retiredSkill of ['hook', 'workflow', 'task-loop', 'create-task']) {
    assert.strictEqual(
      fs.existsSync(path.join(rootDir, 'skills', retiredSkill)),
      false,
      `skills/${retiredSkill} must NOT exist as an exposed skill`,
    );
  }

  // 5. Verify ZCode plugin layer (ZCode branch adaptation)
  const zcodeManifestPath = path.join(rootDir, '.zcode-plugin', 'plugin.json');
  assert.strictEqual(fs.existsSync(zcodeManifestPath), true, '.zcode-plugin/plugin.json must exist');
  const zcodeManifest = JSON.parse(fs.readFileSync(zcodeManifestPath, 'utf8'));
  assert.ok(/^[a-z0-9][a-z0-9._-]{0,127}$/.test(zcodeManifest.name), '.zcode-plugin name must satisfy the ZCode manifest regex');
  assert.strictEqual(zcodeManifest.name, 'session-memory-workflow');
  assert.ok(zcodeManifest.skills, '.zcode-plugin must declare skills component');

  assert.ok(!zcodeManifest.hooks);
  console.log('Node.js Plugin Manifest & 8 Integrated Skills Tests PASSED!');
}

runPluginManifestTests();
