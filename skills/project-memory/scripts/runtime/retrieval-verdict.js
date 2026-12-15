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

function computeCandidateRank({ role, evidenceStatus, titleMatched = false }) {
  if (evidenceStatus === 'active') return (role === 'topic' || role === 'api' || (role === 'main_memory' && titleMatched)) ? 0 : 1;
  if (evidenceStatus === 'needs_review') return 2;
  if (evidenceStatus === 'legacy_unmanaged') return (role === 'topic' || role === 'api' || (role === 'main_memory' && titleMatched)) ? 3 : 4;
  if (evidenceStatus === 'superseded' || evidenceStatus === 'historical' || evidenceStatus === 'legacy_history') return 5;
  if (evidenceStatus === 'navigation_only') return 6;
  return 4;
}

const STATUS_LABELS = {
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
  const explicitQuery = Boolean(queryPlan && queryPlan.explicitQuery);
  const matchedTerms = [...new Set(documents.flatMap((d) => d.matched_terms || []))].slice(0, 8);
  const missingTerms = documents.length > 0 && !isTarget && !isTree ? findMissingConcepts(documents, queryPlan) : [];
  const legacy = frameworkStatus === 'kept_legacy_memory';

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
    const onlyHistory = [...statuses].every((s) => s === 'historical' || s === 'superseded' || s === 'legacy_history');
    const hasActive = statuses.has('active');
    const hasNeedsReview = statuses.has('needs_review');

    if (onlyNav) {
      outcome = 'navigation_only';
      nextStep = '仅命中索引链接，未读取正文；请用 --target 查看对应文档。';
    } else if (onlyHistory) {
      outcome = 'history_only';
      nextStep = '仅命中历史或已替代记录，不能据此声称现行状态；请核对当前专题或代码。';
    } else if (missingTerms.length > 0) {
      outcome = 'partial';
      nextStep = `仅命中部分线索，关键条件未覆盖（${missingTerms.join('、')}）；不能据此断言现行结论，请核对代码或用 --target 细查。`;
    } else if (legacy) {
      outcome = 'legacy_unmanaged';
      nextStep = '结果来自旧框架未受管文档（--mode keep），无受控有效性保障；请核对当前代码或经 memory-init 迁移。';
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
      matched_terms: matchedTerms,
      ...(missingTerms.length ? { missing_terms: missingTerms } : {}),
    },
    missing_terms: missingTerms,
    next_step: nextStep,
  };
}

module.exports = {
  classifyDocumentRole,
  determineEvidenceStatus,
  computeCandidateRank,
  statusPrefixLabel,
  buildQueryVerdict,
};
