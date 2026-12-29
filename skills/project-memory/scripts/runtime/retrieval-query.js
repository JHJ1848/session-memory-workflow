'use strict';

const { parseHeadings } = require('./markdown-outline');
const { isDate } = require('./scenes');
const { fail } = require('./errors');

const ZH_SEGMENTER = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
  : null;

const CJK_RE = /[\u3400-\u9fff]/;
const ASCII_TOKEN_RE = /[a-z0-9][a-z0-9_.-]{1,}/gi;
const NAV_LINE_RE = /^\s*(?:[-*]\s+)?(?:(?:替代关系|替代变更|历史关联|关联记录|关联API|依赖记录)[:：]\s*)?\[[^\]]+\]\([^)]+\.md(?:#[^)]*)?\)/;
const META_LINE_RE = /^\s*[-*]\s*(?:摘要|summary|检索词|关键词|keywords|path\s*summary|路径摘要|有效性|trust_level|信任级别|模块\s*Key)\s*[:：]/i;

const STOP_WORDS = new Set([
  '的', '了', '吗', '呢', '吧', '啊', '呀', '么', '在', '是', '有', '无', '不', '没', '还', '会', '做',
  '被', '把', '对', '从', '到', '给', '向', '于', '中', '和', '与', '或', '及', '并', '且', '但', '却', '而',
  '这', '那', '哪', '何', '谁', '否', '可', '能', '要', '应', '已', '正', '再', '又', '也', '都', '就', '才', '只',
  '是否', '有没有', '是不是', '会不会', '能不能', '为什么', '为何', '如何', '怎么', '怎样', '什么', '哪些',
  '能否', '可否', '可以', '还会', '还是', '已经', '曾经', '现在', '目前', '当前', '当时', '还要', '需要', '应该',
  '进行', '做过', '做了', '以及', '或者', '关于', '一个', '一些', '一下', '这个', '那个', '这些', '那些',
  '相关', '问题', '情况', '方式', '内容', '存在', '不存在', '没有', '未找到', '未知', '了吗',
  '这样', '当初', '现状', '为何要', '当年',
  'the', 'is', 'are', 'was', 'were', 'be', 'been', 'what', 'which', 'who', 'where', 'when', 'why',
  'how', 'did', 'does', 'do', 'have', 'has', 'had', 'can', 'could', 'my', 'me', 'you', 'your',
  'it', 'its', 'this', 'that', 'these', 'those', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'by', 'for',
]);

const GENERIC_TERMS = new Set([
  '项目', '插件', '系统', '模块', '功能', '文件', '文档', '脚本', '代码', '数据', '配置', '规则', '记录',
  '测试', '方案', '接口', '流程', '工具', '方法', '结果', '状态', '信息', '关键词', '关键字', '关键', '核心',
  '使用', '采用', '支持', '包含', '处理', '实现', '操作', '办理', '检查', '查看', '设置', '修改', '更新',
  '删除', '创建', '运行', '执行', '返回', '获取', '提供', '保留', '决定', '继续', '变更', '排查', '验证',
  '设计', '取舍', '依据', '原因', '历史', '以前', '旧版', '过往', '调整',
]);

const HISTORY_RE = /历史|曾经|以前|旧版|过往|替代|废弃|失效|当时|当初|过去|\b(?:previously|formerly|historical|originally)\b/i;
const RATIONALE_RE = /(?:决策依据|取舍|原因|理由)[:：]\s*(?!待确认|未知|暂无|未提供)\S|因为|由于|为了|\b(?:because|rationale|reason)\b/i;

function detectIntent(raw) {
  const text = String(raw || '').trim();
  if (!text) return 'lookup';
  if (/(?:为什么|为何|原因|依据|取舍|当初|\bwhy\b)/i.test(text)) return 'rationale';
  if (/(?:目前|现在|当前|现状|仍|还在|\b(?:now|currently)\b)/i.test(text)) return 'status_check';
  if (HISTORY_RE.test(text)) return 'history';
  if (/(?:是否|有没有|是不是|会不会|还会|能否|可否)/.test(text)) return 'status_check';
  return 'lookup';
}

function segmentCjk(phrase) {
  if (ZH_SEGMENTER) {
    return [...ZH_SEGMENTER.segment(phrase)]
      .filter((s) => s.isWordLike && s.segment.trim())
      .map((s) => s.segment.trim().toLowerCase());
  }
  return phrase
    .split(/为什么|为何|是否|有没有|如何|怎么|已经|需要|进行|做过|做了|做|的|了|吗|呢/)
    .map((p) => p.replace(/^(当时|现在|目前|当前|曾经|还会|还要|采用|保留)+/, '').trim())
    .filter((p) => p.length >= 2);
}

function isPureCjk(token) {
  return CJK_RE.test(token) && !/[a-z0-9]/i.test(token);
}

function addTerm(map, text, { weight, generic = false, strong = false, fromAlias = false }) {
  const key = String(text || '').trim().toLowerCase();
  if (!key || STOP_WORDS.has(key) || (isPureCjk(key) && key.length < 2)) return;
  const prev = map.get(key);
  if (!prev) {
    map.set(key, { text: key, weight, generic, strong, fromAlias });
    return;
  }
  prev.weight = Math.max(prev.weight, weight);
  prev.generic = prev.generic && generic;
  prev.strong = prev.strong || strong;
  prev.fromAlias = prev.fromAlias && fromAlias;
}

function buildConceptGroups(terms) {
  const candidates = terms.filter((t) => !t.fromAlias && !t.generic);
  const base = candidates.length ? candidates : terms.filter((t) => !t.fromAlias);
  const sorted = [...base].sort((a, b) => a.text.length - b.text.length);
  const groups = [];
  for (const item of sorted) {
    // Skip compound/phrases that span multiple already-formed shorter concepts.
    const spanned = groups.filter((g) => g.terms.some((t) => item.text.includes(t)));
    if (spanned.length >= 2) continue;
    const hit = spanned[0] || groups.find((g) => g.terms.some((t) => t.includes(item.text)));
    if (hit) {
      if (!hit.terms.includes(item.text)) hit.terms.push(item.text);
      if (item.text.length > hit.key.length && item.text.length <= 4) hit.key = item.text;
    } else {
      groups.push({ id: groups.length, key: item.text, terms: [item.text] });
    }
  }
  return groups;
}

function analyzeQuery(options = {}) {
  const raw = String(options.query || '').trim();
  const aliasRaw = String(options.alias || '').trim();
  let asOf = options['as-of'] || null;
  const text = raw.replace(/(?:截至|截止到?|在|as of)\s*(\d{4})[-年](\d{1,2})[-月](\d{1,2})(?!\d)日?/gi, (_, y, m, d) => {
    const date = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    if (asOf && date !== asOf) fail('查询包含不同日期，请指定一个 --as-of 日期。');
    asOf = date;
    return ' ';
  });
  if (asOf && !isDate(asOf)) fail('--as-of 必须使用有效的 YYYY-MM-DD。');
  const intent = detectIntent(raw);
  const explicitQuery = Boolean(raw || aliasRaw);
  const termMap = new Map();

  for (const alias of aliasRaw.split(/[,，]/)) {
    const cleaned = alias.trim().toLowerCase();
    if (cleaned) addTerm(termMap, cleaned, { weight: 3, strong: true, fromAlias: true });
  }

  for (const phrase of text.toLowerCase().split(/[,，、。！？?!;；\s]+/).filter(Boolean)) {
    for (const ascii of phrase.match(ASCII_TOKEN_RE) || []) {
      addTerm(termMap, ascii, { weight: 3, strong: true });
    }
    if (!CJK_RE.test(phrase)) {
      if (phrase.length >= 2) addTerm(termMap, phrase, { weight: 3, strong: true });
      continue;
    }

    // Split token stream into continuous CJK content runs separated by stop words or non-CJK.
    const runs = [];
    let current = [];
    for (const tok of segmentCjk(phrase)) {
      if (!tok || STOP_WORDS.has(tok) || !isPureCjk(tok)) {
        if (current.length) { runs.push(current); current = []; }
      } else {
        current.push(tok);
      }
    }
    if (current.length) runs.push(current);

    for (const run of runs) {
      // Merge consecutive single CJK chars (e.g. 插+件 -> 插件).
      const merged = [];
      let buf = '';
      for (const tok of run) {
        if (tok.length === 1) buf += tok;
        else { if (buf) { merged.push(buf); buf = ''; } merged.push(tok); }
      }
      if (buf) merged.push(buf);

      // Bind lone CJK morphemes to adjacent non-generic words (旧+格式 -> 旧格式, 提示+词 -> 提示词).
      const resolved = [];
      for (let i = 0; i < merged.length; i += 1) {
        const cur = merged[i];
        if (cur.length === 1) {
          const next = merged[i + 1];
          const prev = resolved[resolved.length - 1];
          if (next && next.length >= 2 && !GENERIC_TERMS.has(next)) {
            const bound = cur + next;
            const g = GENERIC_TERMS.has(bound);
            addTerm(termMap, bound, { weight: g ? 1 : 3, generic: g, strong: !g });
            addTerm(termMap, next, { weight: 2, strong: next.length >= 3 });
            resolved.push(bound);
            i += 1;
          } else if (prev && prev.length >= 2) {
            const bound = prev + cur;
            const g = GENERIC_TERMS.has(bound);
            if (!GENERIC_TERMS.has(prev) || g) {
              addTerm(termMap, bound, { weight: g ? 1 : 3, generic: g, strong: !g });
              resolved[resolved.length - 1] = bound;
            }
          }
          continue;
        }
        const g = GENERIC_TERMS.has(cur);
        addTerm(termMap, cur, { weight: g ? 1 : 2, generic: g, strong: !g && cur.length >= 3 });
        resolved.push(cur);
      }

      for (let i = 0; i < resolved.length - 1; i += 1) {
        if (GENERIC_TERMS.has(resolved[i]) || GENERIC_TERMS.has(resolved[i + 1])) continue;
        const pair = resolved[i] + resolved[i + 1];
        if (pair.length >= 3 && pair.length <= 6) addTerm(termMap, pair, { weight: 3, strong: true });
      }
      const joined = run.join('');
      if (joined.length >= 2 && joined.length <= 8 && !GENERIC_TERMS.has(joined) && resolved.some((t) => !GENERIC_TERMS.has(t))) {
        addTerm(termMap, joined, { weight: 3, strong: true });
      }
    }

    if (isPureCjk(phrase) && phrase.length >= 2 && phrase.length <= 6 && !STOP_WORDS.has(phrase)) {
      if ([...termMap.values()].some((t) => !t.generic && phrase.includes(t.text))) {
        addTerm(termMap, phrase, { weight: 3, strong: true });
      }
    }
  }

  const terms = [...termMap.values()];
  if (terms.length > 0 && terms.every((t) => t.generic)) {
    for (const t of terms) { t.generic = false; t.weight = 2; }
  }
  terms.sort((a, b) => b.weight - a.weight || b.text.length - a.text.length);
  const specificTerms = terms.filter((t) => !t.generic);

  return {
    raw,
    explicitQuery,
    intent: asOf && intent !== 'rationale' ? 'history' : intent,
    asOf,
    scope: String(options.scope || '').trim(),
    preferHistory: intent === 'history' || (intent === 'rationale' && HISTORY_RE.test(raw)),
    terms,
    specificTerms,
    conceptGroups: buildConceptGroups(terms),
    allTerms: terms.map((t) => t.text),
    hasQuery: terms.length > 0,
  };
}

function planFromInput(input) {
  if (input && typeof input === 'object' && Array.isArray(input.terms)) return input;
  if (Array.isArray(input)) {
    const terms = [...new Set(input.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean))]
      .map((text) => ({ text, weight: 3, generic: false, strong: true, fromAlias: false }));
    return {
      raw: terms.map((t) => t.text).join(' '),
      explicitQuery: terms.length > 0,
      intent: 'lookup',
      terms,
      specificTerms: terms,
      conceptGroups: buildConceptGroups(terms),
      allTerms: terms.map((t) => t.text),
      hasQuery: terms.length > 0,
    };
  }
  return analyzeQuery({ query: String(input || '') });
}

function coveredConceptIds(hitSet, conceptGroups) {
  const ids = new Set();
  for (const g of conceptGroups) {
    if (g.terms.some((t) => hitSet.has(t))) ids.add(g.id);
  }
  return ids;
}

function evaluateDocument(content, queryInput, entry = {}) {
  const plan = planFromInput(queryInput);
  if (!plan.hasQuery) {
    return { matched: !plan.explicitQuery, score: plan.explicitQuery ? 0 : 1, matched_by: plan.explicitQuery ? [] : ['default'], matched_terms: [], covered_concepts: [], navigation_only: false, evidence_lines: [] };
  }

  const lines = String(content || '').split(/\r?\n/);
  const headings = parseHeadings(content).map((h) => h.title.toLowerCase());
  const metaText = lines.filter((l) => META_LINE_RE.test(l)).join(' ').toLowerCase();
  const entryKw = Array.isArray(entry.keywords) ? entry.keywords.join(' ').toLowerCase() : String(entry.keywords || '').toLowerCase();
  const entryLabel = String(entry.label || '').toLowerCase();
  const entryMeta = `${entry.description || ''} ${entry.topic_key || ''} ${entryKw} ${entry.href || ''}`.toLowerCase();
  const lower = String(content || '').toLowerCase();

  let score = 0;
  const matchedBy = new Set();
  const specificHits = new Set();
  const allHits = new Set();
  let strongHit = false;
  let metaOrTitleHit = false;

  for (const t of plan.terms) {
    const w = t.generic ? 2 : t.weight * 4;
    if (headings.some((h) => h.includes(t.text)) || entryLabel.includes(t.text)) {
      score += w * 2;
      matchedBy.add('title');
      allHits.add(t.text);
      if (!t.generic) { specificHits.add(t.text); metaOrTitleHit = true; if (t.strong) strongHit = true; }
    }
    if (metaText.includes(t.text) || entryKw.includes(t.text)) {
      score += Math.round(w * 1.5);
      matchedBy.add('keywords');
      allHits.add(t.text);
      if (!t.generic) { specificHits.add(t.text); metaOrTitleHit = true; if (t.strong) strongHit = true; }
    } else if (entryMeta.includes(t.text)) {
      score += w;
      matchedBy.add('index_metadata');
      allHits.add(t.text);
      if (!t.generic) { specificHits.add(t.text); metaOrTitleHit = true; if (t.strong) strongHit = true; }
    }
    if (lower.includes(t.text)) {
      const second = lower.indexOf(t.text, lower.indexOf(t.text) + t.text.length) !== -1;
      score += second ? Math.round(w * 1.5) : w;
      matchedBy.add('content');
      allHits.add(t.text);
      if (!t.generic) { specificHits.add(t.text); if (t.strong) strongHit = true; }
    }
  }

  if (plan.specificTerms.length > 0 && specificHits.size === 0) {
    return { matched: false, score: 0, matched_by: [], matched_terms: [], covered_concepts: [], navigation_only: false, evidence_lines: [] };
  }

  const covered = coveredConceptIds(specificHits.size ? specificHits : allHits, plan.conceptGroups);
  if (plan.conceptGroups.length >= 3 && covered.size < 2 && !strongHit && !metaOrTitleHit) {
    return { matched: false, score: 0, matched_by: [], matched_terms: [], covered_concepts: [], navigation_only: false, evidence_lines: [] };
  }

  const lineHits = [];
  let hasBody = false;
  let hasNav = false;
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('<!--')) continue;
    const low = raw.toLowerCase();
    const hits = plan.terms.filter((t) => low.includes(t.text));
    if (!hits.length) continue;
    const lineSpec = new Set(hits.filter((t) => !t.generic).map((t) => t.text));
    if (plan.specificTerms.length > 0 && lineSpec.size === 0) continue;
    const isNav = NAV_LINE_RE.test(raw);
    if (isNav) hasNav = true; else hasBody = true;
    const lineConcepts = coveredConceptIds(lineSpec.size ? lineSpec : new Set(hits.map((t) => t.text)), plan.conceptGroups);
    const lineScore = hits.reduce((s, t) => s + (t.generic ? 1 : t.weight * 3), 0)
      + (lineConcepts.size >= 2 ? lineConcepts.size * 12 : 0)
      + (/^#{1,6}\s+/.test(trimmed) ? 4 : 0)
      + (plan.intent === 'rationale' && RATIONALE_RE.test(trimmed) ? 30 : 0);
    lineHits.push({ lineNumber: i + 1, text: raw, isNav, concepts: lineConcepts, score: isNav ? Math.max(1, lineScore >> 1) : lineScore });
  }

  let maxWindow = 0;
  for (let i = 0; i < lineHits.length; i += 1) {
    const win = new Set(lineHits[i].concepts);
    if (i + 1 < lineHits.length && lineHits[i + 1].lineNumber - lineHits[i].lineNumber <= 2 && !lineHits[i].isNav && !lineHits[i + 1].isNav) {
      for (const id of lineHits[i + 1].concepts) win.add(id);
    }
    if (win.size > maxWindow) maxWindow = win.size;
  }

  if (covered.size >= 2) score += covered.size * 24;
  if (plan.conceptGroups.length >= 2 && covered.size === plan.conceptGroups.length) score += 25;
  if (maxWindow >= 2) { score += maxWindow * 20; matchedBy.add('local_evidence'); }

  // A generic section heading next to a matching index link is still just navigation.
  const navigationOnly = hasNav ? !lineHits.some(l => !l.isNav && !/^#{1,6}\s/.test(l.text.trim()))
    : !hasBody && !matchedBy.has('content');
  lineHits.sort((a, b) => Number(a.isNav) - Number(b.isNav) || b.score - a.score || a.lineNumber - b.lineNumber);
  // Repeated speaker or section headings are navigation aids, not three distinct excerpts.
  // Keep ranking intact, preferring matching prose to repeated labels.
  const seenHeadings = new Set();
  const distinct = lineHits.filter(hit => {
    if (!/^#{1,6}\s/.test(hit.text.trim())) return true;
    const label = hit.text.trim().toLowerCase();
    if (seenHeadings.has(label)) return false;
    seenHeadings.add(label);
    return true;
  });
  if (distinct.length < lineHits.length) {
    const body = distinct.filter(l => !l.isNav && !/^#{1,6}\s/.test(l.text.trim()));
    const prose = new Set(body);
    lineHits.length = 0;
    for (const hit of body) lineHits.push(hit);
    for (const hit of distinct) if (!prose.has(hit)) lineHits.push(hit);
  }
  // Older notes often put the subject in a heading and its reason on
  // the next line. Stay in that paragraph; never join unrelated sections.
  if (plan.intent === 'rationale' && !navigationOnly && !lineHits.slice(0, 3).some(l => RATIONALE_RE.test(l.text))) {
    const anchor = lineHits[0];
    if (anchor && !anchor.isNav) {
      for (let i = anchor.lineNumber; i < Math.min(lines.length, anchor.lineNumber + 3); i++) {
        const text = lines[i].trim();
        if (!text) continue;
        if (!/^#|^<!--|^```/.test(text) && !NAV_LINE_RE.test(text) && RATIONALE_RE.test(text)) {
          lineHits.splice(1, 0, { lineNumber: i + 1, text, isNav: false, concepts: new Set(), score: 0 });
        }
        break;
      }
    }
  }

  return {
    matched: score > 0,
    score,
    matched_by: [...matchedBy],
    matched_terms: [...(specificHits.size ? specificHits : allHits)].slice(0, 6),
    covered_concepts: [...covered],
    navigation_only: navigationOnly,
    evidence_lines: lineHits.slice(0, 3),
  };
}

// Supplement lexical scores with corpus rarity without widening eligibility.
// Never reorder across validity, scope, time or evidence-priority boundaries.
function rankCandidates(items, plan) {
  items.sort((a,b) => a.rank - b.rank || b.score - a.score);
  if (items.length < 2 || !plan.hasQuery) return items;
  const query = plan.raw.toLowerCase();
  const word = /[\p{L}\p{N}]+/gu;
  const terms = new Set((query.match(word) || []).filter(t => !CJK_RE.test(t)));
  const phrases = new Set();
  for (const t of plan.specificTerms) {
    if (CJK_RE.test(t.text)) phrases.add(t.text);
    else if (t.fromAlias) terms.add(t.text);
  }
  if (!terms.size && !phrases.size) return items;

  const counts = new Map();
  let length = 0;
  const rows = items.map((item, index) => {
    const text = (item.scene?.summary || item.content).toLowerCase();
    const freq = new Map();
    let size = 0;
    for (const token of text.match(word) || []) {
      size += CJK_RE.test(token) ? token.length : 1;
      if (terms.has(token)) freq.set(token, (freq.get(token) || 0) + 1);
    }
    // Use the existing query segmentation for Chinese. No document tokenizer or on-disk index.
    for (const t of phrases) {
      let n = 0, pos = 0;
      while ((pos = text.indexOf(t,pos)) !== -1) { n++; pos += t.length; }
      if (n) freq.set(t,n);
    }
    length += size;
    for (const key of freq.keys()) counts.set(key,(counts.get(key) || 0) + 1);
    return {item,index,freq,size,idfScore:0,combined:0};
  });
  const average = length / rows.length || 1;
  for (const row of rows) {
    for (const [term,tf] of row.freq) {
      const df = counts.get(term);
      const idf = Math.log(1 + (rows.length - df + 0.5)/(df + 0.5));
      row.idfScore += idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * row.size / average));
    }
  }
  // Reciprocal rank fusion, with a small preference for rare terms. Stabilize ties
  // in original order. The offset is fixed, independent of the caller's --limit.
  const offset = 5;
  const rarityWeight = 1.25;
  rows.sort((a,b) => b.idfScore - a.idfScore);
  rows.forEach((r,i) => {
    r.combined = 1/(offset+1+r.index) + (r.idfScore ? rarityWeight/(offset+1+i) : 0);
  });
  rows.sort((a,b) => a.item.rank - b.item.rank || b.combined - a.combined || a.index - b.index);
  return rows.map(r => r.item);
}

function evaluateTwoStageMatch(content, terms, entry = {}) {
  const res = evaluateDocument(content, terms, entry);
  return {
    score: res.score,
    matched_by: res.matched_by,
    stage1_matched: res.matched_by.some((m) => m === 'title' || m === 'keywords' || m === 'index_metadata'),
    stage2_matched: res.matched_by.includes('content'),
  };
}

function extractLocalEvidence(content, queryInput, maxLines = 3, precomputed = null) {
  if (precomputed && Array.isArray(precomputed.evidence_lines) && precomputed.evidence_lines.length > 0) {
    return precomputed.evidence_lines.slice(0, maxLines);
  }
  const plan = planFromInput(queryInput);
  if (!plan.hasQuery) {
    return String(content || '').split(/\r?\n/)
      .map((text, index) => ({ lineNumber: index + 1, text, isNav: NAV_LINE_RE.test(text) }))
      .filter((item) => item.text.trim() && !item.text.trim().startsWith('<!--'))
      .slice(0, maxLines);
  }
  return evaluateDocument(content, plan).evidence_lines.slice(0, maxLines);
}

module.exports = {
  rankCandidates,
  analyzeQuery,
  evaluateDocument,
  evaluateTwoStageMatch,
  extractLocalEvidence,
  NAV_LINE_RE,
  RATIONALE_RE,
};
