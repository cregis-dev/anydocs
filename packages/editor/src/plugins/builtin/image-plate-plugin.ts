import { getInjectedPlugins, pipeInsertDataQuery } from '@udecode/plate';
import { createPlatePlugin, type PlateEditor } from '@udecode/plate/react';

import { PLATE_IMAGE } from '../../converters/element-types.ts';

type InsertOptions = Parameters<PlateEditor['tf']['insertNodes']>[1];
type UploadImage = (dataUrl: string) => string | Promise<string>;

function insertImage(editor: PlateEditor, src: string, options?: InsertOptions) {
  editor.tf.insertNodes(
    { type: editor.getType(PLATE_IMAGE), src, children: [{ text: '' }] },
    { nextBlock: true, ...options },
  );
}

function insertImageFromFiles(
  editor: PlateEditor,
  files: ArrayLike<File>,
  uploadImage?: UploadImage,
  options?: InsertOptions,
) {
  for (const file of Array.from(files)) {
    if (!file.type.startsWith('image/')) continue;
    const reader = new FileReader();
    reader.addEventListener('load', async () => {
      if (typeof reader.result !== 'string') return;
      const src = uploadImage ? await uploadImage(reader.result) : reader.result;
      insertImage(editor, src, options);
    });
    reader.readAsDataURL(file);
  }
}

function isImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:')
      && /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|tiff?|webp)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

// Own only the image behavior used by Anydocs. The former media bundle also
// installed an unpatched video URL parser, although video embeds are not enabled.
// Store `src` consistently with DocContentV1 and the image renderer.
export const PlateImagePlugin = createPlatePlugin({
  key: PLATE_IMAGE,
  node: {
    isElement: true,
    isVoid: true,
    dangerouslyAllowAttributes: ['alt', 'width', 'height'],
  },
  options: {
    disableEmbedInsert: false,
    disableUploadInsert: false,
    uploadImage: undefined as UploadImage | undefined,
  },
  parsers: {
    html: {
      deserializer: {
        rules: [{ validNodeName: 'IMG' }],
        parse: ({ element, type }) => ({
          type,
          src: element.getAttribute('src') ?? '',
          alt: element.getAttribute('alt') ?? '',
        }),
      },
    },
  },
}).overrideEditor(({ editor, getOptions, plugin, tf: { insertData } }) => ({
  transforms: {
    insertData(dataTransfer) {
      const text = dataTransfer.getData('text/plain');
      const options = getOptions();
      if (!options.disableEmbedInsert && isImageUrl(text)) {
        insertImage(editor, text);
        return;
      }
      const files = dataTransfer.files;
      if (!options.disableUploadInsert && !text && files?.length > 0) {
        // Plate adds React callbacks to the Slate plugin, while this helper
        // accepts its underlying Slate shape and only reads parser injection.
        const injectedPlugins = getInjectedPlugins(
          editor, plugin as unknown as Parameters<typeof getInjectedPlugins>[1],
        );
        if (pipeInsertDataQuery(editor, injectedPlugins, { data: text, dataTransfer })) {
          insertImageFromFiles(editor, files, options.uploadImage);
          return;
        }
      }
      insertData(dataTransfer);
    },
  },
})).extendEditorTransforms(({ editor, getOptions }) => ({
  insert: {
    imageFromFiles: (files: ArrayLike<File>, options?: InsertOptions) =>
      insertImageFromFiles(editor, files, getOptions().uploadImage, options),
  },
}));
