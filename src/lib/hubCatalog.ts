import { QuestionDatabase } from '../types/question';

export const HUB_CATALOG_URL = '/banks/catalog.json';

export interface HubCatalogItem {
  id: string;
  title: string;
  bank: string;
  year: number;
  questionCount: number;
  description: string;
  zipUrl: string;
  sourceUrl?: string;
}

export async function fetchHubCatalog(): Promise<HubCatalogItem[]> {
  const response = await fetch(HUB_CATALOG_URL, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(`Não foi possível carregar o catálogo (HTTP ${response.status}).`);
  }
  const data = await response.json();
  if (!Array.isArray(data)) {
    throw new Error('Formato inválido do catálogo da Biblioteca.');
  }
  return data.filter(
    (item): item is HubCatalogItem =>
      Boolean(item && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.zipUrl === 'string')
  );
}

export function extractFilenameFromUrl(url: string): string {
  const clean = url.split('?')[0].split('#')[0];
  const parts = clean.split('/');
  return parts[parts.length - 1] || 'caderno.zip';
}

export function findInstalledDatabaseForCatalogItem(
  item: HubCatalogItem,
  databases: QuestionDatabase[]
): QuestionDatabase | undefined {
  const targetId = item.id.trim().toLowerCase();
  const targetFilename = extractFilenameFromUrl(item.zipUrl).trim().toLowerCase();
  const targetStem = targetFilename.replace(/\.zip$/i, '');
  const targetTitleLower = item.title.trim().toLowerCase();

  return databases.find((db) => {
    if (!db) return false;
    if (String(db.id || '').trim().toLowerCase() === targetId) {
      return true;
    }
    if (typeof db.filename === 'string' && db.filename.trim().toLowerCase() === targetFilename) {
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
      return true;
    }
    return false;
  });
}
