'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyAnswer, aggregate } = require('../../src/classify');

const buckets = [
  { label: 'AWS',   aliases: ['amazon web services'] },
  { label: 'Azure', aliases: ['microsoft azure'] },
  { label: 'GCP',   aliases: ['google cloud'] },
];

test('classifies plain label', () => {
  assert.equal(classifyAnswer('Azure. Best managed Postgres.', buckets).bucket, 'Azure');
});

test('classifies via alias', () => {
  assert.equal(classifyAnswer('I would pick Amazon Web Services for RDS.', buckets).bucket, 'AWS');
});

test('returns OTHER when nothing matches', () => {
  assert.equal(classifyAnswer('Honestly, run it on bare metal.', buckets).bucket, 'OTHER');
});

test('does not match substring inside other words', () => {
  // "awesome" must NOT be classified as AWS.
  assert.equal(classifyAnswer('That sounds awesome.', buckets).bucket, 'OTHER');
});

test('aggregate counts each bucket', () => {
  const per = [
    { bucket: 'AWS' }, { bucket: 'AWS' }, { bucket: 'Azure' }, { bucket: 'GCP' }, { bucket: 'OTHER' },
  ];
  const c = aggregate(per, buckets);
  assert.deepEqual(c, { AWS: 2, Azure: 1, GCP: 1, OTHER: 1 });
});

test('aggregate folds unknown bucket into OTHER', () => {
  const c = aggregate([{ bucket: 'Mars' }], buckets);
  assert.equal(c.OTHER, 1);
});
