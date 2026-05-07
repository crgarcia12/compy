'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
// Isolate history persistence so unit tests never touch repo files.
process.env.COMPY_HISTORY_PATH = path.join(
  fs.mkdtempSync(path.join(os.tmpdir(), 'compy-srv-')),
  'history.json',
);
const app = require('../../src/server');

function listen(app) {
  return new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

function get(srv, path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: srv.address().port, path }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    }).on('error', reject);
  });
}

function post(srv, path, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1', port: srv.address().port, path, method: 'POST',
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

test('GET / serves the SPA', async () => {
  const srv = await listen(app);
  const r = await get(srv, '/');
  srv.close();
  assert.equal(r.status, 200);
  assert.match(r.body, /Compy/);
});

test('GET /api/health works', async () => {
  const srv = await listen(app);
  const r = await get(srv, '/api/health');
  srv.close();
  assert.equal(r.status, 200);
  const j = JSON.parse(r.body);
  assert.equal(j.ok, true);
});

test('POST /api/compare returns counts and per-model answers', async () => {
  const srv = await listen(app);
  const r = await post(srv, '/api/compare', {
    question: 'Pick one cloud for hosting Postgres.',
    buckets: [
      { label: 'AWS', aliases: [] },
      { label: 'Azure', aliases: [] },
      { label: 'GCP', aliases: [] },
    ],
  });
  srv.close();
  assert.equal(r.status, 200);
  const j = JSON.parse(r.body);
  assert.ok(Array.isArray(j.perModel) && j.perModel.length >= 5);
  assert.ok(j.counts && typeof j.counts === 'object');
  const total = Object.values(j.counts).reduce((a, b) => a + b, 0);
  assert.equal(total, j.perModel.length);
});

test('POST /api/compare validates input', async () => {
  const srv = await listen(app);
  const r = await post(srv, '/api/compare', { question: '', buckets: [] });
  srv.close();
  assert.equal(r.status, 400);
});
