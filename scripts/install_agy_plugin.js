#!/usr/bin/env node
// Stage and validate before swapping. Only exact legacy snapshots may be retired.
const fs = require('fs');
const path = require('path');
const os = require('os');

const COPY_DIRS = [
  'skills', 'rules', 'scripts', 'templates', 'references',
  'config', 'contracts', 'assets', '.claude-plugin'
];
const COPY_FILES = ['plugin.json', 'marketplace.json', 'SKILL.md', 'README.md', 'LICENSE'];
const REQUIRED_SKILLS = [
  'session-memory-workflow', 'session-control', 'subagent', 'session-init',
  'new-session', 'rebuild-session',
  'memory-get', 'memory-put', 'memory-init'
];

const JUNK_ENTRY_NAMES = new Set(['__pycache__', '.idea', '.DS_Store', 'tests']);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function resolveSourceRoot(sourceRoot) {
  const root = path.resolve(sourceRoot || path.join(__dirname, '..'));
  const manifestPath = path.join(root, 'plugin.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`未找到 ${manifestPath} ：请确认在 task-loop 仓库根目录下执行。`);
  }
  const manifest = readJson(manifestPath);
  if (!manifest.name) {
    throw new Error(`plugin.json 缺少 name 字段`);
  }
  return { root, manifest };
}

function resolveDestRoot(destRoot, pluginName) {
  const configPluginsDir = path.join(os.homedir(), '.gemini', 'config', 'plugins');
  const base = destRoot ? path.resolve(destRoot) : configPluginsDir;
  return path.join(base, pluginName);
}

function assertNoOverlap(sourceRoot, destRoot) {
  const norm = p => path.resolve(p).replace(/[\\/]+$/, '');
  const s = norm(sourceRoot);
  const d = norm(destRoot);
  if (s === d) {
    throw new Error(`目标目录与源仓库相同 (${s}) ，拒绝安装。`);
  }
  if (d.startsWith(s + path.sep) || s.startsWith(d + path.sep)) {
    throw new Error(`目标目录 (${d}) 与源仓库 (${s}) 存在包含关系，拒绝安装以免自吞。`);
  }
}

function validateInstalledPlugin(dest, expectedName = 'session-memory-workflow', source = false) {
  const issues = [];
  
  // 1. 验证 manifest
  const manifestPath = path.join(dest, 'plugin.json');
  if (!fs.existsSync(manifestPath)) {
    issues.push('缺失 plugin.json');
  } else {
    try {
      const manifest = readJson(manifestPath);
      if (manifest.name !== expectedName) issues.push(`plugin.json name 异常: ${manifest.name} (预期 ${expectedName})`);
    } catch (e) {
      issues.push(`plugin.json 语法损坏: ${e.message}`);
    }
  }

  for (const file of ['hooks', 'hooks.json', 'scripts/hooks', 'templates/prompt_templates.json']) {
    if (fs.existsSync(path.join(dest, file))) issues.push('禁止自动执行组件 ' + file);
  }

  // 3. 验证 AGY 专属及通用入口
  for (const skill of REQUIRED_SKILLS) {
    if (source && skill === 'subagent') {
      for (const file of ['entry.md', 'workflow.svg']) {
        if (!fs.existsSync(path.join(dest, 'templates', 'agy-subagent', file)))
          issues.push('缺失 AGY 子代理模板 ' + file);
      }
      continue;
    }
    const skillMd = path.join(dest, 'skills', skill, 'SKILL.md');
    if (!fs.existsSync(skillMd)) {
      issues.push(`缺失 skills/${skill}/SKILL.md`);
    }
  }

  return {
    valid: issues.length === 0,
    issues
  };
}

const crypto = require('crypto');
const NAME = 'session-memory-workflow';
const MARK = '.smw-sha256';

function digest(dir) {
  const hash = crypto.createHash('sha256');
  function walk(base) {
    for (const name of fs.readdirSync(base).sort()) {
      if (name === '__pycache__' || name.endsWith('.pyc')) continue;
      if (base === dir && name === MARK) continue;
      const file = path.join(base, name);
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) throw Error('拒绝链接: ' + file);
      if (stat.isDirectory()) walk(file);
      else {
        const bytes = fs.readFileSync(file);
        const data = bytes.includes(0) ? bytes : Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'));
        hash.update(JSON.stringify([path.relative(dir, file).split(path.sep).join('/'), data.length])).update(data);
      }
    }
  }
  if (fs.lstatSync(dir).isSymbolicLink()) throw Error('拒绝链接: ' + dir);
  walk(dir);
  return hash.digest('hex');
}

function detectLegacyDeadlocks() {
  const known = require('./legacy_skill_hashes.json');
  const found = [];
  for (const base of ['.gemini/skills', '.gemini/config/skills', '.agents/skills']) {
    for (const [name, hashes] of Object.entries(known)) {
      const dir = path.join(os.homedir(), base, name);
      if (!fs.existsSync(dir)) continue;
      let managed = false;
      try {
        managed = fs.realpathSync(dir).toLowerCase() === dir.toLowerCase() && hashes.includes(digest(dir));
      } catch {}
      found.push({ path: dir, managed });
    }
  }
  return found;
}

function snapshot(root, stage) {
  fs.mkdirSync(stage);
  for (const name of [...COPY_DIRS, ...COPY_FILES]) {
    const source = path.join(root, name);
    if (!fs.existsSync(source)) continue;
    fs.cpSync(source, path.join(stage, name), {
      recursive: true,
      filter: file => !JUNK_ENTRY_NAMES.has(path.basename(file)) && !file.endsWith('.pyc')
    });
  }
  const template = path.join(root, 'templates', 'agy-subagent');
  const skill = path.join(stage, 'skills', 'subagent');
  fs.mkdirSync(path.join(skill, 'assets'), {recursive:true});
  fs.copyFileSync(path.join(template, 'entry.md'), path.join(skill, 'SKILL.md'));
  fs.copyFileSync(path.join(template, 'workflow.svg'), path.join(skill, 'assets', 'workflow.svg'));
  const manifestPath = path.join(stage, 'plugin.json');
  const manifest = readJson(manifestPath);
  manifest.capabilities.skills = [...new Set([...manifest.capabilities.skills, 'skills/subagent'])];
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  const validation = validateInstalledPlugin(stage, NAME);
  if (!validation.valid) throw Error(validation.issues.join(', '));
  const hash = digest(stage);
  fs.writeFileSync(path.join(stage, MARK), hash);
  return hash;
}

function listFiles(root, prefix = '') {
  return fs.readdirSync(path.join(root, prefix), {withFileTypes:true}).flatMap(entry => {
    const name = path.join(prefix, entry.name);
    return entry.isDirectory() ? listFiles(root, name) : [name];
  });
}

// Some Windows Node builds silently leave a recursive rmSync target in place
// when its path contains non-ASCII characters. Only discard the staged copy.
function discardCandidate(run) {
  const base = fs.realpathSync(run);
  function discard(dir) {
    if (fs.lstatSync(dir).isSymbolicLink() || !fs.realpathSync(dir).startsWith(base + path.sep)) {
      throw Error('拒绝清理非本次安装的目录。');
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) discard(file);
      else if (entry.isFile()) fs.unlinkSync(file);
      else throw Error('临时副本中存在非常规文件。');
    }
    fs.rmdirSync(dir);
  }
  discard(path.join(run, 'candidate'));
  fs.rmdirSync(run);
}

function transfer(from, to, name) {
  const target = path.join(to, name);
  if (fs.existsSync(target)) throw Error('目标已存在: ' + target);
  fs.mkdirSync(path.dirname(target), {recursive:true});
  fs.renameSync(path.join(from, name), target);
}

function installAgyPlugin(options = {}) {
  const {root, manifest} = resolveSourceRoot(options.sourceRoot);
  if (manifest.name !== NAME) throw Error('插件名不匹配');
  const dest = resolveDestRoot(options.destRoot, NAME);
  assertNoOverlap(root, dest);
  const vault = options.destRoot ? path.join(path.dirname(dest), '.smw-backups')
    : path.join(os.homedir(), 'plugin-retirement-backups', 'smw-agy');
  const journal = path.join(vault, 'pending.json');
  // Updating an existing plugin must not retire standalone skills.
  const legacy = options.destRoot || options.updateOnly ? [] : detectLegacyDeadlocks();
  const result = {dest, version: manifest.version, legacy, pending: fs.existsSync(journal)};
  const validation = validateInstalledPlugin(root, NAME, true);
  if (!validation.valid) throw Error(validation.issues.join(', '));
  if (options.check) return result;
  fs.mkdirSync(vault, {recursive:true});
  fs.mkdirSync(path.dirname(dest), {recursive:true});
  function restore(id) {
    if (!/^run-[\w-]+$/.test(id)) throw Error('无效恢复编号');
    const dir = path.join(vault, id);
    const plan = readJson(path.join(dir, 'plan.json'));
    const prev = path.join(dir, 'previous');
    const partial = path.join(dir, 'parts');
    if (fs.existsSync(partial)) {
      // Windows hosts may hold the plugin root open. Reverse only the entries
      // already moved, even if interrupted in the middle of either pass.
      const stage = path.join(dir, 'candidate');
      if (!fs.existsSync(journal) && digest(dest) !== plan.hash) throw Error('目标已变化');
      for (const name of plan.entries) {
        const file = path.join(dest, name);
        if (!fs.existsSync(path.join(stage, name)) && fs.existsSync(file))
          transfer(dest, stage, name);
      }
      for (const name of listFiles(partial)) transfer(partial, dest, name);
    } else if (fs.existsSync(dest) && (fs.existsSync(prev) || !plan.hadPrevious)) {
      if (digest(dest) !== plan.hash) throw Error('目标已变化，请保留并人工核对');
      fs.renameSync(dest, path.join(dir, 'reverted'));
    }
    if (fs.existsSync(prev)) fs.renameSync(prev, dest);
    plan.loose.forEach((target, i) => {
      const from = path.join(dir, 'legacy-' + i);
      if (fs.existsSync(from)) fs.renameSync(from, target);
    });
    if (fs.existsSync(journal)) fs.unlinkSync(journal);
    return {restored:id};
  }
  if (result.pending) {
    const pending = readJson(journal);
    try { process.kill(pending.pid, 0); throw Error('安装正在进行'); }
    catch (e) { if (e.code !== 'ESRCH') throw e; }
    return restore(pending.id);
  }
  if (options.rollback) return restore(options.rollback);
  const hadPrevious = fs.existsSync(dest);
  if (options.updateOnly && !hadPrevious) throw Error('AGY 插件已移除，跳过更新');
  const current = hadPrevious ? digest(dest) : null;
  if (hadPrevious) {
    const mark = path.join(dest, MARK);
    const expected = fs.existsSync(mark) ? fs.readFileSync(mark, 'utf8') : options.previousHash;
    if (readJson(path.join(dest, 'plugin.json')).name !== NAME || expected !== current)
      throw Error('未受管或有本地修改，已保留。核实后可指定 --previous-hash ' + current);
  }
  const dir = fs.mkdtempSync(path.join(vault, 'run-'));
  const id = path.basename(dir);
  const stage = path.join(dir, 'candidate');
  const hash = snapshot(root, stage);
  const loose = legacy.filter(item => item.managed).map(item => item.path);
  if (current === hash && !loose.length) {
    discardCandidate(dir);
    return {...result, unchanged:true};
  }
  const entries = listFiles(stage);
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify({hash, hadPrevious, loose, entries}));
  fs.writeFileSync(journal, JSON.stringify({id, pid:process.pid}), {flag:'wx'});
  try {
    if (hadPrevious) {
      try { fs.renameSync(dest, path.join(dir, 'previous')); }
      catch (e) {
        if (!['EPERM','EBUSY'].includes(e.code)) throw e;
        const partial = path.join(dir, 'parts');
        fs.mkdirSync(partial);
        for (const name of listFiles(dest)) transfer(dest, partial, name);
        for (const name of entries)
          transfer(stage, dest, name);
      }
    }
    if (!fs.existsSync(dest)) fs.renameSync(stage, dest);
    if (digest(dest) !== hash) throw Error('安装内容校验失败');
    loose.forEach((file, i) => fs.renameSync(file, path.join(dir, 'legacy-' + i)));
    fs.unlinkSync(journal);
    return {...result, backup:id, hash};
  } catch (error) {
    restore(id);
    throw error;
  }
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    const options = {};
    while (args.length) {
      const flag = args.shift();
      if (['--check','--dry-run'].includes(flag)) options.check = true;
      else if (['--dest','--previous-hash','--rollback'].includes(flag) && args.length && !args[0].startsWith('--'))
        options[{'--dest':'destRoot','--previous-hash':'previousHash','--rollback':'rollback'}[flag]] = args.shift();
      else throw Error('无效参数 ' + flag);
    }
    console.log(JSON.stringify(installAgyPlugin(options), null, 2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
module.exports = {installAgyPlugin, detectLegacyDeadlocks, validateInstalledPlugin, digest, resolveSourceRoot, resolveDestRoot};
