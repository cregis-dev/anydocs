import test from 'node:test';
import { createHeadingIdGenerator as createPublishedId } from '@anydocs/core';
import assert from 'node:assert/strict';

import { extractTocFromMarkdown, injectHeadingIds, normalizeMarkdownForRendering } from '../lib/docs/markdown.ts';

test('normalizeMarkdownForRendering converts Mintlify card groups into plain markdown bullets', () => {
  const markdown = `
## What is Cregis

<CardGroup cols={2}>
  <Card title="Reliable Security Facilities" icon="palette">
    Multi-party collaborative signature process built on MPC and TEE secure technologies
  </Card>
  <Card title="Flexible Operation and Maintenance Measures" icon="code">
    Enterprise-level approval for payments, organization/member/permission configurations
  </Card>
</CardGroup>
`;

  const normalized = normalizeMarkdownForRendering(markdown);

  assert.ok(normalized.includes('## What is Cregis'));
  assert.ok(normalized.includes('- **Reliable Security Facilities**: Multi-party collaborative signature process built on MPC and TEE secure technologies'));
  assert.ok(normalized.includes('- **Flexible Operation and Maintenance Measures**: Enterprise-level approval for payments, organization/member/permission configurations'));
  assert.equal(normalized.includes('<CardGroup'), false);
  assert.equal(normalized.includes('<Card'), false);
});

test('normalizeMarkdownForRendering converts info blocks and html images into markdown', () => {
  const markdown = `
<Info>
  Note: This document primarily focuses on the first phase.
</Info>

<p align="center">
  <img src="/images/overview01.png" alt="Service Components" width="320" />
</p>
`;

  const normalized = normalizeMarkdownForRendering(markdown);

  assert.ok(normalized.includes('> Note: This document primarily focuses on the first phase.'));
  assert.ok(normalized.includes('![Service Components](/images/overview01.png)'));
  assert.equal(normalized.includes('<Info>'), false);
  assert.equal(normalized.includes('<img'), false);
});

test('extractTocFromMarkdown works with normalized markdown', () => {
  const markdown = normalizeMarkdownForRendering(`
## Overview

<Info>
Extra context
</Info>

### Quick Start
`);

  assert.deepEqual(extractTocFromMarkdown(markdown), [
    { depth: 2, title: 'Overview', id: 'overview' },
    { depth: 3, title: 'Quick Start', id: 'quick-start' },
  ]);
});

test('extractTocFromMarkdown deduplicates repeated heading ids', () => {
  const markdown = normalizeMarkdownForRendering(`
## POST /register

### 请求参数

### 请求示例

## POST /verify

### 请求参数

### 请求示例
`);

  assert.deepEqual(extractTocFromMarkdown(markdown), [
    { depth: 2, title: 'POST /register', id: 'post-register' },
    { depth: 3, title: '请求参数', id: '请求参数' },
    { depth: 3, title: '请求示例', id: '请求示例' },
    { depth: 2, title: 'POST /verify', id: 'post-verify' },
    { depth: 3, title: '请求参数', id: '请求参数-2' },
    { depth: 3, title: '请求示例', id: '请求示例-2' },
  ]);
});

test('injectHeadingIds uses the same deduplicated heading ids as the toc extractor', () => {
  const markdown = `
## Details

### 请求参数

### 请求参数
`;

  assert.equal(
    injectHeadingIds(markdown).trim(),
    `
## <a id="details"></a>Details

### <a id="请求参数"></a>请求参数

### <a id="请求参数-2"></a>请求参数
`.trim(),
  );
});

test('explicit suffix headings stay unique and match the published search anchors', () => {
  for (const headings of [['支付', '支付', '支付-2'], ['支付', '支付-2', '支付']]) {
    const ids = extractTocFromMarkdown(headings.map((title) => '## ' + title).join('\n')).map((item) => item.id);
    assert.deepEqual(ids, headings.map(createPublishedId()));
    assert.equal(new Set(ids).size, headings.length);
  }
});

test('normalization leaves table breaks for the GFM parser and code literals intact', () => {
  const markdown = '| a | b |\n| --- | --- |\n| ETH<BR/>USDT | `<br>` |';
  assert.equal(normalizeMarkdownForRendering(markdown), markdown);
});

test('GFM heading text excludes markup, destinations and fenced examples without changing existing ids', () => {
  const md = [
    '## wallet_id', '## foo**bar**', '### [Get API](https://example.org) `key`',
    '~~~md', '## wallet_id', '~~~', 'wallet_id', '---', '### 中文**标题**', '##### Other',
  ].join('\n');
  const ids = ['walletid', 'foobar', 'get-api-key', 'walletid-2', '中文标题'];
  assert.deepEqual(extractTocFromMarkdown(md).map((item) => item.id), ids);
  const withIds = injectHeadingIds(md);
  assert.deepEqual(Array.from(withIds.matchAll(/<a id="([^"]+)"/g), ([, id]) => id), ids);
  assert.ok(withIds.includes('~~~md\n## wallet_id\n~~~'));
});

test('Markdown breaks use visible TOC text and keep their original IDs', () => {
  const md = ['## Line<br>break', '## Normal <BR/> **title**', '## Literal `<br>`'].join('\n');
  assert.deepEqual(extractTocFromMarkdown(md), [
    { depth: 2, title: 'Line break', id: 'linebrbreak' },
    { depth: 2, title: 'Normal title', id: 'normal-br-title' },
    { depth: 2, title: 'Literal <br>', id: 'literal-br' },
  ]);
});
