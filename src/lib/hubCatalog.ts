import { QuestionDatabase } from '../types/question';

export const HUB_CATALOG_URL = 'https://cdn.jsdelivr.net/gh/HenCopper/silenon-acervo@main/catalog.json';

export interface HubCatalogItem {
  id: string;
  title: string;
  bank: string;
  year: number;
  day?: number;
  version?: string;
  questionCount: number;
  validQuestionCount?: number;
  hasForeignLanguageOptions?: boolean;
  triCalibrated?: boolean;
  description: string;
  zipUrl: string;
  sourceUrl?: string;
}

const HUB_CATALOG_TIMEOUT_MS = 10_000;

export async function fetchHubCatalog(signal?: AbortSignal): Promise<HubCatalogItem[]> {
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), HUB_CATALOG_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      globalThis.clearTimeout(timeoutId);
      controller.abort();
    } else {
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  let response: Response;
  try {
    response = await fetch(HUB_CATALOG_URL, { cache: 'no-cache', signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }

  if (!response.ok) {
    throw new Error(`Não foi possível carregar o catálogo (HTTP ${response.status}).`);
  }
  const data = await response.json();
  if (!Array.isArray(data)) {
    throw new Error('Formato inválido do catálogo da Biblioteca.');
  }
  return data
    .filter(
      (item): item is HubCatalogItem =>
        Boolean(
          item &&
            typeof item.id === 'string' &&
            typeof item.title === 'string' &&
            typeof item.zipUrl === 'string'
        )
    )
    .map((item) => {
      const rawUrl = item.zipUrl.trim();
      let resolvedZipUrl = '';
      try {
        const parsedUrl = /^https?:\/\//i.test(rawUrl)
          ? new URL(rawUrl)
          : new URL(rawUrl, HUB_CATALOG_URL);
        if (parsedUrl.protocol === 'https:') {
          resolvedZipUrl = parsedUrl.href;
        }
      } catch {
        resolvedZipUrl = '';
      }
      const normalizedVersion =
        typeof item.version === 'string' && item.version.trim()
          ? item.version.trim()
          : typeof (item as { version?: unknown }).version === 'number'
            ? String((item as { version?: unknown }).version)
            : undefined;
      return {
        ...item,
        ...(normalizedVersion ? { version: normalizedVersion } : {}),
        zipUrl: resolvedZipUrl,
      };
    })
    .filter((item) => item.zipUrl.startsWith('https://'));
}

export function extractFilenameFromUrl(url: string): string {
  const clean = url.split('?')[0].split('#')[0];
  const parts = clean.split('/');
  return parts[parts.length - 1] || 'caderno.zip';
}

function detectExamDay(text: string, explicitDay?: number): 1 | 2 | null {
  if (explicitDay === 1 || explicitDay === 2) return explicitDay;
  const lower = text.toLowerCase();
  if (/(?:1\s*[º°o]?\s*dia|dia\s*1\b|[-_]d1[-_]|caderno\s*[1-4]\b)/i.test(lower)) {
    return 1;
  }
  if (/(?:2\s*[º°o]?\s*dia|dia\s*2\b|[-_]d2[-_]|caderno\s*[5-8]\b)/i.test(lower)) {
    return 2;
  }
  return null;
}

type ExamEdition = 'ppl' | 'reaplicacao' | 'digital' | 'regular';

function detectExamEdition(text: string): ExamEdition {
  const lower = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (/\bppl\b/.test(lower)) return 'ppl';
  if (/\breaplicacao\b|\b2a?\s*aplicacao\b|\bsegunda\s*aplicacao\b/.test(lower)) return 'reaplicacao';
  if (/\bdigital\b/.test(lower)) return 'digital';
  return 'regular';
}

export function findInstalledDatabaseForCatalogItem(
  item: HubCatalogItem,
  databases: QuestionDatabase[]
): QuestionDatabase | undefined {
  const targetId = item.id.trim().toLowerCase();
  const targetFilename = extractFilenameFromUrl(item.zipUrl).trim().toLowerCase();
  const targetStem = targetFilename.replace(/\.zip$/i, '');
  const targetTitleLower = item.title.trim().toLowerCase();
  const targetSignature = `${targetId} ${targetTitleLower} ${targetFilename}`;
  const targetDay = detectExamDay(targetSignature, item.day);
  const targetEdition = detectExamEdition(targetSignature);

  return databases.find((db) => {
    if (!db) return false;
    const dbIdLower = String(db.id || '').trim().toLowerCase();
    if (dbIdLower === targetId) {
      return true;
    }
    const dbFilenameLower =
      typeof db.filename === 'string' ? db.filename.trim().toLowerCase() : '';
    if (dbFilenameLower && dbFilenameLower === targetFilename) {
      return true;
    }
    const dbNameLower = String(db.name || '').trim().toLowerCase();
    if (dbNameLower === targetStem || dbNameLower === targetTitleLower) {
      return true;
    }
    if (
      item.year &&
      dbNameLower.includes('enem') &&
      targetTitleLower.includes('enem') &&
      dbNameLower.includes(String(item.year))
    ) {
      const dbRefCode = String(db.questions?.[0]?.metadata?.reference_code || '');
      const dbExamName = String(db.questions?.[0]?.metadata?.exam_name || '');
      const dbSignature = `${dbIdLower} ${dbNameLower} ${dbFilenameLower} ${dbRefCode} ${dbExamName}`;
      const dbEdition = detectExamEdition(dbSignature);
      if (dbEdition !== targetEdition) {
        return false;
      }
      const dbDay = detectExamDay(dbSignature);
      if (targetDay !== null && dbDay !== null) {
        return targetDay === dbDay;
      }
      if (targetDay !== null && dbDay === null) {
        const hasForeignLang = (db.questions || []).some(
          (q) =>
            q.metadata?.language_option === 'Inglês' ||
            q.metadata?.language_option === 'Espanhol' ||
            q.metadata?.subject === 'Inglês' ||
            q.metadata?.subject === 'Espanhol'
        );
        const inferredDbDay: 1 | 2 = hasForeignLang ? 1 : 2;
        return targetDay === inferredDbDay;
      }
      return true;
    }
    return false;
  });
}
