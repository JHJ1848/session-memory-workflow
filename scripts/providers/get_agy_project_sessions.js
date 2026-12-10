#!/usr/bin/env node
/**
 * Antigravity (AGY) Project Session Provider (Node.js)
 * Scans ~/.gemini/antigravity/brain for sessions matching the specified project root.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const agyService = require('./agy_conversation_service');

function normalizePath(p) {
  if (!p) return '';
  return path.resolve(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function mergeTags(annotationsTags, metadataTags) {
  const merged = [];
  for (const list of [annotationsTags, metadataTags]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const val = String(item).trim();
      if (val && !merged.includes(val)) merged.push(val);
    }
  }
  return merged;
}

function buildServiceMetadata(conv) {
  const metadata = conv && typeof conv.metadata === 'object' && conv.metadata ? conv.metadata : {};
  const annotations = conv && typeof conv.annotations === 'object' && conv.annotations ? conv.annotations : {};
  const state = conv && typeof conv.state === 'object' && conv.state ? conv.state : {};
  const annTitle = annotations.title ? String(annotations.title).trim() : '';
  const summary = state.summary ? String(state.summary).trim() : '';
  return {
    runState: state.runState || null,
    sidebar_title: annTitle || summary || null,
    annotations_title: annTitle || null,
    project_id: metadata.projectId || null,
    tags: mergeTags(annotations.tags, metadata.tags),
    archived: Boolean(annotations.archived),
    create_time: metadata.createTime || '',
    update_time: state.updateTime || ''
  };
}

function conversationMatchesRoot(conv, projectRoot, expectedProjectId) {
  const metadata = conv && typeof conv.metadata === 'object' && conv.metadata ? conv.metadata : {};
  for (const key of ['workspace', 'workspacePath', 'workspace_path', 'projectRoot', 'project_root', 'cwd']) {
    if (metadata[key] && normalizePath(metadata[key]) === projectRoot) return true;
  }
  if (expectedProjectId && metadata.projectId === expectedProjectId) return true;
  return false;
}

function enrichWithConversationService(sessions, projectRootStr, projectRoot, options = {}) {
  const env = (options && options.env) || process.env;
  const service = (options && options.serviceClient) || agyService;
  const config = service.getServiceConfig({ env });
  if (!config.available) return sessions;

  const convById = new Map();
  try {
    const listRes = service.listConversationsSync(
      {
        includeArchived: Boolean(options.includeArchived),
        pageSize: 100,
        ...(options.projectId ? { projectId: options.projectId } : {})
      },
      { env, timeoutMs: options.timeoutMs || 2000 }
    );
    if (listRes && listRes.ok && Array.isArray(listRes.conversations)) {
      for (const conv of listRes.conversations) {
        if (conv && conv.id) convById.set(conv.id, conv);
      }
    }
  } catch (_) {
    return sessions;
  }

  for (const sessionData of sessions) {
    let conv = convById.get(sessionData.session_id);
    if (!conv && sessions.length <= 20 && options.fetchMissingDetails !== false) {
      try {
        const getRes = service.getConversationSync(sessionData.session_id, {
          env,
          timeoutMs: options.timeoutMs || 1500
        });
        if (getRes && getRes.ok && getRes.conversation) {
          conv = getRes.conversation;
        }
      } catch (_) {}
    }
    if (!conv) continue;

    const svcMeta = buildServiceMetadata(conv);
    sessionData.runState = svcMeta.runState;
    sessionData.sidebar_title = svcMeta.sidebar_title || sessionData.title;
    sessionData.project_id = svcMeta.project_id;
    sessionData.tags = svcMeta.tags;
    if (svcMeta.annotations_title) {
      sessionData.title = svcMeta.annotations_title;
    }
    if (svcMeta.archived) {
      sessionData.is_active = false;
    } else if (svcMeta.runState === 'RUN_STATE_RUNNING') {
      sessionData.is_active = true;
    }
  }

  const isCwd = normalizePath(projectRootStr) === normalizePath(process.cwd());
  const expectedProjectId = options.projectId || (isCwd ? config.projectId : null);
  const existingIds = new Set(sessions.map(s => s.session_id));
  const agentsMd = path.join(path.resolve(projectRootStr), 'AGENTS.md');
  const ruleFiles = fs.existsSync(agentsMd) ? [agentsMd.replace(/\\/g, '/')] : [];

  for (const conv of convById.values()) {
    if (!conv || !conv.id || existingIds.has(conv.id)) continue;
    if (!conversationMatchesRoot(conv, projectRoot, expectedProjectId)) continue;
    const svcMeta = buildServiceMetadata(conv);
    const title = svcMeta.sidebar_title || `Session ${conv.id}`;
    sessions.push({
      vendor: 'antigravity',
      session_id: conv.id,
      title,
      sidebar_title: title,
      runState: svcMeta.runState,
      project_id: svcMeta.project_id,
      tags: svcMeta.tags,
      project_root: projectRoot,
      is_active: !svcMeta.archived,
      created_at: svcMeta.create_time,
      last_active_at: svcMeta.update_time || svcMeta.create_time,
      log_path: null,
      rule_files: ruleFiles
    });
  }

  sessions.sort((a, b) => (b.last_active_at || '').localeCompare(a.last_active_at || ''));
  return sessions;
}

function scanAgySessions(projectRootStr = '.', customBrainPath = null, inspectActivity = true, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const isOffline = Boolean(customBrainPath || opts.offline);
  const projectRoot = normalizePath(projectRootStr);
  const brainDir = customBrainPath ? path.resolve(customBrainPath) : path.join(os.homedir(), '.gemini', 'antigravity', 'brain');

  const sessions = [];
  if (fs.existsSync(brainDir) && fs.statSync(brainDir).isDirectory()) {
    const entries = fs.readdirSync(brainDir);

    for (const entry of entries) {
      const entryPath = path.join(brainDir, entry);
      if (!fs.statSync(entryPath).isDirectory()) continue;

      const convId = entry;
      let logFile = path.join(entryPath, '.system_generated', 'logs', 'transcript.jsonl');
      if (!fs.existsSync(logFile)) {
        logFile = path.join(entryPath, '.system_generated', 'logs', 'transcript_full.jsonl');
        if (!fs.existsSync(logFile)) continue;
      }

      let created = '';
      let lastModified = '';
      try {
        const stat = fs.statSync(logFile);
        created = stat.birthtime ? stat.birthtime.toISOString() : stat.ctime.toISOString();
        lastModified = stat.mtime.toISOString();
      } catch (e) {
        // ignore
      }

      let isMatch = false;
      let title = `Session ${convId}`;
      const userPrompts = [];
      const touchedFiles = new Set();

      try {
        const content = fs.readFileSync(logFile, 'utf8');
        const lines = content.split('\n');

        for (const line of lines) {
          if (!line.trim()) continue;
          let record = null;
          try {
            record = JSON.parse(line);
          } catch (e) {
            console.error(`[agy-provider] schema mismatch in ${convId}: malformed json line: ${line.substring(0, 80)}`);
            continue;
          }

          if (!record || typeof record !== 'object') {
            console.error(`[agy-provider] schema mismatch in ${convId}: line record is not an object`);
            continue;
          }

          const lineLower = line.toLowerCase();
          const projectRootEscaped = projectRoot.replace(':', '%3a');

          if (!isMatch && (lineLower.includes(projectRoot) || lineLower.includes(projectRootEscaped))) {
            isMatch = true;
          }

          // Extract user prompts
          if (record.type === 'USER_INPUT' && record.content) {
            let rawContent = String(record.content);
            let clean = rawContent.replace(/<[^>]+>/g, '').replace(/\\n/g, ' ').replace(/\\"/g, '"').trim();
            if (clean && !userPrompts.includes(clean)) {
              userPrompts.push(clean.substring(0, 150));
            }
          }

          // Extract touched files
          if (inspectActivity) {
            const fileMatches = line.matchAll(/"(?:AbsolutePath|TargetFile|SearchPath)"\s*:\s*"([^"]+)"/g);
            for (const fm of fileMatches) {
              const cleanFm = fm[1].replace(/\\\\/g, '/').replace(/\\/g, '/');
              if (cleanFm.toLowerCase().startsWith(projectRoot)) {
                const rel = cleanFm.substring(projectRoot.length).replace(/^\/+/, '');
                if (rel) touchedFiles.add(rel);
              } else if (!cleanFm.startsWith('http://') && !cleanFm.startsWith('https://')) {
                touchedFiles.add(path.basename(cleanFm));
              }
            }
          }
        }
      } catch (e) {
        console.error(`[agy-provider] schema mismatch in ${convId}: unreadable file ${logFile}: ${e.message}`);
      }

      if (isMatch) {
        if (userPrompts.length > 0) {
          title = userPrompts[0];
          if (title.length > 60) {
            title = title.substring(0, 57) + '...';
          }
        }

        const agentsMd = path.join(path.resolve(projectRootStr), 'AGENTS.md');
        const ruleFiles = fs.existsSync(agentsMd) ? [agentsMd.replace(/\\/g, '/')] : [];

        const sessionData = {
          vendor: 'antigravity',
          session_id: convId,
          title: title,
          project_root: projectRoot,
          is_active: true,
          created_at: created,
          last_active_at: lastModified,
          log_path: logFile.replace(/\\/g, '/'),
          rule_files: ruleFiles
        };

        if (inspectActivity) {
          sessionData.recent_prompts = userPrompts.length > 5 ? userPrompts.slice(-5) : userPrompts;
          sessionData.recent_touched_files = Array.from(touchedFiles).sort().slice(0, 15);
        }

        sessions.push(sessionData);
      }
    }
  }

  sessions.sort((a, b) => (b.last_active_at || '').localeCompare(a.last_active_at || ''));

  if (!isOffline) {
    return enrichWithConversationService(sessions, projectRootStr, projectRoot, opts);
  }
  return sessions;
}

function main() {
  const args = process.argv.slice(2);
  let projectRoot = '.';
  let inspect = false;
  let offline = false;
  let projectId = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--inspect' || args[i] === '-i') {
      inspect = true;
    } else if (args[i] === '--offline') {
      offline = true;
    } else if (args[i] === '--project-id' && i + 1 < args.length) {
      projectId = args[++i];
    } else if (!args[i].startsWith('-') && projectRoot === '.') {
      projectRoot = args[i];
    }
  }

  const sessions = scanAgySessions(projectRoot, null, inspect, { offline, projectId });
  console.log(JSON.stringify(sessions, null, 2));
}

if (require.main === module) {
  main();
}

module.exports = { scanAgySessions, normalizePath };
