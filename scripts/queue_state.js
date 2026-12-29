'use strict';

// Legacy state and status are aliases. A disagreement cannot authorize a dispatch.
function queueState(item) {
  const normalize = value => value === 'canceled' ? 'cancelled' : value;
  const left = normalize(item?.state);
  const right = normalize(item?.status);
  return left && right && left !== right ? 'conflict' : right || left || 'unknown';
}

module.exports = { queueState };
