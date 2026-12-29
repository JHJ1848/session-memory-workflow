#!/usr/bin/env node
// Read-only compatibility probe. Only a verified host session can be bound.

const fs = require('fs');
const path = require('path');


function reconcileTopics(projectRoot, manifestPath, registryPath) {
  const root = path.resolve(projectRoot);
  const manifestFile = path.isAbsolute(manifestPath) ? manifestPath : path.join(root, manifestPath);
  const registryFile = path.isAbsolute(registryPath) ? registryPath : path.join(root, registryPath);

  if (!fs.existsSync(manifestFile)) {
    return { action: 'INVALID', reason: `Manifest file not found: ${manifestFile}` };
  }
  if (!fs.existsSync(registryFile)) {
    return { action: 'INVALID', reason: `Registry file not found: ${registryFile}` };
  }

  let manifest, registry;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    registry = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
  } catch (e) {
    return { action: 'INVALID', reason: 'json_parse_error', message: e.message };
  }

  if (manifest?.vendors || registry?.vendors || manifest?.schema_version >= 4 || registry?.schema_version >= 4) {
    return { action:'UNSUPPORTED', reason:'use_verified_direction_bindings' };
  }
  if (!Array.isArray(manifest?.topics) || !registry || typeof registry !== 'object') {
    return { action:'INVALID', reason:'unrecognized_registry' };
  }
  const missing = [...new Set(manifest.topics.filter(t => t && t.enabled !== false &&
    typeof t.module_key === 'string' && t.module_key && !registry.modules?.[t.module_key]?.thread_id)
    .map(t => t.module_key))];
  return missing.length ? { action:'RECONCILE', reason:'host_binding_required', missing }
    : { action:'NOOP', reason:'all_topics_registered' };
}

function main() {
  const args = process.argv.slice(2);
  let root = '.';
  let manifest = null;
  let registry = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--root' && args[i + 1]) root = args[++i];
    else if (args[i] === '--manifest' && args[i + 1]) manifest = args[++i];
    else if (args[i] === '--registry' && args[i + 1]) registry = args[++i];
  }

  if (!manifest || !registry) {
    console.error('Missing required arguments: --manifest, --registry');
    process.exit(1);
  }

  const result = reconcileTopics(root, manifest, registry);
  console.log(JSON.stringify(result));
  if (result.action === 'INVALID') process.exit(2);
}

if (require.main === module) {
  main();
}

module.exports = { reconcileTopics };
