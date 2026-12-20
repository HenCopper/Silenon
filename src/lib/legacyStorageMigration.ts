import { recordAppHealthIssue } from './debugMonitor';

export interface LegacyStorageKeysConfig {
  LEGACY_MIGRATION_DONE: string;
  ANSWERS: string;
  SRS: string;
  BOOKMARKS: string;
  SIMULADOS: string;
  STATS: string;
  STRIKES: string;
  UNANSWERED_TIMES: string;
  LAST_QUESTION: string;
  USER_ACCOUNT: string;
  USER_PROFILES: string;
}

export const DEFAULT_LEGACY_STORAGE_KEYS: LegacyStorageKeysConfig = {
  LEGACY_MIGRATION_DONE: 'silenon_legacy_progress_migrated_v1',
  ANSWERS: 'memoriz_answers_v1',
  SRS: 'memoriz_srs_v1',
  BOOKMARKS: 'memoriz_bookmarks_v1',
  SIMULADOS: 'memoriz_simulados_v1',
  STATS: 'memoriz_stats_v1',
  STRIKES: 'memoriz_option_strikes_v1',
  UNANSWERED_TIMES: 'memoriz_unanswered_times_v1',
  LAST_QUESTION: 'memoriz_last_question_index_v1',
  USER_ACCOUNT: 'memoriz_user_account_v1',
  USER_PROFILES: 'memoriz_user_profiles_v1',
};

const DEFAULT_FALLBACK_PROFILE_ID = 'user_main';

let legacyProgressMigrationDone = false;

interface StoredProfileStub {
  id?: unknown;
}

function safeParseJson<T>(raw: string, contextLabel: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(`[Storage] Failed to parse JSON for ${contextLabel}:`, detail);
    recordAppHealthIssue('storage', `JSON corrompido ao ler ${contextLabel}`, detail);
    return null;
  }
}

export function resetLegacyMigrationState(): void {
  legacyProgressMigrationDone = false;
}

export function getLegacyOwnerProfileId(
  defaultProfileId: string = DEFAULT_FALLBACK_PROFILE_ID,
  keys: LegacyStorageKeysConfig = DEFAULT_LEGACY_STORAGE_KEYS
): string {
  try {
    const profilesData = localStorage.getItem(keys.USER_PROFILES);
    if (profilesData) {
      const parsed = safeParseJson<StoredProfileStub[]>(profilesData, keys.USER_PROFILES);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const initialLocal = parsed.find(
          (p) => p?.id === 'user_main' || p?.id === 'local_default_user'
        );
        if (typeof initialLocal?.id === 'string' && initialLocal.id.trim()) {
          return initialLocal.id;
        }
        if (typeof parsed[0]?.id === 'string' && parsed[0].id.trim()) {
          return parsed[0].id;
        }
      }
    }

    const accountData = localStorage.getItem(keys.USER_ACCOUNT);
    if (accountData) {
      const parsedAccount = safeParseJson<StoredProfileStub>(accountData, keys.USER_ACCOUNT);
      if (typeof parsedAccount?.id === 'string' && parsedAccount.id.trim()) {
        return parsedAccount.id;
      }
    }
  } catch (err: unknown) {
    console.warn('[Storage] Unable to access localStorage for legacy owner profile lookup:', err);
  }
  return defaultProfileId;
}

export function getActiveProfileId(
  defaultProfileId: string = DEFAULT_FALLBACK_PROFILE_ID,
  keys: LegacyStorageKeysConfig = DEFAULT_LEGACY_STORAGE_KEYS
): string {
  try {
    const data = localStorage.getItem(keys.USER_ACCOUNT);
    if (data) {
      const parsed = safeParseJson<StoredProfileStub>(data, keys.USER_ACCOUNT);
      if (typeof parsed?.id === 'string' && parsed.id.trim()) {
        return parsed.id;
      }
    }
  } catch (err: unknown) {
    console.warn('[Storage] Unable to access localStorage for active profile lookup:', err);
  }
  return defaultProfileId;
}

export function ensureLegacyProgressMigrated(
  explicitOwnerProfileId?: string,
  defaultProfileId: string = DEFAULT_FALLBACK_PROFILE_ID,
  keys: LegacyStorageKeysConfig = DEFAULT_LEGACY_STORAGE_KEYS
): void {
  if (legacyProgressMigrationDone) return;

  try {
    if (localStorage.getItem(keys.LEGACY_MIGRATION_DONE) === '1') {
      legacyProgressMigrationDone = true;
      return;
    }

    const targetProfileId =
      explicitOwnerProfileId || getLegacyOwnerProfileId(defaultProfileId, keys);

    const legacyBaseKeys = [
      keys.ANSWERS,
      keys.SRS,
      keys.BOOKMARKS,
      keys.SIMULADOS,
      keys.STATS,
      keys.STRIKES,
      keys.UNANSWERED_TIMES,
    ];

    const keysToRemove: string[] = [];

    for (const baseKey of legacyBaseKeys) {
      const legacyVal = localStorage.getItem(baseKey);
      if (legacyVal !== null) {
        const scopedKey = `${baseKey}_${targetProfileId}`;
        if (localStorage.getItem(scopedKey) === null) {
          localStorage.setItem(scopedKey, legacyVal);
        }
        keysToRemove.push(baseKey);
      }
    }

    const lastQuestionPrefix = `${keys.LAST_QUESTION}_`;
    const knownProfileIds = new Set<string>([
      targetProfileId,
      defaultProfileId,
      'local_default_user',
      getActiveProfileId(defaultProfileId, keys),
    ]);

    const profilesData = localStorage.getItem(keys.USER_PROFILES);
    if (profilesData) {
      const parsed = safeParseJson<StoredProfileStub[]>(profilesData, keys.USER_PROFILES);
      if (Array.isArray(parsed)) {
        for (const p of parsed) {
          if (typeof p?.id === 'string' && p.id.trim()) {
            knownProfileIds.add(p.id);
          }
        }
      }
    }

    const matchingKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(lastQuestionPrefix)) {
        matchingKeys.push(key);
      }
    }

    for (const key of matchingKeys) {
      const suffix = key.slice(lastQuestionPrefix.length);
      let alreadyScoped = false;
      for (const pid of knownProfileIds) {
        if (suffix.startsWith(`${pid}_`)) {
          alreadyScoped = true;
          break;
        }
      }
      if (alreadyScoped) continue;

      const val = localStorage.getItem(key);
      if (val !== null) {
        const targetKey = `${lastQuestionPrefix}${targetProfileId}_${suffix}`;
        if (localStorage.getItem(targetKey) === null) {
          localStorage.setItem(targetKey, val);
        }
        keysToRemove.push(key);
      }
    }

    for (const oldKey of keysToRemove) {
      localStorage.removeItem(oldKey);
    }

    legacyProgressMigrationDone = true;
    localStorage.setItem(keys.LEGACY_MIGRATION_DONE, '1');
  } catch (err: unknown) {
    console.warn('[Storage] Error migrating legacy progress keys:', err);
  }
}
