// Run after building @anydocs/desktop-server (its service uses the compiled core).
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createStudioRouteHandler } from '../src/routes/studio-routes.ts';
import { initializeProject, loadProjectContract, updateProjectConfig } from '../../core/dist/index.js';
import { getPage, getPages, postPage, putPage } from '../src/services/studio-service.ts';

test('desktop HTTP projection preserves empty documents and refuses to overwrite a damaged sibling', async (t) => {
  const projectPath = await mkdtemp(path.join(os.tmpdir(), 'anydocs-desktop-page-'));
  t.after(() => rm(projectPath, { recursive: true, force: true }));
  await initializeProject({ repoRoot: projectPath, defaultLanguage: 'en', languages: ['en'] });
  const scope = { projectPath };
  const file = (id: string) => path.join(projectPath, 'pages', 'en', id + '.json');
  const created = await postPage('en', { title: 'Draft', slug: 'empty-page' }, scope);
  assert.deepEqual(created.content, {});
  await putPage('en', { ...created, title: 'Article', status: 'published' }, scope);
  const stored = JSON.parse(await readFile(file('empty-page'), 'utf8'));
  assert.equal(stored.status, 'published');
  assert.deepEqual(stored.content, { version: 1, blocks: [] });
  const projected = await getPage('en', created.id, scope);
  assert.equal(projected.title, 'Article');

  // A changed Markdown body is an explicit legacy write, even if both
  // projected empty bodies are represented as {} on the wire.
  const changed = await putPage('en', {
    ...projected, render: { markdown: '## Explicit article', plainText: 'Explicit article' },
  }, scope);
  assert.match(JSON.stringify(changed.content), /Explicit article/);
  const edited = JSON.parse(await readFile(file('empty-page'), 'utf8'));
  assert.equal(edited.content.blocks[0].type, 'heading');
  assert.match(JSON.stringify((await getPage('en', created.id, scope)).content), /Explicit article/);

  const original = JSON.stringify({
    ...stored, id: 'guide', slug: 'guide', content: { unknown: true }, status: 'draft',
  });
  await writeFile(file('guide'), original);
  const list = await getPages('en', scope);
  assert.equal(list.pages.some((page) => page.id === 'empty-page'), true);
  assert.equal(list.pages.some((page) => page.id === 'guide'), false);
  assert.equal(list.issues?.some((item) => item.pageId === 'guide'), true);
  await assert.rejects(postPage('en', { title: 'New', slug: 'group/guide' }, scope), /already exists/);
  await assert.rejects(putPage('en', { ...created, id: 'guide' }, scope), /unavailable/);
  assert.equal(await readFile(file('guide'), 'utf8'), original);
});

test('desktop HTTP rejects incomplete or contract-breaking navigation before writing', async t => {
  const projectPath = await mkdtemp(path.join(os.tmpdir(), 'anydocs-desktop-nav-'));
  t.after(() => rm(projectPath, { recursive: true, force: true }));
  await initializeProject({ repoRoot: projectPath, defaultLanguage: 'en', languages: ['en'] });
  const navPath = path.join(projectPath, 'navigation/en.json');
  const group = { type: 'section', id: 'news', title: 'News', children: [] };
  const source = JSON.stringify({ version: 1, items: [group] });
  await writeFile(navPath, source);

  const server = createServer(createStudioRouteHandler({ defaultProjectRoot: projectPath }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const put = async (navigation?: unknown, lang = 'en') => {
    const res = await fetch('http://127.0.0.1:' + address.port + '/studio/navigation/put', {
      method: 'POST', body: JSON.stringify({ lang, navigation }),
      headers: { 'content-type': 'application/json' },
    });
    const body = await res.json();
    assert.equal(body.success, res.ok);
    return { status: res.status, body };
  };
  assert.equal((await put()).status, 400);
  assert.equal(await readFile(navPath, 'utf8'), source);
  const saved = await updateProjectConfig(projectPath, { site: {
    theme: { id: 'classic-docs' },
    navigation: { topNav: [{ type: 'nav-group', label: 'News', id: 'news-tab', groupId: 'news' }] },
  } });
  assert.equal(saved.ok, true);
  for (const items of [
    [], [{ type: 'folder', title: 'Nested', children: [group] }], [group, group],
    [group, { type: 'page', pageId: 'missing' }],
  ]) {
    const result = await put({ version: 1, items });
    assert.equal(result.status, 400, JSON.stringify(result.body));
    assert.equal(await readFile(navPath, 'utf8'), source);
    assert.equal((await loadProjectContract(projectPath)).ok, true);
  }
  assert.equal((await put({ version: 1, items: [group] }, 'zh-Hant')).status, 400);
  assert.equal((await put({ version: 1, items: [{ ...group, title: 'Latest' }] })).status, 200);
  assert.equal(JSON.parse(await readFile(navPath, 'utf8')).items[0].title, 'Latest');
  assert.equal((await loadProjectContract(projectPath)).ok, true);
});
