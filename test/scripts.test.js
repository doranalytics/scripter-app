import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newId, titleOf, validId, wordCount } from '../lib/scripts.js';
import { allowed } from '../lib/auth.js';

const request = (key) => new Request('http://x/api/scripts', { headers: key ? { 'x-page-key': key } : {} });

test('ids are sortable by time and reject path tricks', () => {
  const early = newId(new Date('2026-10-11T08:00:00Z'));
  const late = newId(new Date('2026-10-11T09:00:00Z'));
  assert.ok(validId(early) && early < late);
  for (const bad of ['../secret', 'scripts/x', '', null, `${early}/..`]) assert.equal(validId(bad), false);
});

test('word count and title', () => {
  assert.equal(wordCount('  Amazon could be\n\ndisrupted.  '), 4);
  assert.equal(wordCount(''), 0);
  assert.equal(titleOf('# Analysts are cooked\nbody'), 'Analysts are cooked');
});

test('requests are accepted from the page itself or with the key, and refused otherwise', () => {
  process.env.PAGE_KEY = 'correct-key';
  const from = (headers) => new Request('https://example.test/api/scripts', { headers });
  assert.equal(allowed(from({ 'sec-fetch-site': 'same-origin' })), true);
  assert.equal(allowed(from({ origin: 'https://example.test' })), true);
  assert.equal(allowed(from({ referer: 'https://example.test/' })), true);
  assert.equal(allowed(request('correct-key')), true);
  assert.equal(allowed(from({})), false);
  assert.equal(allowed(from({ 'sec-fetch-site': 'cross-site', origin: 'https://other.test' })), false);
  assert.equal(allowed(request('wrong')), false);
  delete process.env.PAGE_KEY;
});
