// Verify artifacts of reader-manual.mjs, never an arbitrary user project.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.argv[2];
if (!root) throw new Error('Pass the static site directory of the manual fixture.');
const read = (file) => readFile(path.join(root, file), 'utf8');
const json = async (file) => JSON.parse(await read(file));
const index = await json('mcp/index.json');
assert.equal(index.projectId, 'manual-fixture');
assert.equal(index.publicationRule, 'published-only');
const theme = index.site.theme.id;
const files = (await readdir(root, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
const forbidden = /_SENTINEL|private-(?:draft|review|approval)|invalid-(?:draft|review|approval)|bad-json/;
for (const file of files) {
  const filename = path.join(file.parentPath, file.name);
  const relative = path.relative(root, filename);
  assert.doesNotMatch(relative, forbidden);
  assert.equal(forbidden.test(await readFile(filename, 'utf8')), false, 'Restricted content in ' + relative);
}
assert.doesNotMatch(JSON.stringify(index.site.navigation), /javascript:|Old invalid URL/i);
const full = await read('llms-full.txt');
assert.match(full, /pnpm install/);

const results = [];
for (const { lang, publishedPages } of index.languages) {
  const { pages } = await json('mcp/pages.' + lang + '.json');
  assert.equal(pages.length, publishedPages);
  const { chunks } = await json('mcp/chunks.' + lang + '.json');
  const legacy = await json('search-index.' + lang + '.json');
  const current = await json('search-find.' + lang + '.json');
  assert.equal(current.lang, lang);
  assert.equal(legacy.lang, lang);
  assert.equal(current.projectId, index.projectId);
  assert.equal(legacy.projectId, index.projectId);
  const stored = Object.values(current.index.storedFields);
  assert.doesNotMatch(await read('mcp/navigation.' + lang + '.json'), /javascript:|Unsafe sidebar link/i);
  const trail = theme === 'classic-docs' ? ['錢包與賬戶'] : ['錢包與賬戶', '團隊協作'];
  const pagesById = new Map();
  for (const page of pages) {
    assert.equal(page.href, '/' + lang + '/' + page.slug);
    const html = await read(lang + '/' + page.slug + '/index.html');
    const headings = Array.from(html.matchAll(/<h[1-6]\b[^>]*?\sid="([^"]+)"/gi), (match) => match[1]);
    assert.equal(new Set(headings).size, headings.length, 'Duplicate heading on ' + page.href);
    if (page.id === 'overview') {
      assert.deepEqual(page.metadata, { 'decision-status': 'accepted' });
    }
    if (page.id === 'team') {
      assert.deepEqual(page.breadcrumbs, trail);
      const section = full.split('### Page\n').find((entry) => entry.includes('- URL: ' + page.href + '\n'));
      assert.ok(section?.includes('- Breadcrumbs: ' + trail.join(' > ') + '\n'));
    }
    pagesById.set(page.id, { ...page, headings });
  }

  let targets = 0;
  let anchored = 0;
  for (const docs of [legacy.docs, stored, chunks]) {
    assert.equal(new Set(docs.map((doc) => doc.pageId)).size, publishedPages);
    for (const doc of docs) {
      const source = pagesById.get(doc.pageId);
      assert.ok(source, doc.pageId);
      assert.deepEqual(doc.breadcrumbs, source.breadcrumbs, doc.href);
      const [route, anchor] = doc.href.split('#');
      assert.equal(route, source.href);
      targets++;
      if (anchor) {
        assert.ok(source.headings.includes(decodeURIComponent(anchor)), 'Missing anchor ' + doc.href);
        anchored++;
      }
    }
    const markedSection = docs.find(item => item.pageId === 'marks');
    assert.equal(markedSection.href, '/' + lang + '/marks#linebrbreak');
    assert.equal(markedSection.sectionTitle ?? markedSection.headingPath.at(-1), 'Line break');
    const ids = docs.filter((item) => item.pageId === 'anchors').map((item) => item.href.split('#')[1]);
    assert.deepEqual(ids, ['walletid', 'foobar', 'walletid-3']);
  }
  results.push({ lang, publishedPages, legacy: legacy.docs.length, current: stored.length, chunks: chunks.length, targets, anchored });
}
console.log(JSON.stringify({ theme, files: files.length, forbiddenMatches: 0, results }, null, 2));
