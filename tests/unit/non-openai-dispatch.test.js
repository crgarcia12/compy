'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

// Fake the Azure AI Foundry endpoint by pointing at a local HTTP server we
// fully control. We assert URL path, body, and headers per the spec.
function startFakeFoundry(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        handler(req, body, res);
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

test('non-OpenAI judge dispatches to /models/chat/completions with extra-parameters and model in body', async () => {
  const captured = [];
  const srv = await startFakeFoundry((req, body, res) => {
    captured.push({
      url: req.url,
      method: req.method,
      headers: req.headers,
      body: JSON.parse(body || '{}'),
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{ message: { content: 'Azure. Strong managed PostgreSQL.' } }],
    }));
  });
  const port = srv.address().port;

  process.env.AZURE_AI_FOUNDRY_ENDPOINT = `http://127.0.0.1:${port}`;
  process.env.AZURE_AI_FOUNDRY_KEY = 'test-key';
  delete require.cache[require.resolve('../../src/judges')];
  const { askFoundry, buildPrompt, DEFAULT_JUDGES } = require('../../src/judges');

  const phi = DEFAULT_JUDGES.find((j) => j.id === 'phi-4');
  assert.ok(phi, 'phi-4 must be in DEFAULT_JUDGES');
  assert.equal(phi.provider, 'microsoft');
  assert.equal(phi.apiPath, 'models');

  const buckets = [{ label: 'AWS', aliases: [] }, { label: 'Azure', aliases: [] }, { label: 'GCP', aliases: [] }];
  const { messages } = buildPrompt('which cloud?', buckets);
  const text = await askFoundry(phi, messages);
  assert.match(text, /Azure/);

  assert.equal(captured.length, 1);
  const c = captured[0];
  assert.equal(c.method, 'POST');
  assert.match(c.url, /^\/models\/chat\/completions\?api-version=2024-05-01-preview$/);
  assert.equal(c.headers['extra-parameters'], 'pass-through');
  assert.equal(c.headers['api-key'], 'test-key');
  assert.equal(c.body.model, 'phi-4');
  assert.ok(Array.isArray(c.body.messages));
  assert.equal(c.body.messages[1].content, 'which cloud?');

  await new Promise((r) => srv.close(r));
  delete process.env.AZURE_AI_FOUNDRY_ENDPOINT;
  delete process.env.AZURE_AI_FOUNDRY_KEY;
});

test('OpenAI judge dispatches to /openai/deployments/{name}/chat/completions', async () => {
  const captured = [];
  const srv = await startFakeFoundry((req, body, res) => {
    captured.push({ url: req.url, headers: req.headers, body: JSON.parse(body || '{}') });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'AWS.' } }] }));
  });
  const port = srv.address().port;

  process.env.AZURE_AI_FOUNDRY_ENDPOINT = `http://127.0.0.1:${port}`;
  process.env.AZURE_AI_FOUNDRY_KEY = 'test-key';
  delete require.cache[require.resolve('../../src/judges')];
  const { askFoundry, buildPrompt, DEFAULT_JUDGES } = require('../../src/judges');

  const gpt = DEFAULT_JUDGES.find((j) => j.id === 'gpt-4o-mini');
  const buckets = [{ label: 'AWS', aliases: [] }, { label: 'Azure', aliases: [] }];
  const { messages } = buildPrompt('q?', buckets);
  await askFoundry(gpt, messages);

  assert.equal(captured.length, 1);
  assert.match(captured[0].url, /^\/openai\/deployments\/gpt-4o-mini\/chat\/completions\?api-version=/);
  // Must NOT carry extra-parameters and must NOT have model in the body.
  assert.equal(captured[0].headers['extra-parameters'], undefined);
  assert.equal(captured[0].body.model, undefined);

  await new Promise((r) => srv.close(r));
  delete process.env.AZURE_AI_FOUNDRY_ENDPOINT;
  delete process.env.AZURE_AI_FOUNDRY_KEY;
});
