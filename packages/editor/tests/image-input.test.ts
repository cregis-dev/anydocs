import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://docs.example/' });
for (const name of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'FileReader', 'File'] as const) {
  Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true });
}

const { createPlateEditor } = await import('@udecode/plate/react');
const { PlateImagePlugin } = await import('../src/plugins/builtin/image-plate-plugin.ts');
const { imagePlugin } = await import('../src/plugins/builtin/image.ts');

function transfer(text = '', files: File[] = []): DataTransfer {
  return {
    getData: (format: string) => format === 'text/plain' ? text : '',
    files,
    types: files.length ? ['Files'] : ['text/plain'],
  } as unknown as DataTransfer;
}

function editor() {
  return createPlateEditor({
    plugins: [PlateImagePlugin],
    value: [{ type: 'p', children: [{ text: '' }] }],
  });
}

test('pasting an image URL creates a void image that survives canonical serialization', () => {
  const instance = editor();
  const src = 'https://cdn.example/photo.PNG?width=640';
  instance.tf.insertData(transfer(src));
  const image = instance.children.find((node) => node.type === 'img');
  assert.ok(image);
  assert.equal(instance.api.isVoid(image), true);
  assert.equal(typeof image.id, 'string');
  assert.deepEqual(imagePlugin.plateToDocContent(image), { type: 'image', src, id: image.id });
});

test('ordinary links and executable URL schemes do not become image nodes', () => {
  for (const text of ['https://example.com/article', 'javascript:alert(1)//photo.png']) {
    const instance = editor();
    instance.tf.insertData(transfer(text));
    assert.equal(instance.children.some((node) => node.type === 'img'), false);
  }
});

test('HTML image paste preserves the source and alternative text', () => {
  const instance = editor();
  const element = dom.window.document.createElement('div');
  element.innerHTML = '<img src="/images/example.png" alt="示例图片">';
  const nodes = instance.api.html.deserialize({ element });
  const image = nodes.find((node) => node.type === 'img');
  assert.ok(image);
  assert.deepEqual(imagePlugin.plateToDocContent(image), {
    type: 'image', src: '/images/example.png', alt: '示例图片',
  });
});

test('pasted image files still use the configured uploader and canonical src field', async () => {
  let uploaded = '';
  const instance = createPlateEditor({
    plugins: [PlateImagePlugin.configure({ options: {
      uploadImage: async (dataUrl) => { uploaded = dataUrl; return '/assets/uploaded.png'; },
    } })],
    value: [{ type: 'p', children: [{ text: '' }] }],
  });
  const file = new dom.window.File(['image bytes'], 'example.png', { type: 'image/png' });
  instance.tf.insertData(transfer('', [file]));
  for (let i = 0; i < 100 && !instance.children.some((node) => node.type === 'img'); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(uploaded.startsWith('data:image/png;base64,'));
  const image = instance.children.find((node) => node.type === 'img');
  assert.ok(image);
  assert.equal(typeof image.id, 'string');
  assert.deepEqual(imagePlugin.plateToDocContent(image), {
    type: 'image', src: '/assets/uploaded.png', id: image.id,
  });
});
