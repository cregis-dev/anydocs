import type { DocsLang } from './types.ts';

const LIMIT = 3;

export function searchHistoryKey(project: string, lang: DocsLang) {
  return `anydocs:recent-searches:v1:${project}:${lang}`;
}

export function recentKeywords(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const term = value.trim().replace(/\s+/g, ' ');
    if (!term || result.some((saved) => saved.toLowerCase() === term.toLowerCase())) continue;
    result.push(term);
    if (result.length === LIMIT) break;
  }
  return result;
}

function currentKey(lang: DocsLang) {
  const id = document.documentElement.dataset.docsProject;
  return id && searchHistoryKey(id, lang);
}

export function readSearchHistory(lang: DocsLang) {
  try {
    const key = currentKey(lang);
    return key ? recentKeywords(JSON.parse(localStorage.getItem(key) ?? '[]')) : [];
  } catch {
    return [];
  }
}

export function rememberSearch(lang: DocsLang, query: string) {
  if (!query.trim()) return;
  try {
    const key = currentKey(lang);
    if (key) localStorage.setItem(key, JSON.stringify(recentKeywords([query, ...readSearchHistory(lang)])));
  } catch {
    // Blocked or full browser storage must never prevent navigation.
  }
}

export function clearSearchHistory(lang: DocsLang) {
  try {
    const key = currentKey(lang);
    if (key) localStorage.removeItem(key);
  } catch {
    // History is optional, including in private windows.
  }
}
