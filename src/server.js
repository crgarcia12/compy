'use strict';

const path = require('node:path');
const express = require('express');
const { listJudges, askJudge, endpointConfigured, refreshJudges, buildPrompt } = require('./judges');
const { classifyAnswer, aggregate } = require('./classify');
const history = require('./history');

const PORT = Number(process.env.PORT) || 8080;
const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

app.use(express.static(path.join(__dirname, '..', 'public'), {
  index: 'index.html',
  extensions: ['html'],
}));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, foundry: endpointConfigured() });
});

app.get('/api/judges', (_req, res) => {
  res.json({
    foundry: endpointConfigured(),
    judges: listJudges().map(({ id, alias, vendor, provider, deployment }) =>
      ({ id, alias, vendor, provider, deployment })),
  });
});

app.get('/api/history', async (_req, res) => {
  try {
    const items = await history.list();
    res.json({ entries: items });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

app.get('/api/history/:id', async (req, res) => {
  try {
    const entry = await history.get(req.params.id);
    if (!entry) return res.status(404).json({ error: 'not found' });
    res.json(entry);
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

app.post('/api/compare', async (req, res) => {
  const { question, buckets } = req.body || {};
  if (typeof question !== 'string' || !question.trim()) {
    return res.status(400).json({ error: 'question is required' });
  }
  if (!Array.isArray(buckets) || buckets.length < 2) {
    return res.status(400).json({ error: 'buckets must be an array of at least 2 options' });
  }
  const normBuckets = buckets
    .map((b) => (typeof b === 'string' ? { label: b, aliases: [] } : b))
    .filter((b) => b && typeof b.label === 'string' && b.label.trim())
    .slice(0, 12);
  if (normBuckets.length < 2) {
    return res.status(400).json({ error: 'need at least 2 valid buckets' });
  }

  const prebuilt = buildPrompt(question, normBuckets);
  const judges = listJudges();
  const settled = await Promise.all(judges.map((j) => askJudge(j, question, normBuckets, prebuilt)));
  const rows = settled.map((r) => {
    const isError = r.source === 'error' || Boolean(r.error);
    const { bucket, confidence } = isError
      ? { bucket: 'ERROR', confidence: 0 }
      : classifyAnswer(r.answer, normBuckets);
    return {
      model: r.id,
      alias: r.alias || r.id,
      vendor: r.vendor,
      provider: r.provider,
      deployment: r.deployment,
      bucket,
      confidence,
      answer: r.answer,
      prompt: r.prompt,
      source: r.source,
      durationMs: r.durationMs ?? null,
      ...(r.error ? { error: r.error } : {}),
    };
  });
  // Aggregate over voting rows only — ERROR rows do not get a vote.
  const votingRows = rows.filter((r) => r.bucket !== 'ERROR');
  const counts = aggregate(votingRows, normBuckets);

  const result = {
    question,
    buckets: normBuckets.map((b) => b.label),
    counts,
    rows,
    perModel: rows, // backward-compat with older clients/tests
    prompt: prebuilt.promptText,
    foundry: endpointConfigured(),
  };

  let stored;
  try {
    stored = await history.add(result);
  } catch (e) {
    // Persistence is best-effort — never fail the request because of it.
    stored = { id: '', createdAt: new Date().toISOString() };
  }

  res.json({ id: stored.id, createdAt: stored.createdAt, ...result });
});

if (require.main === module) {
  refreshJudges().catch(() => {}).finally(() => {
    app.listen(PORT, '0.0.0.0', () => {
      // eslint-disable-next-line no-console
      console.log(`compy listening on 0.0.0.0:${PORT} (foundry=${endpointConfigured()})`);
    });
  });
}

module.exports = app;
