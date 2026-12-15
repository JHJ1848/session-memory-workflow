'use strict';
const fs = require('fs');
const path = require('path');

const MAX_META_BYTES = 256 * 1024;
const META_CHUNK_BYTES = 4096;
function hasNestedThreadEvidence(value) {
  return Boolean(value.parent_thread_id || value.parentThreadId ||
    value.parent_session_id || value.parentSessionId ||
    value.is_subagent || value.isSubagent ||
    (value.thread_source && !['user', 'agent_created_thread'].includes(value.thread_source)) ||
    (value.threadSource && !['user', 'agent_created_thread'].includes(value.threadSource)));
}


/**
 * A linked worktree may share the main checkout's ignored registry. Require
 * Git's reciprocal gitdir pointer and common-directory layout before using it;
 * a normal nested repository is a hard project boundary.
 */
function sharedWorktreeRoot(root) {
  const gitFile = path.join(root, '.git');
  if (!fs.statSync(gitFile).isFile()) return null;
  const marker = fs.readFileSync(gitFile, 'utf8').trim();
  if (!marker.startsWith('gitdir: ')) return null;
  const admin = path.resolve(root, marker.slice(8).trim());
  const common = path.resolve(admin, fs.readFileSync(path.join(admin, 'commondir'), 'utf8').trim());
  if (path.basename(common) !== '.git' || !fs.statSync(common).isDirectory() ||
      path.basename(path.dirname(admin)) !== 'worktrees' ||
      path.dirname(path.dirname(admin)) !== common) return null;
  const backReference = fs.readFileSync(path.join(admin, 'gitdir'), 'utf8').trim();
  if (fs.realpathSync(path.resolve(admin, backReference)) !== fs.realpathSync(gitFile)) return null;
  return path.dirname(common);
}

function readTopLevelMeta(transcriptPath, sessionId) {
  const fd = fs.openSync(transcriptPath, 'r');
  try {
    if (!fs.fstatSync(fd).isFile()) return null;
    const chunks = [];
    let total = 0;
    while (total < MAX_META_BYTES) {
      const buffer = Buffer.alloc(Math.min(META_CHUNK_BYTES, MAX_META_BYTES - total));
      const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, total);
      if (bytesRead === 0) return null;
      const lineEnd = buffer.subarray(0, bytesRead).indexOf(10);
      chunks.push(buffer.subarray(0, lineEnd < 0 ? bytesRead : lineEnd));
      total += bytesRead;
      if (lineEnd < 0) continue;
      const firstLine = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const meta = firstLine && firstLine.payload;
      if (firstLine.type !== 'session_meta' || !meta || typeof meta !== 'object' ||
          !(meta.session_id || meta.id) ||
          (meta.session_id && meta.session_id !== sessionId) ||
          (meta.id && meta.id !== sessionId) || hasNestedThreadEvidence(meta) ||
          !['user', 'agent_created_thread'].includes(meta.thread_source)) return null;
      return meta;
    }
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = {readTopLevelMeta, sharedWorktreeRoot};
