import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchHubCatalog,
  findInstalledDatabaseForCatalogItem,
  HubCatalogItem,
} from '../hubCatalog';
import { QuestionDatabase } from '../../types/question';

describe('hubCatalog', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects remote http:// zipUrl entries while keeping https:// and relative catalog URLs', async () => {
    const payload = [
      {
        id: 'enem-2025-d1',
        title: 'ENEM 2025 - 1º Dia',
        bank: 'ENEM',
        year: 2025,
        day: 1,
        questionCount: 90,
        description: 'Caderno HTTPS válido',
        zipUrl: 'https://cdn.jsdelivr.net/gh/HenCopper/silenon-acervo@main/enem_2025_d1.zip',
      },
      {
        id: 'enem-insecure',
        title: 'ENEM Inseguro HTTP',
        bank: 'ENEM',
        year: 2025,
        day: 2,
        questionCount: 90,
        description: 'URL HTTP remota insegura',
        zipUrl: 'http://evil.example.com/enem_2025_d2.zip',
      },
      {
        id: 'enem-2025-d2',
        title: 'ENEM 2025 - 2º Dia',
        bank: 'ENEM',
        year: 2025,
        day: 2,
        version: '2.0.0',
        questionCount: 90,
        description: 'Caminho relativo resolvido via HTTPS',
        zipUrl: 'packs/enem_2025_d2.zip',
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const items = await fetchHubCatalog();
    expect(items.map((i) => i.id)).toEqual(['enem-2025-d1', 'enem-2025-d2']);
    expect(items[1].zipUrl).toMatch(/^https:\/\//);
    expect(items[1].version).toBe('2.0.0');
  });

  it('does not collide ENEM regular with ENEM PPL of the same year and day', () => {
    const regularCatalogItem: HubCatalogItem = {
      id: 'enem-2024-d2',
      title: 'ENEM 2024 - 2º Dia',
      bank: 'ENEM',
      year: 2024,
      day: 2,
      questionCount: 90,
      description: 'Aplicação regular',
      zipUrl: 'https://cdn.jsdelivr.net/gh/HenCopper/silenon-acervo@main/enem_2024_d2.zip',
    };

    const pplCatalogItem: HubCatalogItem = {
      id: 'enem-ppl-2024-d2',
      title: 'ENEM PPL 2024 - 2º Dia',
      bank: 'ENEM',
      year: 2024,
      day: 2,
      questionCount: 90,
      description: 'Aplicação PPL',
      zipUrl: 'https://cdn.jsdelivr.net/gh/HenCopper/silenon-acervo@main/enem_ppl_2024_d2.zip',
    };

    const installedRegularDb: QuestionDatabase = {
      id: 'zip_regular_2024_d2',
      name: 'ENEM 2024 (2º Dia)',
      filename: 'caderno_enem_2024_dia2.zip',
      questions: [],
      created_at: Date.now(),
      is_default: false,
    };

    const installedPplDb: QuestionDatabase = {
      id: 'zip_ppl_2024_d2',
      name: 'ENEM PPL 2024 (2º Dia)',
      filename: 'caderno_enem_ppl_2024_dia2.zip',
      questions: [],
      created_at: Date.now(),
      is_default: false,
    };

    expect(findInstalledDatabaseForCatalogItem(regularCatalogItem, [installedPplDb])).toBeUndefined();
    expect(findInstalledDatabaseForCatalogItem(pplCatalogItem, [installedRegularDb])).toBeUndefined();
    expect(
      findInstalledDatabaseForCatalogItem(regularCatalogItem, [installedPplDb, installedRegularDb])?.id
    ).toBe('zip_regular_2024_d2');
    expect(
      findInstalledDatabaseForCatalogItem(pplCatalogItem, [installedPplDb, installedRegularDb])?.id
    ).toBe('zip_ppl_2024_d2');
  });
});
