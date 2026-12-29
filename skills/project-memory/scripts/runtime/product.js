'use strict';

const { createHash } = require('node:crypto');
const { fs, path, assertSafeProjectFile, ensureSafeDocsDirectory, readText, writeTextAtomic } = require('./filesystem');
const { withLock } = require('./lock');
const { secretKinds } = require('./secret-inspection');

const PRODUCT = 'docs/PRODUCT.md';
const title = '# 产品现状';
const placeholder = '待补充。请用两三句话写清服务对象、已能完成的事情和当前限制。';

function checkedSummary(input) {
  const value = typeof input === 'string' ? input.trim() : '';
  if (!value || value.length > 300 || /[\r\n\u0000-\u001f]/u.test(value) || secretKinds(value).length) {
    throw Error('产品概述须为不含凭据的单段短文，最长 300 字。');
  }
  return value;
}

function readProduct(root) {
  const file = assertSafeProjectFile(root, path.join(root, PRODUCT), false);
  const source = { path: PRODUCT, trust_level: 'project_data' };
  if (!fs.existsSync(file)) return { ...source, status: 'missing', revision: 'new' };
  if (fs.statSync(file).size > 4096) return { ...source, status: 'manual' };
  const content = readText(file);
  const lines = content.trim().split(/\r?\n/).filter(s => s.trim());
  if (lines.length !== 2 || lines[0] !== title || lines[1].length > 300 || secretKinds(lines[1]).length) {
    return { ...source, status: 'manual' };
  }
  const revision = createHash('sha256').update(content).digest('hex').slice(0, 16);
  return lines[1] === placeholder ? { ...source, status: 'draft', revision }
    : { ...source, status: 'ready', revision, summary: lines[1] };
}

function saveProduct(root, options, createOnly = false) {
  const summary = checkedSummary(createOnly ? options.product ?? placeholder : options.summary);
  if (!createOnly && (!options.confirmed || !options.revision)) throw Error('更新产品现状需 --confirmed 和上次读取的 --revision。');
  const file = path.join(ensureSafeDocsDirectory(root), 'PRODUCT.md');
  assertSafeProjectFile(root, file + '.lock', false);
  return withLock(file + '.lock', () => {
    const current = readProduct(root);
    if (createOnly && current.status !== 'missing') return current;
    if (current.status === 'manual' || (!createOnly && current.revision !== options.revision)) {
      throw Error('概述格式不同或版本已变化，请重新核对原文，未覆盖。');
    }
    const content = title + '\n\n' + summary + '\n';
    if (current.status === 'missing') fs.writeFileSync(file, content, { flag: 'wx' });
    else if (summary !== current.summary) writeTextAtomic(file, content);
    return readProduct(root);
  });
}

module.exports = { checkedSummary, readProduct, saveProduct };
