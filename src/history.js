'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_ENTRIES = 50;

function filePath() {
  return process.env.COMPY_HISTORY_PATH || path.join(process.cwd(), 'data', 'history.json');
}

async function load() {
  const fp = filePath();
  try {
    const raw = await fs.readFile(fp, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed.entries)) return parsed.entries;
    return [];
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    return [];
  }
}

async function save(entries) {
  const fp = filePath();
  await fs.mkdir(path.dirname(fp), { recursive: true });
  const tmp = fp + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(entries, null, 2), 'utf8');
  await fs.rename(tmp, fp);
}

// List entries (most-recent first) without answers — for the panel.
async function list() {
  const entries = await load();
  return entries.map(({ id, question, buckets, createdAt }) => ({
    id, question, buckets, createdAt,
  }));
}

async function get(id) {
  const entries = await load();
  return entries.find((e) => e.id === id) || null;
}

// Add a new entry. Caller passes the result body (without id/createdAt);
// returns the stored entry. LRU-evicts to MAX_ENTRIES.
async function add(entry) {
  const entries = await load();
  const stored = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    ...entry,
  };
  // Newest first.
  const next = [stored, ...entries].slice(0, MAX_ENTRIES);
  await save(next);
  return stored;
}

module.exports = { load, list, get, add, MAX_ENTRIES, filePath };
