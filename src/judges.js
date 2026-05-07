'use strict';

const https = require('node:https');
const http = require('node:http');

// Catalog of "judges" — virtual personas representing models from AI Foundry.
// The list is dynamic:
//   • If AZURE_AI_FOUNDRY_DEPLOYMENTS is set (comma-separated list of
//     deployment names), use exactly those.
//   • Else if AZURE_AI_FOUNDRY_ENDPOINT/KEY are set, the list is discovered
//     from the running Foundry account at startup (and refreshed every 5 min).
//   • Else fall back to a curated default catalog used by the simulator.
const DEFAULT_JUDGES = [
  { id: 'gpt-4o',           vendor: 'OpenAI',     deployment: 'gpt-4o' },
  { id: 'gpt-4o-mini',      vendor: 'OpenAI',     deployment: 'gpt-4o-mini' },
  { id: 'gpt-5-mini',       vendor: 'OpenAI',     deployment: 'gpt-5-mini' },
  { id: 'o3-mini',          vendor: 'OpenAI',     deployment: 'o3-mini' },
  { id: 'phi-4',            vendor: 'Microsoft',  deployment: 'phi-4' },
  { id: 'mistral-large',    vendor: 'Mistral',    deployment: 'mistral-large-2407' },
  { id: 'llama-3.3-70b',    vendor: 'Meta',       deployment: 'llama-3-3-70b-instruct' },
  { id: 'cohere-command-r', vendor: 'Cohere',     deployment: 'cohere-command-r-plus' },
];

let cachedJudges = DEFAULT_JUDGES.slice();
let lastDiscoveryAt = 0;

function hasKeyAuth() {
  return Boolean(process.env.AZURE_AI_FOUNDRY_KEY);
}

function hasSpAuth() {
  return Boolean(
    process.env.AZURE_AI_FOUNDRY_TENANT_ID &&
    process.env.AZURE_AI_FOUNDRY_CLIENT_ID &&
    process.env.AZURE_AI_FOUNDRY_CLIENT_SECRET
  );
}

function endpointConfigured() {
  return Boolean(process.env.AZURE_AI_FOUNDRY_ENDPOINT) && (hasKeyAuth() || hasSpAuth());
}

// AAD token cache for service-principal auth (subscriptions that forbid keys).
let _tokenCache = { token: null, expiresAt: 0 };
async function getAadToken() {
  const now = Date.now();
  if (_tokenCache.token && now < _tokenCache.expiresAt - 60_000) return _tokenCache.token;
  const tenant = process.env.AZURE_AI_FOUNDRY_TENANT_ID;
  const clientId = process.env.AZURE_AI_FOUNDRY_CLIENT_ID;
  const secret = process.env.AZURE_AI_FOUNDRY_CLIENT_SECRET;
  const scope = process.env.AZURE_AI_FOUNDRY_SCOPE || 'https://cognitiveservices.azure.com/.default';
  const url = `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`;
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: clientId,
    client_secret: secret,
    scope,
  }).toString();
  const res = await httpJson(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'content-length': Buffer.byteLength(body),
    },
    body,
    timeoutMs: 10000,
  });
  const json = res;
  if (!json.access_token) throw new Error('AAD token response missing access_token');
  _tokenCache = {
    token: json.access_token,
    expiresAt: now + (Number(json.expires_in || 3600) * 1000),
  };
  return _tokenCache.token;
}

async function authHeaders() {
  if (hasKeyAuth()) return { 'api-key': process.env.AZURE_AI_FOUNDRY_KEY };
  if (hasSpAuth()) {
    const tok = await getAadToken();
    return { authorization: `Bearer ${tok}` };
  }
  throw new Error('No Foundry credentials configured');
}

function vendorFor(modelName) {
  const m = modelName.toLowerCase();
  if (m.includes('gpt') || m.includes('o1') || m.includes('o3')) return 'OpenAI';
  if (m.includes('phi')) return 'Microsoft';
  if (m.includes('mistral') || m.includes('mixtral')) return 'Mistral';
  if (m.includes('llama')) return 'Meta';
  if (m.includes('cohere') || m.includes('command')) return 'Cohere';
  if (m.includes('deepseek')) return 'DeepSeek';
  if (m.includes('jamba')) return 'AI21';
  return 'Unknown';
}

// Discover deployments by hitting the data-plane /openai/deployments endpoint
// (works for AI Foundry / Azure OpenAI accounts).
async function discoverDeployments() {
  if (!endpointConfigured()) return null;
  const endpoint = process.env.AZURE_AI_FOUNDRY_ENDPOINT.replace(/\/$/, '');
  const apiVersion = process.env.AZURE_AI_FOUNDRY_API_VERSION || '2024-10-21';
  const url = `${endpoint}/openai/deployments?api-version=${apiVersion}`;
  try {
    const headers = await authHeaders();
    const res = await httpJson(url, {
      method: 'GET',
      headers,
      timeoutMs: 10000,
    });
    const items = res?.data || res?.value || [];
    const judges = items
      .map((d) => {
        const name = d.id || d.name;
        const model = d.model?.name || d.model || name;
        return name ? { id: name, vendor: vendorFor(String(model)), deployment: name } : null;
      })
      .filter(Boolean);
    return judges.length ? judges : null;
  } catch (e) {
    return null;
  }
}

async function refreshJudges() {
  const explicit = (process.env.AZURE_AI_FOUNDRY_DEPLOYMENTS || '').trim();
  if (explicit) {
    cachedJudges = explicit.split(',').map((s) => s.trim()).filter(Boolean).map((name) => ({
      id: name, vendor: vendorFor(name), deployment: name,
    }));
    lastDiscoveryAt = Date.now();
    return cachedJudges;
  }
  if (endpointConfigured()) {
    const discovered = await discoverDeployments();
    if (discovered) cachedJudges = discovered;
  }
  lastDiscoveryAt = Date.now();
  return cachedJudges;
}

function judges() {
  if (Date.now() - lastDiscoveryAt > 5 * 60 * 1000) {
    // fire-and-forget refresh; current request uses cached value
    refreshJudges().catch(() => {});
  }
  return cachedJudges;
}

function listJudges() { return judges().map((j) => ({ id: j.id, vendor: j.vendor, deployment: j.deployment })); }

// Real call to Azure AI Foundry / Azure OpenAI compatible endpoint.
// Endpoint shape (Azure OpenAI): https://<name>.openai.azure.com
async function askFoundry(judge, question, buckets) {
  const endpoint = process.env.AZURE_AI_FOUNDRY_ENDPOINT.replace(/\/$/, '');
  // o-series reasoning models require api-version >= 2024-12-01-preview.
  const isReasoning = /^o\d/i.test(judge.deployment);
  const defaultApiVersion = isReasoning ? '2024-12-01-preview' : '2024-10-21';
  const apiVersion = process.env.AZURE_AI_FOUNDRY_API_VERSION || defaultApiVersion;
  const url = `${endpoint}/openai/deployments/${encodeURIComponent(judge.deployment)}/chat/completions?api-version=${apiVersion}`;
  const bucketList = buckets.map((b) => b.label).join(', ');
  const payload = {
    messages: [
      { role: 'system', content:
        `You are a decisive expert. Pick exactly ONE option from this list: [${bucketList}]. ` +
        `Answer with the option name on the first line, then a one-sentence reason.` },
      { role: 'user', content: question },
    ],
  };
  if (isReasoning) {
    payload.max_completion_tokens = 400;
  } else {
    payload.temperature = 0.2;
    payload.max_tokens = 120;
  }
  const body = JSON.stringify(payload);
  const auth = await authHeaders();
  const res = await httpJson(url, {
    method: 'POST',
    headers: {
      ...auth,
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

module.exports = { DEFAULT_JUDGES, listJudges, askJudge, endpointConfigured, refreshJudges };
