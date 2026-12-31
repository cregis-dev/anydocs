import 'server-only';

import { NextResponse } from 'next/server';
import { loadPreviewApiChunks, preparePublishedSearch } from '@anydocs/core';

import { getPublishedSite } from '@/lib/docs/data';
import { loadStudioProjectContract } from '@/lib/docs/fs';
import type { DocsRuntimeSource } from '@/lib/docs/request-source';
import type { DocsLang } from '@/lib/docs/types';

// A live CLI project can change after startup. Never answer a preview search
// from the startup files or fall back to a previous result after a read error.
export async function previewSearch(source: DocsRuntimeSource, lang: DocsLang, version: 'v1' | 'v2') {
  const headers = { 'Cache-Control': 'private, no-store' };
  const contract = await loadStudioProjectContract(source.projectId, source.customPath);
  if (!contract.config.languages.includes(lang)) {
    return NextResponse.json({ error: 'Language is not enabled.' }, { status: 404, headers });
  }

  const content = await getPublishedSite(lang, source.projectId, source.customPath);
  const search = preparePublishedSearch(contract, { lang, content });
  if (version === 'v1') return NextResponse.json(search.legacyIndex(), { headers });

  const chunks = await loadPreviewApiChunks(contract, lang, process.env.ANYDOCS_PREVIEW_SEARCH_ROOT);
  return NextResponse.json(search.findIndex(chunks), { headers });
}
