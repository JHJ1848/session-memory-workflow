'use strict';

function classifyDocumentRole(projectPath, isMemory = false) {
  if (isMemory) return 'main_memory';
  const norm = String(projectPath || '').replace(/\\/g, '/').toLowerCase();
  if (norm === 'docs/memory.md' || norm === 'memory.md' || norm.endsWith('/memory.md')) return 'main_memory';
  if (norm.startsWith('docs/memory/')) return 'topic';
  if (norm.startsWith('docs/api/')) return 'api';
  if (norm.startsWith('docs/change/')) return 'change_record';
  return 'document';
}

function normalizeSceneState(state) {
  return state === 'needs-review' ? 'needs_review' : (state || null);
}

// Conservative status: degraded scene states always win; legacy frameworks never claim active.
function determineEvidenceStatus({ role, frameworkStatus, scene = null, navigationOnly = false, isTarget = false, isDefault = false }) {
  const legacy = frameworkStatus === 'kept_legacy_memory';
  const sceneState = scene && scene.validity && scene.validity.length ? normalizeSceneState(scene.validity[0]) : null;

  if (sceneState && sceneState !== 'active') return sceneState;
  if (navigationOnly && !isTarget && !isDefault) return 'navigation_only';
  if (legacy) return role === 'change_record' ? 'legacy_history' : 'legacy_unmanaged';
  if (sceneState === 'active') return 'active';
  if (role === 'change_record') return 'historical';
  return (isTarget || isDefault) ? 'direct_read' : 'active';
}

function statusRank(role, evidenceStatus, titleMatched) {
  if (evidenceStatus === 'active') return (role === 'topic' || role === 'api' || (role === 'main_memory' && titleMatched)) ? 0 : 1;
  if (evidenceStatus === 'pending_acceptance') return 1;
  if (evidenceStatus === 'needs_review') return 2;
  if (evidenceStatus === 'legacy_unmanaged') return (role === 'topic' || role === 'api' || (role === 'main_memory' && titleMatched)) ? 3 : 4;
  if (evidenceStatus === 'superseded' || evidenceStatus === 'historical' || evidenceStatus === 'legacy_history') return 5;
  if (evidenceStatus === 'navigation_only') return 6;
  return 4;
}

const HISTORY = new Set(['superseded', 'historical', 'legacy_history']);

// Use the same priorities for scenes in a file and documents across modules.
function computeCandidateRank({ role, evidenceStatus, titleMatched = false, plan = {}, basis = {}, coverage = 0 }) {
  if (evidenceStatus === 'navigation_only') return 1000;
  let rank = statusRank(role, evidenceStatus, titleMatched);
  if (plan.intent === 'rationale' && basis.rationale) rank -= 20;
  // A reason for today's rule is not the reason for a previous rule.
  if (plan.preferHistory && HISTORY.has(evidenceStatus)) rank -= 30;
  if (coverage < (plan.conceptGroups?.length || 0)) rank += 60;
  if (plan.asOf && basis.period !== 'within') rank += basis.period === 'outside' ? 200 : 100;
  if (plan.scope && basis.scope_match !== 'exact') rank += basis.scope_match === 'different' ? 400 : 300;
  return rank;
}

const STATUS_LABELS = {
  not_yet_effective: '[尚未生效]',
  pending_acceptance: '[待验收]',
  reference_only: '[关联线索，未直接命中]',
  legacy_unmanaged: '[旧框架未受管]',
  legacy_history: '[旧框架历史变更]',
  historical: '[历史变更]',
  superseded: '[已替代]',
  needs_review: '[待复核]',
  navigation_only: '[仅索引导航]',
};

function statusPrefixLabel(evidenceStatus) {
  return STATUS_LABELS[evidenceStatus] || '';
}

function findMissingConcepts(documents, queryPlan) {
  if (!queryPlan || !Array.isArray(queryPlan.conceptGroups) || queryPlan.conceptGroups.length < 2) return [];
  const covered = new Set();
  for (const doc of documents) {
    const terms = new Set(doc.matched_terms || []);
    for (const id of doc._covered_concepts || []) covered.add(id);
    for (const g of queryPlan.conceptGroups) {
      if (g.terms.some((t) => terms.has(t))) covered.add(g.id);
    }
  }
  return queryPlan.conceptGroups.filter((g) => !covered.has(g.id)).map((g) => g.key);
}

function buildQueryVerdict({ documents = [], queryPlan, frameworkStatus = 'ready', isTarget = false, isTree = false, treeHasMatches = false }) {
  documents = documents.filter(d => d.evidence_status !== 'reference_only');
  const explicitQuery = Boolean(queryPlan && queryPlan.explicitQuery);
  const matchedTerms = [...new Set(documents.flatMap((d) => d.matched_terms || []))].slice(0, 8);
  // Neither navigation labels nor out-of-scope records can complete a
  // condition that was missing from the selected evidence.
  const evidence = documents.filter(d => d.evidence_status !== 'navigation_only'
    && (!queryPlan?.asOf || d.basis?.period === 'within')
    && (!queryPlan?.scope || d.basis?.scope_match === 'exact')
    && (queryPlan?.intent !== 'status_check' || !HISTORY.has(d.evidence_status)));
  const missingTerms = documents.length > 0 && !isTarget && !isTree
    ? findMissingConcepts(evidence.length ? evidence : documents, queryPlan) : [];
  const legacy = frameworkStatus === 'kept_legacy_memory';
  const gaps = [];

  let outcome;
  let nextStep;

  if (isTarget || (!explicitQuery && !isTree)) {
    outcome = legacy ? 'legacy_unmanaged' : 'direct_read';
    nextStep = legacy
      ? '结果来自旧框架未受管文档（--mode keep）；核对当前代码或按需通过 memory-init 迁移。'
      : '已直接读取指定文档；请核对适用范围与验证边界。';
  } else if (isTree) {
    outcome = treeHasMatches ? (legacy ? 'legacy_unmanaged' : 'matched') : 'no_match';
    nextStep = treeHasMatches
      ? '已返回匹配索引树；按需用 --target 读取专题正文。'
      : '索引树未命中匹配分支；可换关键词、加 --alias 或用 --target 查看主记忆。';
  } else if (documents.length === 0) {
    outcome = 'no_match';
    nextStep = '未找到匹配文本线索；可换关键词、补充 --alias 或用 --target 查看主记忆与专题，切勿推定为现行结论。';
  } else {
    const statuses = new Set(documents.map((d) => d.evidence_status));
    const onlyNav = [...statuses].every((s) => s === 'navigation_only');
    const onlyHistory = [...statuses].every((s) => HISTORY.has(s) || s === 'navigation_only');
    const hasActive = statuses.has('active');
    const hasNeedsReview = statuses.has('needs_review');
    const first = documents[0];
    const basis = first.basis || {};
    if (basis.conflict) gaps.push('记录元数据冲突或日期无效');
    if (basis.overlap) gaps.push('同范围、同名记录的决定不同，需核对适用版本');
    if (basis.chain_issue) gaps.push('替代链需要核实：' + ({
      cycle:'循环引用', ambiguous:'同一链接存在多个或不明确的目标', scope:'适用范围不同', inactive:'末端并非现行记录',
      untrusted:'外部来源不能确定替代关系', unstructured:'目标缺少受控场景'
    })[basis.chain_issue]);
    if (basis.successor_missing) gaps.push('未找到已登记的替代记录');
    if (queryPlan.scope && basis.scope_match !== 'exact') gaps.push('缺少指定范围的证据');
    if (queryPlan.asOf && basis.period !== 'within') gaps.push('缺少覆盖指定日期的有效期证据');
    if (queryPlan.preferHistory && !queryPlan.asOf && !HISTORY.has(first.evidence_status)) gaps.push('未确认历史版本');
    if (queryPlan.intent === 'status_check' && HISTORY.has(first.evidence_status)) gaps.push('缺少同等匹配的现行证据');
    if (queryPlan.intent === 'rationale' && !basis.rationale) gaps.push('未找到明确决策依据');
    if (first.evidence_status === 'not_yet_effective') gaps.push('尚未生效');
    if (basis.abridged) gaps.push('长场景有省略，可用 --target 和 --scene 按标题核对');
    if (basis.unresolved) gaps.push('存在临时措施或未查明事项，请核对原文');
    if (basis.pending || first.evidence_status === 'pending_acceptance') gaps.push('待验收');

    if (onlyNav) {
      outcome = 'navigation_only';
      nextStep = '仅命中索引链接，未读取正文；请用 --target 查看对应文档。';
    } else if (basis.conflict || basis.overlap || basis.chain_issue === 'cycle' || basis.chain_issue === 'ambiguous') {
      outcome = 'needs_review';
      nextStep = '请核对冲突记录，不自动选择其中一条。';
    } else if ((queryPlan.asOf && basis.period !== 'within') || (queryPlan.scope && basis.scope_match !== 'exact')) {
      outcome = 'partial';
      nextStep = '请核对适用范围和日期，不能据此认定当时状态。';
    } else if (onlyHistory) {
      outcome = 'history_only';
      nextStep = '仅命中历史或已替代记录，不能据此声称现行状态；请核对当前专题或代码。';
    } else if (missingTerms.length > 0) {
      outcome = 'partial';
      nextStep = `仅命中部分线索，关键条件未覆盖（${missingTerms.join('、')}）；不能据此断言现行结论，请核对代码或用 --target 细查。`;
    } else if (legacy) {
      outcome = 'legacy_unmanaged';
      nextStep = '结果来自旧框架未受管文档（--mode keep），无受控有效性保障；请核对当前代码或经 memory-init 迁移。';
    } else if (first.evidence_status === 'needs_review') {
      outcome = 'needs_review';
      nextStep = '请核对当前代码或测试。';
    } else if (gaps.length) {
      outcome = 'partial';
      nextStep = '请核对原始记录或补充证据。';
    } else if (hasActive) {
      outcome = 'matched';
      nextStep = '已找到相关文本线索（不等同于业务已验收）；请结合适用范围或代码核实，按需用 --target 或 --full 查看详情。';
    } else if (hasNeedsReview) {
      outcome = 'needs_review';
      nextStep = '命中的记录已标记待复核，不能直接视为已验证现状；请结合当前代码或测试核对。';
    } else {
      outcome = 'matched';
      nextStep = '已找到相关文本线索；按需用 --target 或 --full 查看详情。';
    }
  }

  return {
    outcome,
    evidence_basis: {
      framework: frameworkStatus,
      intent: queryPlan ? queryPlan.intent : 'lookup',
      ...(queryPlan?.asOf ? { as_of: queryPlan.asOf } : {}),
      support: outcome === 'needs_review' ? 'review' : outcome === 'matched' ? 'relevant' : 'insufficient',
      ...(gaps.length ? { gaps } : {}),
      matched_terms: matchedTerms,
      ...(missingTerms.length ? { missing_terms: missingTerms } : {}),
    },
    missing_terms: missingTerms,
    next_step: gaps.length ? `${gaps.join('，')}。${nextStep}` : nextStep,
  };
}

module.exports = {
  classifyDocumentRole,
  determineEvidenceStatus,
  computeCandidateRank,
  statusPrefixLabel,
  buildQueryVerdict,
};
