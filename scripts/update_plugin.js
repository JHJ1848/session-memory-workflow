#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {installAgyPlugin, resolveDestRoot, digest} = require('./install_agy_plugin');

const NAME = 'session-memory-workflow';
const ID = NAME + '@' + NAME;
const URL = 'https://github.com/JHJ1848/session-memory-workflow.git';
const usage = 'node scripts/update_plugin.js [--check | --update | --prompt | --notify] [--host all|codex|agy] [--json]';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

function parse(args) {
  let mode, host, json = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--host' && !host && ['all', 'codex', 'agy'].includes(args[i+1])) host = args[++i];
    else if (arg === '--json') json = true;
    else if (!mode && ['--check', '--update', '--prompt', '--notify'].includes(arg)) mode = arg.slice(2);
    else throw Error(usage);
  }
  return {mode:mode || 'check', host:host || 'all', json};
}

function run(bin, args, cwd = os.tmpdir()) {
  const env = {...process.env, GIT_TERMINAL_PROMPT:'0', GCM_INTERACTIVE:'never'};
  for (const key of ['CODEX_THREAD_ID','CODEX_SESSION_ID','GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE']) delete env[key];
  const opts = {cwd, env, encoding:'utf8', windowsHide:true, timeout:90000, maxBuffer:4194304};
  let result = spawnSync(bin, args, opts);
  if (process.platform === 'win32' && bin === 'codex' && result.error?.code === 'ENOENT') {
    // npm can expose only a .cmd shim. All Codex arguments here are constants.
    if (!process.env.PATH.split(path.delimiter).some(dir => fs.existsSync(path.join(dir,'codex.cmd'))))
      throw result.error;
    if (!args.every(s => /^[a-z@-]+$/.test(s))) throw Error('不支持的 Codex 参数');
    result = spawnSync('cmd.exe', ['/d','/c','codex.cmd', ...args], opts);
  }
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(bin + ' 执行失败 ' + (result.stderr || result.stdout || result.status).toString().trim().slice(0,500));
  return result.stdout.trim();
}

function version(value, stable = false) {
  const match = typeof value === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[\w.-]+)?$/.exec(value);
  if (!match || (stable && match[4])) throw Error('需要有效的' + (stable ? '稳定版' : '') + '版本号，收到 ' + value);
  const parts = match.slice(1,4).map(Number);
  if (!parts.every(Number.isSafeInteger)) throw Error('版本号超出范围');
  return [...parts, match[4] ? 0 : 1];
}

function compare(current, target) {
  const a = version(current), b = version(target, true);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return Math.sign(a[i] - b[i]);
  return 0;
}

function release(root, exec) {
  exec('git', ['clone','--quiet','--depth=1','--no-tags','--branch','master',URL,root]);
  const revision = exec('git', ['rev-parse','HEAD'], root);
  const plugin = read(path.join(root,'plugin.json'));
  const codex = read(path.join(root,'.codex-plugin','plugin.json'));
  const market = read(path.join(root,'marketplace.json'));
  if (![plugin, codex, market].every(m => m.name === NAME) ||
      !market.plugins?.some(p => p.name === NAME && p.source === './') ||
      codex.version !== plugin.version || market.metadata?.version !== plugin.version ||
      !/^[0-9a-f]{40}$/.test(revision)) throw Error('远程插件、市场或版本信息不一致，停止更新');
  version(plugin.version, true);
  return {latest:plugin.version, revision};
}

function installed(host, exec, agyRoot) {
  if (host === 'codex') {
    const list = JSON.parse(exec('codex', ['plugin','list','--marketplace',NAME,'--json']));
    const item = list.installed.find(p => p.pluginId === ID && p.installed);
    if (!item) return null;
    const source = item.marketplaceSource;
    if (source?.sourceType !== 'git' || ![URL, URL.slice(0,-4)].includes(source.source) ||
        (source.refName && source.refName !== 'master') || !path.isAbsolute(item.source?.path || ''))
      throw Error('Codex 市场来源与 SMW 官方 Git 仓库不匹配，已保留');
    return {current:item.version, enabled:item.enabled, root:item.source.path};
  }
  const list = JSON.parse(exec('agy', ['plugin','list','--json']));
  const item = list.find(p => p.name === NAME);
  if (!item) return null;
  const root = resolveDestRoot(agyRoot, NAME);
  if (path.relative(root, item.path) || fs.lstatSync(root).isSymbolicLink())
    throw Error('AGY 安装位置不匹配，已保留');
  const manifest = read(path.join(root, 'plugin.json'));
  const mark = path.join(root, '.smw-sha256');
  if (manifest.name !== NAME || manifest.version !== item.version ||
      !fs.existsSync(mark) || fs.readFileSync(mark,'utf8') !== digest(root))
    throw Error('AGY 插件未受管、版本不一致或有本地修改，已保留');
  return {current:item.version, enabled:item.enabled, root};
}

function inspect(host, latest, exec, agyRoot) {
  try {
    const item = installed(host, exec, agyRoot);
    if (!item) return {host, status:'missing'};
    const {current, enabled} = item;
    const order = compare(current, latest);
    const status = enabled !== true ? 'disabled' : order > 0 ? 'ahead' : order < 0 ? 'available' : 'current';
    return {host, current, status};
  } catch (error) {
    return {host, status:error.code === 'ENOENT' && error.syscall?.startsWith('spawn') ? 'no_cli' : 'error', error:error.message};
  }
}

function apply(row, target, root, exec, agyRoot) {
  const {host} = row;
  const before = installed(host, exec, agyRoot);
  if (!before || before.enabled !== true || before.current !== row.current)
    throw Error('安装状态已变化，请重新检查');
  if (host === 'codex') {
    const refresh = JSON.parse(exec('codex', ['plugin','marketplace','upgrade',NAME,'--json']));
    if (refresh.errors?.length) throw Error('Codex 市场刷新失败 ' + JSON.stringify(refresh.errors).slice(0,500));
    if (exec('git', ['rev-parse','HEAD'], before.root) !== target.revision)
      throw Error('Codex 市场快照与检查时的提交不一致，请重新检查');
    // Some CLI versions refresh configured plugins during marketplace upgrade.
    const refreshed = installed(host, exec, agyRoot);
    if (!refreshed?.enabled) throw Error('Codex 插件已移除或停用，停止安装');
    if (refreshed.current === before.current) exec('codex', ['plugin','add',ID,'--json']);
  } else {
    const result = installAgyPlugin({sourceRoot:root, destRoot:agyRoot, updateOnly:true});
    if (result.restored) throw Error('已恢复上次中断的安装，请重新检查');
    row.backup = result.backup;
  }
  const after = installed(host, exec, agyRoot);
  if (!after?.enabled || after.current !== target.latest) throw Error('更新后版本或启用状态未通过核验');
  row.previous = row.current;
  row.current = after.current;
  row.status = 'updated';
}

const labels = {
  missing:'未安装', disabled:'已禁用，跳过', no_cli:'找不到宿主 CLI', ahead:'本机版本更高，保留',
  current:'已是最新版', available:'可更新', updated:'更新成功', error:'失败'
};

function summary(report) {
  const lines = ['SMW 远程稳定版 ' + report.latest];
  for (const row of report.hosts) {
    lines.push([row.host === 'agy' ? 'AGY' : 'Codex', row.previous && row.previous + ' ->',
      row.current, labels[row.status], row.error, row.backup && '备份 ' + row.backup].filter(Boolean).join('  '));
  }
  if (report.hosts.some(row => row.status === 'updated')) lines.push('请在新会话中使用新版，必要时重启客户端。');
  return lines.join('\n');
}

function dialog(message, ask) {
  if (process.platform !== 'win32') throw Error('弹窗仅适用于 Windows，请使用 --check 或 --update');
  const code = 'Add-Type -AssemblyName System.Windows.Forms; ' +
    '[System.Windows.Forms.MessageBox]::Show($env:SMW_MESSAGE,"Session Memory Workflow","' +
    (ask ? 'YesNo","Question","Button2' : 'OK","Information","Button1') + '").ToString()';
  const result = spawnSync('powershell.exe', ['-NoProfile','-NonInteractive','-Command',code],
    {encoding:'utf8', windowsHide:true, env:{...process.env, SMW_MESSAGE:message}});
  if (result.error || result.status !== 0) throw Error('Windows 弹窗不可用，请使用 --check 或 --update');
  return result.stdout.trim() === 'Yes';
}

function update(options, {exec=run, ask=dialog, agyRoot} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-update-'));
  try {
    const target = release(root, exec);
    const hosts = (options.host === 'all' ? ['codex','agy'] : [options.host])
      .map(host => inspect(host, target.latest, exec, agyRoot));
    const report = {...target, hosts};
    const available = hosts.filter(row => row.status === 'available');
    const interactive = ['prompt','notify'].includes(options.mode);
    if (available.length && (options.mode === 'update' ||
        (interactive && ask(summary(report) + '\n\n立即更新以上可更新的插件？', true)))) {
      for (const row of available) {
        try { apply(row, target, root, exec, agyRoot); }
        catch (error) { row.status = 'error'; row.error = error.message; }
      }
      if (interactive) ask(summary(report), false);
    } else if (!available.length && options.mode === 'prompt') ask(summary(report), false);
    return report;
  } finally {
    if (process.platform === 'win32' && /[^\x00-\x7f]/.test(root))
      require('../skills/project-memory/scripts/runtime/filesystem').removeOwnedDirectory(os.tmpdir(),root);
    else fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.includes('--help')) console.log(usage);
  else try {
    const options = parse(args);
    const report = update(options);
    console.log(options.json ? JSON.stringify(report,null,2) : summary(report));
    if (report.hosts.some(r => r.status === 'error') ||
        report.hosts.every(r => ['missing','no_cli'].includes(r.status))) process.exitCode = 1;
  } catch (error) {
    if (args.includes('--json')) console.log(JSON.stringify({error:error.message}));
    else console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = {parse, compare, update};
