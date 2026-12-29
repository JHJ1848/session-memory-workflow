'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {update, compare, parse} = require('../scripts/update_plugin');
const {digest, installAgyPlugin} = require('../scripts/install_agy_plugin');

const name = 'session-memory-workflow';
const url = 'https://github.com/JHJ1848/session-memory-workflow.git';
const revision = 'a'.repeat(40);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-update-test-'));
const agyRoot = path.join(temp,'plugins');
const dest = path.join(agyRoot,name);
const calls = [];
const write = (root, file, data) => {
  fs.mkdirSync(path.dirname(path.join(root,file)), {recursive:true});
  fs.writeFileSync(path.join(root,file), JSON.stringify(data));
};

let codex = '1.9.0', enabled = true, source = url, latest = '2.0.0';
let snapshot = revision, badManifest = false, offline = false, missing = false;
let clone, holdVersion = false, autoRefresh = false;
function exec(bin, args, cwd) {
  const command = [bin,...args].join(' ');
  calls.push(command);
  if (bin === 'git' && args[0] === 'clone') {
    clone = args.at(-1);
    assert.equal(args.at(-2),url);
    if (offline) throw Error('offline');
    // A minimal release, with no executable installer in the remote tree.
    write(clone,'plugin.json',{name, version:latest, capabilities:{skills:[]}});
    write(clone,'.codex-plugin/plugin.json',{name, version:badManifest ? '0.0.0' : latest});
    write(clone,'marketplace.json',{name, metadata:{version:latest}, plugins:[{name,source:'./'}]});
    for (const skill of require('../plugin.json').capabilities.skills) write(clone,skill+'/SKILL.md','test');
    for (const file of ['entry.md','workflow.svg']) write(clone,'templates/agy-subagent/'+file,'test');
    return '';
  }
  if (command === 'git rev-parse HEAD') return cwd === clone ? revision : snapshot;
  if (command === 'agy plugin list --json') {
    const version = JSON.parse(fs.readFileSync(path.join(dest,'plugin.json'),'utf8')).version;
    return JSON.stringify([{name, enabled:true, path:dest, version}]);
  }
  if (command === 'codex plugin list --marketplace ' + name + ' --json')
    return JSON.stringify({installed:missing ? [] : [{pluginId:name+'@'+name, installed:true,
      enabled, version:codex, marketplaceSource:{sourceType:'git', source}, source:{path:temp}}]});
  if (command === 'codex plugin marketplace upgrade ' + name + ' --json') {
    if (autoRefresh) codex = latest;
    return '{}';
  }
  if (command === 'codex plugin add ' + name + '@' + name + ' --json') {
    if (!holdVersion) codex = latest;
    return '{}';
  }
  throw Error('unexpected command ' + command);
}

function check(args, ask) {
  calls.length = 0;
  const result = update(parse(args), {exec, ask, agyRoot});
  assert.equal(fs.existsSync(clone),false);
  return result.hosts;
}
const states = (args,ask) => check(args,ask).map(row=>row.status);
const writes = () => calls.filter(c => /marketplace upgrade|plugin add/.test(c));
const onlyCodex = ['--update','--host','codex'];
try {
  assert.throws(()=>parse(['--check','--update']));
  assert.throws(()=>parse(['--host','wrong']));
  assert.equal(compare('1.10.0','1.9.0'),1);
  assert.equal(compare('1.9.0-rc.1','1.9.0'),-1);
  assert.throws(()=>compare('1.8.0','1.9.0-beta'));
  write(dest,'plugin.json',{name,version:'1.9.0'});
  const old = digest(dest);
  fs.writeFileSync(path.join(dest,'.smw-sha256'),old);
  assert.deepEqual(states([]),['available','available']);
  assert.deepEqual(writes(),[]);
  assert.deepEqual(states(['--prompt'],(_,ask)=>{assert.ok(ask); return false;}),['available','available']);
  assert.deepEqual(writes(),[]);
  assert.equal(digest(dest),old);

  const prompts = [];
  const rows = check(['--prompt'],(text,ask)=>{prompts.push(ask); return true;});
  assert.deepEqual(prompts,[true,false]);
  assert.deepEqual(rows.map(r=>r.status),['updated','updated']);
  assert.deepEqual(rows.map(r=>[r.previous,r.current]),[['1.9.0','2.0.0'],['1.9.0','2.0.0']]);
  assert.equal(writes().length,2);
  assert.ok(rows[1].backup);
  assert.equal(fs.readFileSync(path.join(dest,'.smw-sha256'),'utf8'),digest(dest));
  assert.deepEqual(states(['--notify'],()=>assert.fail('unexpected prompt')),['current','current']);
  assert.deepEqual(writes(),[]);
  installAgyPlugin({destRoot:agyRoot,rollback:rows[1].backup});
  assert.equal(digest(dest),old);

  codex = '2.0.1';
  assert.deepEqual(states(onlyCodex),['ahead']);
  assert.deepEqual(writes(),[]);
  assert.ok(!calls.some(c=>c.startsWith('agy')));
  codex = '1.8.0';
  enabled = false;
  assert.deepEqual(states(onlyCodex),['disabled']);
  enabled = true;
  missing = true;
  assert.deepEqual(states(onlyCodex),['missing']);
  missing = false;
  source = 'https://example.org/unrelated.git';
  assert.deepEqual(states(onlyCodex),['error']);
  assert.deepEqual(writes(),[]);
  source = url;
  snapshot = 'b'.repeat(40);
  assert.deepEqual(states(['--update']),['error','updated']);
  assert.equal(writes().length,1);
  snapshot = revision;
  holdVersion = true;
  assert.deepEqual(states(onlyCodex),['error']);
  holdVersion = false;
  autoRefresh = true;
  assert.deepEqual(states(onlyCodex),['updated']);
  assert.equal(writes().length,1);
  autoRefresh = false;
  write(dest,'custom.md','keep');
  const changed = digest(dest);
  latest = '2.1.0';
  assert.deepEqual(states(['--update']),['updated','error']);
  assert.equal(digest(dest),changed);
  badManifest = true;
  assert.throws(()=>check(onlyCodex),/不一致/);
  assert.deepEqual(writes(),[]);
  assert.ok(!fs.existsSync(clone));
  offline = true;
  assert.throws(()=>check(onlyCodex),/offline/);
  assert.ok(!fs.existsSync(clone));
  console.log('Plugin update checks, consent, drift, rollback and isolated failures passed');
} finally {
  require('../skills/project-memory/scripts/runtime/filesystem').removeOwnedDirectory(os.tmpdir(),temp);
}
