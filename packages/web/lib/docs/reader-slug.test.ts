import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decodeReaderSlug, findReaderPageId } from './reader-slug.ts';

test('reader resolves encoded simplified and traditional Chinese including nested slugs', () => {
  assert.equal(decodeReaderSlug(['%E9%92%B1%E5%8C%85']), '钱包');
  assert.equal(decodeReaderSlug(['%E9%8C%A2%E5%8C%85']), '錢包');
  assert.equal(decodeReaderSlug(['%E6%8C%87%E5%8D%97', '%E9%8C%A2%E5%8C%85']), '指南/錢包');
  assert.equal(decodeReaderSlug(['指南', '錢包']), '指南/錢包');
});

test('reader preserves ASCII slugs, segment boundaries and empty landing routes', () => {
  assert.equal(decodeReaderSlug(['guides', 'wallet-en']), 'guides/wallet-en');
  assert.equal(decodeReaderSlug(), '');
  assert.equal(decodeReaderSlug([]), '');
});

test('reader decodes only once and preserves literal percent-encoded-looking slugs', () => {
  assert.equal(decodeReaderSlug(['100%25']), '100%');
  assert.equal(decodeReaderSlug(['%25E9%2592%25B1']), '%E9%92%B1');
  assert.equal(decodeReaderSlug(['literal%252Fslash']), 'literal%2Fslash');
  assert.equal(decodeReaderSlug(['%252e%252e']), '%2e%2e');
});

test('reader rejects malformed escapes and invalid UTF-8 instead of throwing', () => {
  for (const value of ['%', '%2', '%GG', '%E9%92', '%C0%AF', '%ED%A0%80']) {
    assert.equal(decodeReaderSlug(['guides', value]), null, value);
  }
});

test('reader does not allow encoded separators, dot segments or control characters to change routes', () => {
  for (const value of ['.', '..', '%2e', '%2E%2e', '%2F', 'wallet%2Fhidden', '%5C', 'wallet\\hidden', '%00', '%0A', '%7F', '']) {
    assert.equal(decodeReaderSlug(['guides', value]), null, value);
  }
});

test('reader navigation identifies the current page from encoded Chinese and ASCII paths', () => {
  const pages = [{ id: 'translated-guide', slug: '指南/钱包' }, { id: 'ascii-guide', slug: 'guide' }];
  assert.equal(findReaderPageId('/zh-Hans/%E6%8C%87%E5%8D%97/%E9%92%B1%E5%8C%85/', 'zh-Hans', pages), 'translated-guide');
  assert.equal(findReaderPageId('/zh-Hans/指南/钱包', 'zh-Hans', pages), 'translated-guide');
  assert.equal(findReaderPageId('/zh-Hans/guide/', 'zh-Hans', pages), 'ascii-guide');
  assert.equal(findReaderPageId('/en/guide/', 'zh-Hans', pages), null);
  assert.equal(findReaderPageId('/zh-Hans/', 'zh-Hans', pages), null);
  assert.equal(findReaderPageId('/zh-Hans/%E6%8C%87%E5%8D%97%2F%E9%92%B1%E5%8C%85/', 'zh-Hans', pages), null);
});

test('reader navigation does not decode literal percent escapes a second time', () => {
  const pages = [{ id: 'literal', slug: '%E9%92%B1' }, { id: 'unicode', slug: '钱' }];
  assert.equal(findReaderPageId('/zh/%25E9%2592%25B1/', 'zh', pages), 'literal');
  assert.equal(findReaderPageId('/zh/%E9%92%B1/', 'zh', pages), 'unicode');
  assert.equal(findReaderPageId('/zh/%GG/', 'zh', pages), null);
});
