'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {installAgyPlugin, digest} = require('../scripts/install_agy_plugin');
const destRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-install-'));
const install = options => installAgyPlugin({destRoot, ...options});
try {
  const {dest} = install({check:true});
  assert.equal(fs.existsSync(dest), false);
  fs.mkdirSync(dest);
  fs.writeFileSync(path.join(dest, 'plugin.json'), JSON.stringify({name:'session-memory-workflow', version:'old'}));
  const old = digest(dest);
  assert.throws(() => install(), /未受管/);
  const first = install({previousHash:old});
  assert.equal(install().unchanged, true);
  const local = path.join(dest, 'custom.md');
  fs.writeFileSync(local, 'keep');
  assert.throws(() => install(), /本地修改/);
  assert.equal(fs.readFileSync(local, 'utf8'), 'keep');
  fs.unlinkSync(local);
  install({rollback:first.backup});
  assert.equal(digest(dest), old);
  const second = install({previousHash:old});
  const journal = path.join(destRoot, '.smw-backups', 'pending.json');
  fs.writeFileSync(journal, JSON.stringify({pid:2147483646, id:second.backup}));
  assert.equal(install().restored, second.backup);
  assert.equal(digest(dest), old);
  const rename = fs.renameSync;
  try {
    fs.renameSync = (from, to) => {
      if (from === dest) throw Object.assign(new Error('locked'), {code:'EPERM'});
      return rename(from, to);
    };
    const locked = install({previousHash:old});
    assert.equal(install().unchanged, true);
    install({rollback:locked.backup});
    assert.equal(digest(dest), old);
  } finally {
    fs.renameSync = rename;
  }
  fs.rmSync(dest, {recursive:true});
  assert.equal(install().hash, first.hash);
  const relocated = path.join(destRoot, '中文 插件');
  const firstCopy = installAgyPlugin({destRoot: relocated});
  const history = path.join(relocated, '.smw-backups');
  const beforeRepeat = fs.readdirSync(history);
  assert.equal(installAgyPlugin({destRoot: relocated}).unchanged, true);
  assert.deepEqual(fs.readdirSync(history), beforeRepeat);
  assert.equal(digest(firstCopy.dest), firstCopy.hash);
  console.log('Managed snapshot, drift, rollback, recovery and fresh installation passed');
} finally {
  fs.rmSync(destRoot, {recursive:true, force:true});
}
