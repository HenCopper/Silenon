import { QuestionBankRoot, QuestionDatabase } from '../types/question';
import type { ImportedZipBankResult } from '../lib/zipBankImporter';

export const initialQuestionBank: QuestionBankRoot = {
  schema_version: '2.0',
  title: 'Silenon',
  question_bank: [],
};

export interface DefaultZipBankSpec {
  url: string;
  filename: string;
  isInitialActive: boolean;
}

export interface LoadedDefaultZipBank extends ImportedZipBankResult {
  isInitialActive: boolean;
}

export const DEFAULT_ZIP_BANKS: DefaultZipBankSpec[] = [
  {
    url: 'https://cdn.jsdelivr.net/gh/HenCopper/silenon-acervo@main/bancos/oficiais/enem/2023/ENEM_2023_Dia2_Caderno6_Cinza.zip',
    filename: 'ENEM_2023_Dia2_Caderno6_Cinza.zip',
    isInitialActive: false,
  },
  {
    url: 'https://cdn.jsdelivr.net/gh/HenCopper/silenon-acervo@main/bancos/oficiais/enem/2024/ENEM_2024_Dia2_Caderno7_Azul.zip',
    filename: 'ENEM_2024_Dia2_Caderno7_Azul.zip',
    isInitialActive: false,
  },
  {
    url: 'https://cdn.jsdelivr.net/gh/HenCopper/silenon-acervo@main/bancos/oficiais/enem/2025/ENEM_2025_Dia2_Caderno8_Verde.zip',
    filename: 'ENEM_2025_Dia2_Caderno8_Verde.zip',
    isInitialActive: true,
  },
];

export function findMatchingDefaultDatabase(
  databases: QuestionDatabase[],
  spec: DefaultZipBankSpec
): QuestionDatabase | undefined {
  const targetFilename = spec.filename.trim().toLowerCase();
  const targetStem = targetFilename.replace(/\.zip$/i, '');
  const yearMatch = spec.filename.match(/\b(20\d{2})\b/);
  const targetYear = yearMatch ? Number(yearMatch[1]) : null;
  const isTargetDay1 = /(?:1\s*[º°o]?\s*dia|dia\s*1\b|[-_]d1[-_])/i.test(targetFilename);
  const isTargetDay2 = /(?:2\s*[º°o]?\s*dia|dia\s*2\b|[-_]d2[-_])/i.test(targetFilename);

  return databases.find((db) => {
    if (!db) return false;
    if (typeof db.filename === 'string' && db.filename.trim().toLowerCase() === targetFilename) {
      return true;
    }

    const dbNameLower = String(db.name || '').trim().toLowerCase();
    if (dbNameLower === targetStem) {
      return true;
    }

    if (db.is_default && targetYear !== null) {
      const dbIsDay1 = /(?:1\s*[º°o]?\s*dia|dia\s*1\b|[-_]d1[-_])/i.test(
        `${dbNameLower} ${db.filename || ''}`
      );
      const dbIsDay2 = /(?:2\s*[º°o]?\s*dia|dia\s*2\b|[-_]d2[-_])/i.test(
        `${dbNameLower} ${db.filename || ''}`
      );
      if ((isTargetDay1 && dbIsDay2) || (isTargetDay2 && dbIsDay1)) {
        return false;
      }
      if (dbNameLower.includes('enem') && dbNameLower.includes(String(targetYear))) {
        return true;
      }
      const firstQMeta = db.questions?.[0]?.metadata;
      if (
        firstQMeta?.year === targetYear &&
        String(firstQMeta?.exam_name || '').toLowerCase().includes('enem')
      ) {
        return true;
      }
    }

    return false;
  });
}

export function isDefaultBankPresent(
  databases: QuestionDatabase[],
  spec: DefaultZipBankSpec
): boolean {
  return Boolean(findMatchingDefaultDatabase(databases, spec));
}

export function getMissingDefaultZipBanks(
  databases: QuestionDatabase[]
): DefaultZipBankSpec[] {
  return DEFAULT_ZIP_BANKS.filter((spec) => !isDefaultBankPresent(databases, spec));
}

export function getOutdatedDefaultZipBanks(
  databases: QuestionDatabase[]
): DefaultZipBankSpec[] {
  return DEFAULT_ZIP_BANKS.filter((spec) => {
    const matchedDb = findMatchingDefaultDatabase(databases, spec);
    if (!matchedDb || !Array.isArray(matchedDb.questions) || matchedDb.questions.length === 0) {
      return false;
    }
    const sampleCot = String(matchedDb.questions[0]?.resolution?.cot_reasoning || '').trim();
    return !sampleCot || /^Questão\s+\d+\s+do\s+Caderno/i.test(sampleCot);
  });
}

const inFlightBanksPromises = new Map<string, Promise<LoadedDefaultZipBank[]>>();

async function fetchAndImportDefaultZipBanks(
  specs: DefaultZipBankSpec[]
): Promise<LoadedDefaultZipBank[]> {
  const importedBanks: LoadedDefaultZipBank[] = [];

  for (const spec of specs) {
    const response = await fetch(spec.url);
    if (!response.ok) {
      throw new Error(
        `Falha ao baixar banco padrão ${spec.filename} (HTTP ${response.status}).`
      );
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.toLowerCase().includes('text/html')) {
      throw new Error(
        `Resposta inválida ao carregar ${spec.filename}: conteúdo HTML retornado em vez de arquivo .zip.`
      );
    }

    const blob = await response.blob();
    const file = new File([blob], spec.filename, {
      type: blob.type || 'application/zip',
    });

    const { importQuestionBankFromZip } = await import('../lib/zipBankImporter');
    const imported = await importQuestionBankFromZip(file);
    importedBanks.push({
      ...imported,
      isInitialActive: spec.isInitialActive,
    });
  }

  return importedBanks;
}

export function loadDefaultZipQuestionBanks(
  specs: DefaultZipBankSpec[] = DEFAULT_ZIP_BANKS
): Promise<LoadedDefaultZipBank[]> {
  const targetSpecs = specs && specs.length > 0 ? specs : DEFAULT_ZIP_BANKS;
  const cacheKey = targetSpecs.map((s) => s.filename).join('|');
  let promise = inFlightBanksPromises.get(cacheKey);
  if (!promise) {
    promise = fetchAndImportDefaultZipBanks(targetSpecs).finally(() => {
      inFlightBanksPromises.delete(cacheKey);
    });
    inFlightBanksPromises.set(cacheKey, promise);
  }
  return promise;
}
