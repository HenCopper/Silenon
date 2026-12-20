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

interface InFlightSingleBankEntry {
  promise: Promise<LoadedDefaultZipBank>;
  controller: AbortController;
  activeCallers: number;
}

const DEFAULT_BANK_FETCH_TIMEOUT_MS = 30_000;
const inFlightSingleBankEntries = new Map<string, InFlightSingleBankEntry>();
const inFlightBanksPromises = new Map<string, Promise<LoadedDefaultZipBank[]>>();

function createAbortError(message: string): DOMException {
  return new DOMException(message, 'AbortError');
}

function raceWithAbortSignal<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  abortMessage: string,
  onCallerAbort?: () => void,
  onCallerDone?: () => void
): Promise<T> {
  if (!signal) {
    return promise.finally(() => {
      onCallerDone?.();
    });
  }
  if (signal.aborted) {
    onCallerAbort?.();
    return Promise.reject(createAbortError(abortMessage));
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      signal.removeEventListener('abort', handleAbort);
    };
    const handleAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      onCallerAbort?.();
      reject(createAbortError(abortMessage));
    };

    signal.addEventListener('abort', handleAbort, { once: true });

    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        onCallerDone?.();
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        onCallerDone?.();
        reject(err);
      }
    );
  });
}

function deduplicateDefaultSpecs(specs: DefaultZipBankSpec[]): DefaultZipBankSpec[] {
  const seen = new Set<string>();
  const unique: DefaultZipBankSpec[] = [];
  for (const spec of specs) {
    if (!spec || !spec.filename || !spec.url) continue;
    const key = spec.filename.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(spec);
  }
  return unique;
}

async function fetchDefaultZipBlobWithTimeout(
  spec: DefaultZipBankSpec,
  externalSignal?: AbortSignal
): Promise<Blob> {
  if (externalSignal?.aborted) {
    throw createAbortError('Download de banco padrão cancelado.');
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, DEFAULT_BANK_FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(spec.url, { signal: controller.signal });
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

    return await response.blob();
  } catch (err: unknown) {
    if (timedOut) {
      throw new Error(
        `Tempo limite esgotado (${Math.round(DEFAULT_BANK_FETCH_TIMEOUT_MS / 1000)}s) ao baixar banco padrão ${spec.filename}.`
      );
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

function loadSingleDefaultZipBank(
  spec: DefaultZipBankSpec,
  signal?: AbortSignal
): { promise: Promise<LoadedDefaultZipBank>; shared: boolean } {
  if (signal?.aborted) {
    return {
      promise: Promise.reject(createAbortError('Download de bancos padrão cancelado.')),
      shared: true,
    };
  }

  const key = spec.filename.trim().toLowerCase();
  let entry = inFlightSingleBankEntries.get(key);
  const shared = Boolean(entry);

  if (!entry) {
    const controller = new AbortController();
    const createdPromise = (async (): Promise<LoadedDefaultZipBank> => {
      const [{ importQuestionBankFromZip }] = await Promise.all([
        import('../lib/zipBankImporter'),
      ]);

      if (controller.signal.aborted) {
        throw createAbortError('Download de bancos padrão cancelado.');
      }

      const blob = await fetchDefaultZipBlobWithTimeout(spec, controller.signal);
      const file = new File([blob], spec.filename, {
        type: blob.type || 'application/zip',
      });

      const imported = await importQuestionBankFromZip(file);
      return {
        ...imported,
        isInitialActive: spec.isInitialActive,
      };
    })().finally(() => {
      const current = inFlightSingleBankEntries.get(key);
      if (current && current.controller === controller) {
        inFlightSingleBankEntries.delete(key);
      }
    });

    entry = {
      promise: createdPromise,
      controller,
      activeCallers: 0,
    };
    inFlightSingleBankEntries.set(key, entry);
  }

  const trackedEntry = entry;
  trackedEntry.activeCallers += 1;
  let released = false;
  const releaseCaller = (wasAborted: boolean) => {
    if (released) return;
    released = true;
    trackedEntry.activeCallers = Math.max(0, trackedEntry.activeCallers - 1);
    if (wasAborted && trackedEntry.activeCallers === 0) {
      trackedEntry.controller.abort();
    }
  };

  const callerPromise = raceWithAbortSignal(
    trackedEntry.promise,
    signal,
    'Download de bancos padrão cancelado.',
    () => releaseCaller(true),
    () => releaseCaller(false)
  );

  return { promise: callerPromise, shared };
}

async function fetchAndImportDefaultZipBanks(
  specs: DefaultZipBankSpec[],
  signal?: AbortSignal
): Promise<LoadedDefaultZipBank[]> {
  const importedBanks: LoadedDefaultZipBank[] = [];
  const ownedBankDatabaseIds: string[] = [];

  try {
    for (const spec of specs) {
      if (signal?.aborted) {
        throw createAbortError('Download de bancos padrão cancelado.');
      }

      const { promise, shared } = loadSingleDefaultZipBank(spec, signal);
      const imported = await promise;
      importedBanks.push(imported);
      if (!shared) {
        ownedBankDatabaseIds.push(imported.databaseId);
      }
    }

    return importedBanks;
  } catch (err) {
    // Roll back media blobs persisted by non-shared banks in this batch so partial boot failures leave zero orphan blobs
    if (ownedBankDatabaseIds.length > 0) {
      const { deleteDatabaseMedia } = await import('../lib/mediaBlobStorage');
      await Promise.all(
        ownedBankDatabaseIds.map((dbId) => deleteDatabaseMedia(dbId).catch(() => {}))
      );
    }
    throw err;
  }
}

export function loadDefaultZipQuestionBanks(
  specs: DefaultZipBankSpec[] = DEFAULT_ZIP_BANKS,
  signal?: AbortSignal
): Promise<LoadedDefaultZipBank[]> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError('Download de bancos padrão cancelado.'));
  }

  const targetSpecs = deduplicateDefaultSpecs(
    specs && specs.length > 0 ? specs : DEFAULT_ZIP_BANKS
  );
  const cacheKey = targetSpecs
    .map((s) => s.filename.trim().toLowerCase())
    .sort()
    .join('|');
  let sharedPromise = inFlightBanksPromises.get(cacheKey);
  if (!sharedPromise) {
    sharedPromise = fetchAndImportDefaultZipBanks(targetSpecs).finally(() => {
      inFlightBanksPromises.delete(cacheKey);
    });
    inFlightBanksPromises.set(cacheKey, sharedPromise);
  }
  return raceWithAbortSignal(sharedPromise, signal, 'Download de bancos padrão cancelado.');
}
