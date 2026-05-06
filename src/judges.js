'use strict';

const https = require('node:https');
const http = require('node:http');

// Catalog of "judges" — virtual personas representing models from AI Foundry.
// In production each maps to a real deployment in your AI Foundry project.
// When AZURE_AI_FOUNDRY_ENDPOINT + AZURE_AI_FOUNDRY_KEY are set we call them
// for real; otherwise we fall back to deterministic simulated answers so the
// app is fully demoable without spending tokens.
const JUDGES = [
  { id: 'gpt-4o',           vendor: 'OpenAI',     deployment: 'gpt-4o' },
  { id: 'gpt-4o-mini',      vendor: 'OpenAI',     deployment: 'gpt-4o-mini' },
  { id: 'gpt-5-mini',       vendor: 'OpenAI',     deployment: 'gpt-5-mini' },
  { id: 'o3-mini',          vendor: 'OpenAI',     deployment: 'o3-mini' },
  { id: 'phi-4',            vendor: 'Microsoft',  deployment: 'phi-4' },
  { id: 'mistral-large',    vendor: 'Mistral',    deployment: 'mistral-large-2407' },
  { id: 'llama-3.3-70b',    vendor: 'Meta',       deployment: 'llama-3-3-70b-instruct' },
  { id: 'cohere-command-r', vendor: 'Cohere',     deployment: 'cohere-command-r-plus' },
];

function listJudges() { return JUDGES.map((j) => ({ id: j.id, vendor: j.vendor })); }

function endpointConfigured() {
  return Boolean(process.env.AZURE_AI_FOUNDRY_ENDPOINT && process.env.AZURE_AI_FOUNDRY_KEY);
}

// Real call to Azure AI Foundry / Azure OpenAI compatible endpoint.
// Endpoint shape (Azure OpenAI): https://<name>.openai.azure.com
async function askFoundry(judge, question, buckets) {
  const endpoint = process.env.AZURE_AI_FOUNDRY_ENDPOINT.replace(/\/$/, '');
  const apiVersion = process.env.AZURE_AI_FOUNDRY_API_VERSION || '2024-10-21';
  const url = `${endpoint}/openai/deployments/${encodeURIComponent(judge.deployment)}/chat/completions?api-version=${apiVersion}`;
  const bucketList = buckets.map((b) => b.label).join(', ');
  const body = JSON.stringify({
    messages: [
      { role: 'system', content:
        `You are a decisive expert. Pick exactly ONE option from this list: [${bucketList}]. ` +
        `Answer with the option name on the first line, then a one-sentence reason.` },
      { role: 'user', content: question },
    ],
    temperature: 0.2,
    max_tokens: 120,
  });
  const res = await httpJson(url, {
    method: 'POST',
    headers: {
      'api-key': process.env.AZURE_AI_FOUNDRY_KEY,
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(body),
    },
    body,
    timeoutMs: 20000,
  });
  const text = res?.choices?.[0]?.message?.content || '';
  return text.trim();
}

// Deterministic simulator so the app works offline.
function simulateAnswer(judge, question, buckets) {
  if (!buckets.length) return 'I have no opinion.';
  const seed = hash(`${judge.id}::${question}`);
  // Bias each judge toward a different bucket so charts look interesting.
  const vendorBias = { OpenAI: 0, Microsoft: 0, Mistral: 1, Meta: 1, Cohere: 2 };
  const bias = vendorBias[judge.vendor] ?? 0;
  const idx = (seed + bias) % buckets.length;
  const pick = buckets[idx];
  const flavour = [
    'It has the strongest managed offering and the broadest regional footprint.',
    'Mature tooling, generous free tier and great docs win it for me.',
    'Best price-performance for this use case in my experience.',
    'Tightest integration with the surrounding ecosystem you described.',
  ][seed % 4];
  return `${pick.label}. ${flavour}`;
}

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h | 0);
}

function httpJson(url, opts) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, {
      method: opts.method,
      headers: opts.headers,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 400) return reject(new Error(`HTTP ${res.statusCode}: ${raw.slice(0, 200)}`));
        try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('Invalid JSON: ' + e.message)); }
      });
    });
    req.on('error', reject);
    if (opts.timeoutMs) req.setTimeout(opts.timeoutMs, () => req.destroy(new Error('timeout')));
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

async function askJudge(judge, question, buckets) {
  if (endpointConfigured()) {
    try {
      const text = await askFoundry(judge, question, buckets);
      return { id: judge.id, vendor: judge.vendor, answer: text, source: 'foundry' };
    } catch (err) {
      return { id: judge.id, vendor: judge.vendor,
        answer: simulateAnswer(judge, question, buckets),
        source: 'simulated', error: String(err.message || err) };
    }
  }
  return { id: judge.id, vendor: judge.vendor,
    answer: simulateAnswer(judge, question, buckets),
    source: 'simulated' };
}

module.exports = { JUDGES, listJudges, askJudge, endpointConfigured };
