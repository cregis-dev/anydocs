import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildPublishedAbsoluteUrl } from './published-url.ts';

test('published URLs retain the site base path and static export trailing slash convention', () => {
  assert.equal(buildPublishedAbsoluteUrl(undefined, 'en/guide'), undefined);
  assert.equal(buildPublishedAbsoluteUrl('https://docs.example.test/base', '/en/guide'), 'https://docs.example.test/base/en/guide/');
  assert.equal(buildPublishedAbsoluteUrl('https://docs.example.test', 'en/guide/'), 'https://docs.example.test/en/guide/');
  assert.equal(buildPublishedAbsoluteUrl('https://docs.example.test', ''), 'https://docs.example.test/');
  assert.equal(buildPublishedAbsoluteUrl('https://docs.example.test', 'sitemap.xml'), 'https://docs.example.test/sitemap.xml');
});

test('published URLs encode canonical Unicode and literal reserved characters once', () => {
  const origin = 'https://docs.example.test';
  assert.equal(buildPublishedAbsoluteUrl(origin, 'zh-Hans/指南/钱包'), `${origin}/zh-Hans/%E6%8C%87%E5%8D%97/%E9%92%B1%E5%8C%85/`);
  assert.equal(buildPublishedAbsoluteUrl(origin, 'zh-Hant/指南/錢包'), `${origin}/zh-Hant/%E6%8C%87%E5%8D%97/%E9%8C%A2%E5%8C%85/`);
  assert.equal(buildPublishedAbsoluteUrl(origin, 'en/literal-%2F'), `${origin}/en/literal-%252F/`);
  assert.equal(buildPublishedAbsoluteUrl(origin, 'en/100%'), `${origin}/en/100%25/`);
  assert.equal(buildPublishedAbsoluteUrl(origin, 'en/query?part#section'), `${origin}/en/query%3Fpart%23section/`);
});
