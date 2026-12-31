import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { NextRequest, NextResponse } from 'next/server';

import { getCliDocsRuntimeMode, resolveRequestDocsSource } from '@/lib/docs/data';
import { previewSearch } from '@/lib/docs/preview-search';
import { getProjectBuildRoot } from '@/lib/docs/fs';
import { isDocsLang, SUPPORTED_DOCS_LANGUAGES, type DocsLang } from '@/lib/docs/types';

export const runtime = 'nodejs';

function buildEmptySearchIndex(lang: DocsLang) {
  return {
    lang,
    docs: [],
  };
}

export async function GET(request: NextRequest) {
  const lang = request.nextUrl.searchParams.get('lang');
  if (!isDocsLang(lang)) {
    return NextResponse.json(
      {
        error: `Invalid lang. Expected one of: ${SUPPORTED_DOCS_LANGUAGES.join(', ')}.`,
      },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const source = await resolveRequestDocsSource();
  if (getCliDocsRuntimeMode() === 'preview') return previewSearch(source, lang, 'v1');
  const buildRoot = await getProjectBuildRoot(source.projectId, source.customPath);
  const searchIndexPath = path.join(buildRoot, `search-index.${lang}.json`);

  try {
    const content = await readFile(searchIndexPath, 'utf8');
    return new NextResponse(content, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        // A cookie can select another project at this same URL.
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return NextResponse.json(buildEmptySearchIndex(lang), {
        headers: {
          'Cache-Control': 'private, no-store',
        },
      });
    }

    throw error;
  }
}
