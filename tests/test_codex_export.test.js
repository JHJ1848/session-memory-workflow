const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const exporter = require('../scripts/export_codex_plugin');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');

function test(name, run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-export-'));
  try { run({root}); } finally { require('../skills/project-memory/scripts/runtime/filesystem').removeOwnedDirectory(os.tmpdir(),root); }
}
test('source check and formal export report the same candidate skill summary', f => {
  const source = exporter.validateSource(ROOT);
  const exported = exporter.exportCandidate(ROOT, path.join(f.root, '移动 插件'));
  assert.deepStrictEqual(exported.skill_summary, source.skill_summary);
  const out = path.join(f.root, '移动 插件');
  for (const file of ['SMW-Update.cmd', 'update_plugin.py', 'install_agy_plugin.js', 'legacy_skill_hashes.json'])
    assert.ok(fs.existsSync(path.join(out, 'scripts', file)), file);
  assert.match(execFileSync(process.execPath, [path.join(out, 'scripts/update_plugin.js'), '--help'],
    {encoding:'utf8'}), /--update/);
  for (const item of ['hooks.json','hooks','scripts/hooks','templates/prompt_templates.json']) {
    assert.ok(!fs.existsSync(path.join(out, item)), item);
  }
  fs.writeFileSync(path.join(out, 'hooks.json'), '{}');
  assert.throws(() => exporter.assertManualOnly(out), /Unexpected lifecycle/);
  assert.strictEqual(source.skill_summary.count, 8);
  assert.strictEqual(source.skill_summary.entry_utf8.budget_per_skill_bytes, 2048);
  assert.ok(source.skill_summary.entry_utf8.total_bytes >= source.skill_summary.description_utf8.total_bytes);
});
test('explicit roots survive relocation and a different working project', f => {
  const plugin = path.join(f.root, '插件 副本');
  exporter.exportCandidate(ROOT, plugin);
  const projects = ['甲方 项目', '乙方 项目'].map(name => path.join(f.root, name));
  const cli = path.join(plugin, 'skills/project-memory/scripts/project-memory.js');
  const run = (cwd, ...args) => execFileSync(process.execPath, args, { cwd, encoding: 'utf8' });
  for (const project of projects) {
    fs.mkdirSync(project);
    run(f.root, cli, 'init', '--project-root', project, '--product', path.basename(project));
    const overview = JSON.parse(run(f.root, path.join(plugin, 'scripts/directions.js'),
      'list', '--vendor', 'codex', '--workspace', project, '--overview'));
    assert.equal(overview.product.summary, path.basename(project));
    assert.equal(overview.modules, 0);
    const report = JSON.parse(run(f.root, path.join(plugin, 'scripts/activity.js'), 'report', '--workspace', project, '--json'));
    assert.ok(!('enabled' in report));
    assert.equal(report.total.accepted, 0);
    assert.match(run(f.root, path.join(plugin, 'scripts/longmemeval.js'), '--help'), /--top-k/);
    run(f.root, cli, 'provision', '--project-root', project, '--module-key', 'test', '--title', path.basename(project));
  }
  const relocated = path.join(f.root, '新设备');
  fs.mkdirSync(relocated);
  for (const item of ['AGENTS.md', 'docs']) {
    fs.cpSync(path.join(projects[0], item), path.join(relocated, item), {recursive:true, filter: () => true});
  }
  const tree = run(projects[1], cli, 'get', '--project-root', relocated, '--tree', '--query', '项目');
  assert.match(tree, /甲方 项目/);
  assert.doesNotMatch(tree, /乙方 项目/);
  assert.ok(!fs.existsSync(path.join(relocated, '.agents')));
});
test('candidate skill checks reject missing entries and unpackaged local references', f => {
  const root = path.join(f.root, 'skill-check');
  const skillPath = path.join(root, 'skills', 'demo');
  fs.mkdirSync(skillPath, { recursive: true });
  const sourceDirs = ['skills/demo'];
  const validate = () => exporter.validateSkillEntrypoints(
    root,
    exporter.buildPackageInventory(root, sourceDirs, [], []),
    sourceDirs,
  );
  assert.throws(validate, /缺少必需文件/);
  fs.writeFileSync(
    path.join(skillPath, 'SKILL.md'),
    '---\nname: demo\ndescription: local link check\n---\n[missing](../../outside.md)\n',
    'utf8',
  );
  fs.writeFileSync(path.join(root, 'outside.md'), '# not packaged\n', 'utf8');
  assert.throws(validate, /未打包的本地资源/);
});
test('oversized but valid Skill entry remains exportable with an advisory', f => {
  const root = path.join(f.root, 'skill-budget');
  const skillPath = path.join(root, 'skills', 'demo');
  fs.mkdirSync(skillPath, { recursive: true });
  fs.mkdirSync(path.join(skillPath, 'empty'), { recursive: true });
  const sourceDirs = ['skills/demo'];
  fs.writeFileSync(path.join(skillPath, 'resource (v1).md'), '# Resource\n', 'utf8');
  fs.writeFileSync(
    path.join(skillPath, 'SKILL.md'),
    `---\nname: demo\ndescription: ${'x'.repeat(2049)}\n---\n# Demo\n[remote](https://example.test) [section](#demo) [local](<resource (v1).md>) [root](../..) [empty](empty/) \`[example](not-packaged.md)\`\n`,
    'utf8',
  );
  const summary = exporter.validateSkillEntrypoints(
    root,
    exporter.buildPackageInventory(root, sourceDirs, [], []),
    sourceDirs,
  );
  assert.strictEqual(summary.entry_utf8.over_budget_entries.length, 1);
  assert.ok(summary.entry_utf8.advisory);
  assert.strictEqual(summary.description_utf8.max_bytes, 2049);
});
