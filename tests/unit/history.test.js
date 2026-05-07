'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

async function freshHistory() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'compy-hist-'));
  const fp = path.join(dir, 'history.json');
  process.env.COMPY_HISTORY_PATH = fp;
  // Re-require the module so it picks up the env (module is stateless but
  // be defensive in case of caching changes).
  delete require.cache[require.resolve('../../src/history')];
  return { fp, history: require('../../src/history') };
}

test('history.add persists and list returns most-recent first', async () => {
  const { history } = await freshHistory();
  const a = await history.add({ question: 'A?', buckets: ['x','y'], rows: [], counts: {}, prompt: 'p' });
  const b = await history.add({ question: 'B?', buckets: ['x','y'], rows: [], counts: {}, prompt: 'p' });
  assert.ok(a.id && b.id && a.id !== b.id);
  const list = await history.list();
  assert.equal(list.length, 2);
  assert.equal(list[0].question, 'B?');
  assert.equal(list[1].question, 'A?');
  // list should NOT include rows/answers
  assert.equal(list[0].rows, undefined);
  assert.equal(list[0].answers, undefined);
});

test('history.get returns the full entry by id', async () => {
  const { history } = await freshHistory();
  const stored = await history.add({
    question: 'Q?', buckets: ['a'],
    rows: [{ model: 'gpt-4o', alias: 'gpt-4o', bucket: 'a', answer: 'a is best', prompt: 'p' }],
    counts: { a: 1 }, prompt: 'p',
  });
  const got = await history.get(stored.id);
  assert.equal(got.question, 'Q?');
  assert.equal(got.rows.length, 1);
  assert.equal(got.rows[0].answer, 'a is best');
});

test('history enforces 50-entry LRU limit, oldest dropped', async () => {
  const { history } = await freshHistory();
  for (let i = 0; i < 50; i++) {
    await history.add({ question: 'q' + i, buckets: ['x'], rows: [], counts: {}, prompt: '' });
  }
  let list = await history.list();
  assert.equal(list.length, 50);
  await history.add({ question: 'extra question', buckets: ['x'], rows: [], counts: {}, prompt: '' });
  list = await history.list();
  assert.equal(list.length, 50);
  assert.equal(list[0].question, 'extra question');
  // oldest "q0" must be gone
  assert.ok(!list.find((e) => e.question === 'q0'));
});

test('history persists across reloads (re-require)', async () => {
  const { history, fp } = await freshHistory();
  await history.add({ question: 'persisted', buckets: ['x'], rows: [], counts: {}, prompt: '' });
  // Simulate fresh process: clear cache, re-require, same file path env still set
  delete require.cache[require.resolve('../../src/history')];
  const h2 = require('../../src/history');
  const list = await h2.list();
  assert.equal(list[0].question, 'persisted');
  // file actually exists on disk
  const raw = await fs.readFile(fp, 'utf8');
  assert.match(raw, /persisted/);
});
