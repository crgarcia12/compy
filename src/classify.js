'use strict';

// Classify a free-text model answer into one of a fixed set of buckets.
function classifyAnswer(text, buckets) {
  if (!text || typeof text !== 'string') return { bucket: 'OTHER', confidence: 0 };
  const lower = text.toLowerCase();

  let best = { bucket: 'OTHER', score: 0 };
  for (const b of buckets) {
    const aliases = [b.label, ...(b.aliases || [])];
    let score = 0;
    for (const a of aliases) {
      const needle = a.toLowerCase();
      if (!needle) continue;
      const re = new RegExp(`(^|[^a-z0-9])${escapeRe(needle)}([^a-z0-9]|$)`, 'g');
      const matches = lower.match(re);
      if (matches) score += matches.length;
    }
    if (score > best.score) best = { bucket: b.label, score };
  }
  return { bucket: best.bucket, confidence: best.score };
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function aggregate(perModel, buckets) {
  const counts = Object.fromEntries(buckets.map((b) => [b.label, 0]));
  counts.OTHER = 0;
  for (const r of perModel) {
    const key = counts[r.bucket] !== undefined ? r.bucket : 'OTHER';
    counts[key] += 1;
  }
  return counts;
}

module.exports = { classifyAnswer, aggregate };
