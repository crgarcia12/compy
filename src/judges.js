'use strict';

const https = require('node:https');
const http = require('node:http');

// Catalog of "judges" — virtual personas representing models from AI Foundry.
//
// Each judge has:
//   id            — short alias used in UI / API (stable)
//   vendor        — display label (OpenAI, Microsoft, Mistral, …)
//   provider      — 'openai' | 'microsoft' | 'mistral' | 'meta' | 'cohere' | …
//                   drives which Foundry route is used (openai vs models)
//   deployment    — exact Azure deployment name on the Foundry account
//   apiPath       — 'openai' (Azure OpenAI route) or 'models' (Foundry
//                   serverless / Model Inference API)
const DEFAULT_JUDGES = [
  { id: 'gpt-4o',              vendor: 'OpenAI',    provider: 'openai',    deployment: 'gpt-4o',                       apiPath: 'openai' },
  { id: 'gpt-4o-mini',         vendor: 'OpenAI',    provider: 'openai',    deployment: 'gpt-4o-mini',                  apiPath: 'openai' },
  { id: 'gpt-5-mini',          vendor: 'OpenAI',    provider: 'openai',    deployment: 'gpt-5-mini',                   apiPath: 'openai' },
  { id: 'o3-mini',             vendor: 'OpenAI',    provider: 'openai',    deployment: 'o3-mini',                      apiPath: 'openai' },
  { id: 'phi-4',               vendor: 'Microsoft', provider: 'microsoft', deployment: 'phi-4',                        apiPath: 'models' },
  { id: 'mistral-large',       vendor: 'Mistral',   provider: 'mistral',   deployment: 'mistral-large-2411',           apiPath: 'models' },
  { id: 'llama-3.3-70b',       vendor: 'Meta',      provider: 'meta',      deployment: 'llama-3.3-70b-instruct',       apiPath: 'models' },
  { id: 'cohere-command-r-plus', vendor: 'Cohere',  provider: 'cohere',    deployment: 'cohere-command-r-plus-08-2024', apiPath: 'models' },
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
  const json = await httpJson(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'content-length': Buffer.byteLength(body),
    },
    body,
    timeoutMs: 10000,
  });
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
  if (m.includes('gpt') || /\bo[1-9]\b/.test(m) || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4')) return 'OpenAI';
  if (m.includes('phi')) return 'Microsoft';
  if (m.includes('mistral') || m.includes('mixtral') || m.includes('codestral') || m.includes('ministral')) return 'Mistral';
  if (m.includes('llama')) return 'Meta';
  if (m.includes('cohere') || m.includes('command')) return 'Cohere';
  if (m.includes('deepseek')) return 'DeepSeek';
  if (m.includes('jamba') || m.includes('ai21')) return 'AI21';
  if (m.includes('grok')) return 'xAI';
  if (m.includes('claude')) return 'Anthropic';
  if (m.includes('kimi') || m.includes('moonshot')) return 'MoonshotAI';
  if (m.includes('qwen')) return 'Alibaba';
  return 'Unknown';
}

function providerFor(modelName) {
  const m = modelName.toLowerCase();
  if (m.includes('gpt') || /\bo[1-9]\b/.test(m) || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4')) return 'openai';
  if (m.includes('phi')) return 'microsoft';
  if (m.includes('mistral') || m.includes('mixtral') || m.includes('codestral') || m.includes('ministral')) return 'mistral';
  if (m.includes('llama')) return 'meta';
  if (m.includes('cohere') || m.includes('command')) return 'cohere';
  if (m.includes('deepseek')) return 'deepseek';
  if (m.includes('jamba') || m.includes('ai21')) return 'ai21';
  if (m.includes('grok')) return 'xai';
  if (m.includes('claude')) return 'anthropic';
  if (m.includes('kimi') || m.includes('moonshot')) return 'moonshot';
  if (m.includes('qwen')) return 'alibaba';
  return 'unknown';
}

function apiPathFor(provider) {
  return provider === 'openai' ? 'openai' : 'models';
}

async function discoverDeployments() {
  if (!endpointConfigured()) return null;
  const endpoint = process.env.AZURE_AI_FOUNDRY_ENDPOINT.replace(/\/$/, '');
  const apiVersion = process.env.AZURE_AI_FOUNDRY_API_VERSION || '2024-10-21';
  const url = `${endpoint}/openai/deployments?api-version=${apiVersion}`;
  try {
    const headers = await authHeaders();
    const res = await httpJson(url, { method: 'GET', headers, timeoutMs: 10000 });
    const items = res?.data || res?.value || [];
    const judges = items
      .map((d) => {
        const name = d.id || d.name;
        const model = d.model?.name || d.model || name;
        if (!name) return null;
        const provider = providerFor(String(model));
        return {
          id: name,
          vendor: vendorFor(String(model)),
          provider,
          deployment: name,
          apiPath: apiPathFor(provider),
        };
      })
      .filter(Boolean);
    return judges.length ? judges : null;
  } catch {
    return null;
  }
}

async function refreshJudges() {
  const explicit = (process.env.AZURE_AI_FOUNDRY_DEPLOYMENTS || '').trim();
  if (explicit) {
    cachedJudges = explicit.split(',').map((s) => s.trim()).filter(Boolean).map((name) => {
      const provider = providerFor(name);
      return {
        id: name,
        vendor: vendorFor(name),
        provider,
        deployment: name,
        apiPath: apiPathFor(provider),
      };
    });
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
    refreshJudges().catch(() => {});
  }
  return cachedJudges;
}

function listJudges() {
  return judges().map((j) => ({
    id: j.id,
    alias: j.id,
    vendor: j.vendor,
    provider: j.provider,
    deployment: j.deployment,
    apiPath: j.apiPath,
  }));
}

// Build the system+user message pair shared across every judge call. The
// returned `messages` array is the exact content passed to the SDK
// chat.completions.create call. `promptText` is a printable rendering of the
// same content used for the UI's "Prompt sent to models" block.
function buildPrompt(question, buckets) {
  const bucketList = buckets.map((b) => b.label).join(', ');
  const system =
    `You are a decisive expert. Pick exactly ONE option from this list: [${bucketList}]. ` +
    `Answer with the option name on the first line, then a one-sentence reason.`;
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: question },
  ];
  const promptText = messages.map((m) => `[${m.role}]\n${m.content}`).join('\n\n');
  return { messages, promptText };
}

// Real call to Azure AI Foundry / Azure OpenAI compatible endpoint.
async function askFoundry(judge, messages) {
  const endpoint = process.env.AZURE_AI_FOUNDRY_ENDPOINT.replace(/\/$/, '');
  const isOpenAI = (judge.apiPath || apiPathFor(judge.provider)) === 'openai';
  const isReasoning = /^o\d/i.test(judge.deployment);

  let url;
  const payload = { messages };
  const headers = { 'content-type': 'application/json', ...(await authHeaders()) };

  if (isOpenAI) {
    const defaultApiVersion = isReasoning ? '2024-12-01-preview' : '2024-10-21';
    const apiVersion = process.env.AZURE_AI_FOUNDRY_API_VERSION || defaultApiVersion;
    url = `${endpoint}/openai/deployments/${encodeURIComponent(judge.deployment)}/chat/completions?api-version=${apiVersion}`;
    if (isReasoning) {
      payload.max_completion_tokens = 400;
    } else {
      payload.temperature = 0.2;
      payload.max_tokens = 120;
    }
  } else {
    // Foundry Model Inference API for non-OpenAI deployments.
    const apiVersion = process.env.AZURE_AI_FOUNDRY_MODELS_API_VERSION || '2024-05-01-preview';
    url = `${endpoint}/models/chat/completions?api-version=${apiVersion}`;
    headers['extra-parameters'] = 'pass-through';
    payload.model = judge.deployment;
    payload.temperature = 0.2;
    payload.max_tokens = 200;
  }

  const body = JSON.stringify(payload);
  headers['content-length'] = Buffer.byteLength(body);
  const res = await httpJson(url, { method: 'POST', headers, body, timeoutMs: 20000 });
  const text = res?.choices?.[0]?.message?.content || '';
  return text.trim();
}

function simulateAnswer(judge, question, buckets) {
  if (!buckets.length) return 'I have no opinion.';
  const seed = hash(`${judge.id}::${question}`);
  const providerBias = { openai: 0, microsoft: 0, mistral: 1, meta: 1, cohere: 2 };
  const bias = providerBias[judge.provider] ?? 0;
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
    const req = lib.request(u, { method: opts.method, headers: opts.headers }, (res) => {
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

async function askJudge(judge, question, buckets, prebuilt) {
  const { messages, promptText } = prebuilt || buildPrompt(question, buckets);
  const base = { id: judge.id, alias: judge.id, vendor: judge.vendor, provider: judge.provider,
    deployment: judge.deployment, prompt: promptText };
  if (endpointConfigured()) {
    const start = Date.now();
    try {
      const text = await askFoundry(judge, messages);
      return { ...base, answer: text, source: 'foundry', durationMs: Date.now() - start };
    } catch (err) {
      // Real failure against a configured endpoint — surface it honestly.
      // Do NOT fabricate a simulated vote that ends up in the chart.
      return { ...base, answer: '', source: 'error',
        error: String(err.message || err),
        durationMs: Date.now() - start };
    }
  }
  // No Foundry configured at all → deterministic simulation (dev mode).
  const start = Date.now();
  return { ...base, answer: simulateAnswer(judge, question, buckets),
    source: 'simulated', durationMs: Date.now() - start };
}

module.exports = {
  DEFAULT_JUDGES, listJudges, askJudge, endpointConfigured, refreshJudges,
  buildPrompt, askFoundry, // exported for tests
};
