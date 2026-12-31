import { listStudioPages } from '@/lib/docs/fs';
import { type NextRequest } from 'next/server';

import { handleRouteError, json, readProjectQuery, requireLang } from '../_shared';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const lang = requireLang(request);
    const { projectId, customPath } = readProjectQuery(request);
    return json(await listStudioPages(lang, projectId, customPath));
  } catch (error) {
    return handleRouteError(error);
  }
}
