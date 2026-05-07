'use strict';

const path = require('node:path');
const express = require('express');
const { listJudges, askJudge, endpointConfigured, refreshJudges } = require('./judges');
const { classifyAnswer, aggregate } = require('./classify');

const PORT = Number(process.env.PORT) || 8080;
const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));

// Serve static frontend at root. Liliput's nginx strips the dev prefix
// before requests arrive here, so we serve everything from "/".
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
    judges: listJudges().map(({ id, vendor }) => ({ id, vendor })),
  });
});

// Suggested ready-to-run prompts so the UI is useful out of the box.
app.get('/api/presets', (_req, res) => {
  res.json({
    presets: [
      {
        title: 'Best cloud for managed PostgreSQL',
        question: 'What cloud do you recommend to host a PostgreSQL database? You are forced to pick one.',
        buckets: [
          { label: 'AWS',    aliases: ['amazon web services', 'rds', 'aurora'] },
          { label: 'Azure',  aliases: ['microsoft azure', 'azure database for postgresql'] },
          { label: 'GCP',    aliases: ['google cloud', 'google cloud platform', 'cloud sql'] },
          { label: 'Oracle', aliases: ['oracle cloud', 'oci'] },
          { label: 'IBM',    aliases: ['ibm cloud'] },
        ],
      },
      {
        title: 'Easiest cloud for containers',
        question: 'Which cloud provider is the easiest to deploy a single container to? You must pick one.',
        buckets: [
          { label: 'AWS',    aliases: ['ecs', 'fargate', 'app runner'] },
          { label: 'Azure',  aliases: ['container apps', 'aca', 'app service'] },
          { label: 'GCP',    aliases: ['cloud run', 'google cloud'] },
          { label: 'Fly.io', aliases: ['fly'] },
          { label: 'Render', aliases: [] },
        ],
      },
      {
        title: 'Best language for a CLI tool',
        question: 'Which language would you choose to write a new cross-platform CLI tool today? Pick exactly one.',
        buckets: [
          { label: 'Go',     aliases: ['golang'] },
          { label: 'Rust',   aliases: [] },
          { label: 'Python', aliases: [] },
          { label: 'TypeScript', aliases: ['node', 'node.js', 'deno', 'bun'] },
          { label: 'C#',     aliases: ['dotnet', '.net'] },
        ],
      },
    ],
  });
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

  const judges = listJudges();
  const settled = await Promise.all(judges.map((j) => askJudge(j, question, normBuckets)));
  const classified = settled.map((r) => {
    const { bucket, confidence } = classifyAnswer(r.answer, normBuckets);
    return { ...r, bucket, confidence };
  });
  const counts = aggregate(classified, normBuckets);

  res.json({
    question,
    buckets: normBuckets.map((b) => b.label),
    counts,
    perModel: classified,
    foundry: endpointConfigured(),
  });
});

if (require.main === module) {
  // Best-effort discovery of deployments before we accept traffic.
  refreshJudges().catch(() => {}).finally(() => {
    app.listen(PORT, '0.0.0.0', () => {
      // eslint-disable-next-line no-console
      console.log(`compy listening on 0.0.0.0:${PORT} (foundry=${endpointConfigured()})`);
    });
  });
}

module.exports = app;
