'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

function listen(app) {
  return new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
function get(srv, p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: srv.address().port, path: p }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    }).on('error', reject);
  });
}
function post(srv, p, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1', port: srv.address().port, path: p, method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': data.length },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.write(data); req.end();
  });
}

async function freshApp() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'compy-srv-'));
  process.env.COMPY_HISTORY_PATH = path.join(dir, 'history.json');
  delete require.cache[require.resolve('../../src/history')];
  delete require.cache[require.resolve('../../src/server')];
  return require('../../src/server');
}

test('GET /api/presets returns 404 (presets endpoint removed)', async () => {
  const app = await freshApp();
  const srv = await listen(app);
  const r = await get(srv, '/api/presets');
  srv.close();
  assert.equal(r.status, 404);
});

test('Index HTML does not mention "Presets"', async () => {
  const app = await freshApp();
  const srv = await listen(app);
  const r = await get(srv, '/');
  srv.close();
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.body, /Presets/i);
  // History panel marker should be present
  assert.match(r.body, /id="history"/);
});

test('GET /api/judges includes non-OpenAI providers', async () => {
  const app = await freshApp();
  const srv = await listen(app);
  const r = await get(srv, '/api/judges');
  srv.close();
  const j = JSON.parse(r.body);
  const ids = j.judges.map((x) => x.id);
  for (const must of ['phi-4', 'mistral-large', 'llama-3.3-70b', 'cohere-command-r-plus']) {
    assert.ok(ids.includes(must), `missing ${must} in judges`);
    const entry = j.judges.find((x) => x.id === must);
    assert.notEqual(entry.provider, 'openai', `${must} must not have provider=openai`);
  }
});

test('POST /api/compare returns id, prompt, rows; cached entry retrievable via /api/history/:id', async () => {
  const app = await freshApp();
  const srv = await listen(app);
  const r = await post(srv, '/api/compare', {
    question: 'what cloud do you recommend to host PostgreSQL?',
    buckets: [{ label: 'AWS', aliases: [] }, { label: 'Azure', aliases: [] }, { label: 'GCP', aliases: [] }],
  });
  assert.equal(r.status, 200);
  const body = JSON.parse(r.body);
  assert.ok(body.id, 'response should include id');
  assert.ok(body.prompt && body.prompt.includes('AWS'));
  assert.ok(Array.isArray(body.rows) && body.rows.length >= 5);
  for (const row of body.rows) {
    assert.ok(row.model, 'row.model required');
    assert.ok(row.alias, 'row.alias required');
    assert.ok(row.bucket, 'row.bucket required');
    assert.ok(row.answer, 'row.answer required');
  }

  // History list contains it.
  const list = JSON.parse((await get(srv, '/api/history')).body);
  assert.ok(list.entries.find((e) => e.id === body.id));

  // Detail GET returns full entry including rows + prompt.
  const detail = await get(srv, '/api/history/' + body.id);
  assert.equal(detail.status, 200);
  const d = JSON.parse(detail.body);
  assert.equal(d.question, body.question);
  assert.ok(Array.isArray(d.rows) && d.rows.length === body.rows.length);
  assert.ok(d.prompt);
  assert.ok(d.counts);
  assert.ok(d.createdAt);

  // Unknown id => 404
  const miss = await get(srv, '/api/history/does-not-exist');
  assert.equal(miss.status, 404);

  srv.close();
});
