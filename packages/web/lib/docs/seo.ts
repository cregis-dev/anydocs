import type { Metadata } from 'next';

import { getCliDocsRuntimeMode } from '@/lib/docs/data';

export { buildPublishedAbsoluteUrl } from './published-url.ts';

export function buildPreviewRobotsMetadata(): Metadata['robots'] | undefined {
  if (getCliDocsRuntimeMode() !== 'preview') {
    return undefined;
  }

  return {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  };
}

export function resolveDocsLocale(lang: string): string {
  switch (lang) {
    case 'zh':
      return 'zh-CN';
    case 'zh-Hans':
      return 'zh-Hans';
    case 'zh-Hant':
      return 'zh-Hant';
    default:
      return lang;
  }
}
