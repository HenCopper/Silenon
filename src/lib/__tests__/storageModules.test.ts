// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_LEGACY_STORAGE_KEYS,
  ensureLegacyProgressMigrated,
  getActiveProfileId,
  getLegacyOwnerProfileId,
  resetLegacyMigrationState,
} from '../legacyStorageMigration';
import {
  addProfileXP,
  calculateDayDiff,
  createDefaultStatistics,
  parseIsoDateToUtcMs,
  readProfileStatistics,
  reconcileStatisticsForDate,
  setProfileDailyGoalXP,
  writeProfileStatistics,
} from '../statsStorage';

describe('legacyStorageMigration', () => {
  beforeEach(() => {
    localStorage.clear();
    resetLegacyMigrationState();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('migrates legacy unprefixed progress and last-question keys to the owner profile', () => {
    const legacyAnswers = JSON.stringify({ 101: [{ question_id: 101, is_correct: true }] });
    const legacyStats = JSON.stringify({ total_answered: 4, streak_days: 3 });
    const legacyBookmarks = JSON.stringify({ 101: { question_id: 101 } });

    localStorage.setItem(DEFAULT_LEGACY_STORAGE_KEYS.ANSWERS, legacyAnswers);
    localStorage.setItem(DEFAULT_LEGACY_STORAGE_KEYS.STATS, legacyStats);
    localStorage.setItem(DEFAULT_LEGACY_STORAGE_KEYS.BOOKMARKS, legacyBookmarks);
    localStorage.setItem(`${DEFAULT_LEGACY_STORAGE_KEYS.LAST_QUESTION}_all`, '12');
    localStorage.setItem(`${DEFAULT_LEGACY_STORAGE_KEYS.LAST_QUESTION}_enem_2025`, '7');

    ensureLegacyProgressMigrated('user_main');

    expect(localStorage.getItem(`${DEFAULT_LEGACY_STORAGE_KEYS.ANSWERS}_user_main`)).toBe(legacyAnswers);
    expect(localStorage.getItem(`${DEFAULT_LEGACY_STORAGE_KEYS.STATS}_user_main`)).toBe(legacyStats);
    expect(localStorage.getItem(`${DEFAULT_LEGACY_STORAGE_KEYS.BOOKMARKS}_user_main`)).toBe(legacyBookmarks);
    expect(localStorage.getItem(`${DEFAULT_LEGACY_STORAGE_KEYS.LAST_QUESTION}_user_main_all`)).toBe('12');
    expect(localStorage.getItem(`${DEFAULT_LEGACY_STORAGE_KEYS.LAST_QUESTION}_user_main_enem_2025`)).toBe('7');

    // Old unprefixed keys removed and completion flag set
    expect(localStorage.getItem(DEFAULT_LEGACY_STORAGE_KEYS.ANSWERS)).toBeNull();
    expect(localStorage.getItem(DEFAULT_LEGACY_STORAGE_KEYS.STATS)).toBeNull();
    expect(localStorage.getItem(DEFAULT_LEGACY_STORAGE_KEYS.BOOKMARKS)).toBeNull();
    expect(localStorage.getItem(`${DEFAULT_LEGACY_STORAGE_KEYS.LAST_QUESTION}_all`)).toBeNull();
    expect(localStorage.getItem(DEFAULT_LEGACY_STORAGE_KEYS.LEGACY_MIGRATION_DONE)).toBe('1');
  });

  it('does not overwrite already-scoped keys and skips already-scoped last-question keys', () => {
    localStorage.setItem(
      DEFAULT_LEGACY_STORAGE_KEYS.USER_PROFILES,
      JSON.stringify([{ id: 'user_main' }, { id: 'google_uid_42' }])
    );

    const existingScopedStats = JSON.stringify({ total_answered: 99, streak_days: 10 });
    const legacyStats = JSON.stringify({ total_answered: 2, streak_days: 1 });

    localStorage.setItem(`${DEFAULT_LEGACY_STORAGE_KEYS.STATS}_user_main`, existingScopedStats);
    localStorage.setItem(DEFAULT_LEGACY_STORAGE_KEYS.STATS, legacyStats);
    localStorage.setItem(`${DEFAULT_LEGACY_STORAGE_KEYS.LAST_QUESTION}_google_uid_42_all`, '33');

    ensureLegacyProgressMigrated();

    expect(localStorage.getItem(`${DEFAULT_LEGACY_STORAGE_KEYS.STATS}_user_main`)).toBe(existingScopedStats);
    expect(localStorage.getItem(DEFAULT_LEGACY_STORAGE_KEYS.STATS)).toBeNull();
    expect(localStorage.getItem(`${DEFAULT_LEGACY_STORAGE_KEYS.LAST_QUESTION}_google_uid_42_all`)).toBe('33');
    expect(
      localStorage.getItem(`${DEFAULT_LEGACY_STORAGE_KEYS.LAST_QUESTION}_user_main_google_uid_42_all`)
    ).toBeNull();
  });

  it('is idempotent once the migration completion flag is stored', () => {
    localStorage.setItem(DEFAULT_LEGACY_STORAGE_KEYS.LEGACY_MIGRATION_DONE, '1');
    localStorage.setItem(DEFAULT_LEGACY_STORAGE_KEYS.STATS, '{"total_answered":5}');

    ensureLegacyProgressMigrated('user_main');

    // Untouched because migration flag is already set
    expect(localStorage.getItem(DEFAULT_LEGACY_STORAGE_KEYS.STATS)).toBe('{"total_answered":5}');
    expect(localStorage.getItem(`${DEFAULT_LEGACY_STORAGE_KEYS.STATS}_user_main`)).toBeNull();
  });

  it('handles corrupted JSON in profile keys gracefully with fallback profile ID', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    localStorage.setItem(DEFAULT_LEGACY_STORAGE_KEYS.USER_PROFILES, '{invalid_json');
    localStorage.setItem(DEFAULT_LEGACY_STORAGE_KEYS.USER_ACCOUNT, '{also_invalid');

    expect(getLegacyOwnerProfileId('user_main')).toBe('user_main');
    expect(getActiveProfileId('user_main')).toBe('user_main');
    expect(warnSpy).toHaveBeenCalled();
  });
});

describe('statsStorage', () => {
  const STATS_KEY = 'memoriz_stats_v1_test_profile';

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses ISO calendar dates and computes day differences across month/year boundaries', () => {
    expect(parseIsoDateToUtcMs('2026-12-31')).not.toBeNull();
    expect(parseIsoDateToUtcMs('invalid-date')).toBeNull();
    expect(parseIsoDateToUtcMs('2026-13-01')).toBeNull();

    expect(calculateDayDiff('2026-12-31', '2027-01-01')).toBe(1);
    expect(calculateDayDiff('2026-02-28', '2026-03-01')).toBe(1);
    expect(calculateDayDiff('2026-05-10', '2026-05-15')).toBe(5);
    expect(calculateDayDiff('2026-05-10', '2026-05-10')).toBe(0);
  });

  it('reconciles streak_days and today_xp on same day, next day, and broken streak without copying total xp', () => {
    // Same day with today_xp === 0 and xp_points > 0 must NOT copy cumulative xp_points into today_xp
    const sameDayZero = reconcileStatisticsForDate(
      {
        ...createDefaultStatistics('2026-12-04'),
        streak_days: 4,
        xp_points: 120,
        today_xp: 0,
        last_study_date: '2026-12-04',
      },
      '2026-12-04'
    );
    expect(sameDayZero.streak_days).toBe(4);
    expect(sameDayZero.xp_points).toBe(120);
    expect(sameDayZero.today_xp).toBe(0);

    // Missing today_xp on same day must default to 0 rather than total xp_points
    const missingTodayXp = reconcileStatisticsForDate(
      {
        streak_days: 3,
        xp_points: 450,
        last_study_date: '2026-12-04',
      },
      '2026-12-04'
    );
    expect(missingTodayXp.xp_points).toBe(450);
    expect(missingTodayXp.today_xp).toBe(0);

    // Consecutive day preserves streak_days until action and resets today_xp to 0
    const consecutive = reconcileStatisticsForDate(
      {
        ...createDefaultStatistics('2026-12-03'),
        streak_days: 6,
        xp_points: 200,
        today_xp: 45,
        last_study_date: '2026-12-03',
      },
      '2026-12-04'
    );
    expect(consecutive.streak_days).toBe(6);
    expect(consecutive.today_xp).toBe(0);

    // Gap > 1 day breaks streak back to 1 and resets today_xp to 0
    const broken = reconcileStatisticsForDate(
      {
        ...createDefaultStatistics('2026-12-01'),
        streak_days: 9,
        xp_points: 300,
        today_xp: 50,
        last_study_date: '2026-12-01',
      },
      '2026-12-04'
    );
    expect(broken.streak_days).toBe(1);
    expect(broken.today_xp).toBe(0);
  });

  it('increments streak_days on consecutive day XP, preserves on same day, and resets on gap', () => {
    writeProfileStatistics(STATS_KEY, {
      ...createDefaultStatistics('2026-12-03'),
      streak_days: 3,
      xp_points: 40,
      today_xp: 40,
      total_answered: 4,
      total_correct: 3,
      total_wrong: 1,
      last_study_date: '2026-12-03',
    });

    // Consecutive day (2026-12-04): streak increments 3 -> 4, today_xp starts fresh from 0 -> 15
    const afterNextDay = addProfileXP(STATS_KEY, 15, true, 'Matemática', '2026-12-04');
    expect(afterNextDay.streak_days).toBe(4);
    expect(afterNextDay.last_study_date).toBe('2026-12-04');
    expect(afterNextDay.xp_points).toBe(55);
    expect(afterNextDay.today_xp).toBe(15);
    expect(afterNextDay.total_answered).toBe(5);
    expect(afterNextDay.total_correct).toBe(4);
    expect(afterNextDay.subject_stats['Matemática']).toEqual({ total: 1, correct: 1 });

    // Same day (2026-12-04): streak stays 4, wrong answer tracked
    const afterSameDay = addProfileXP(STATS_KEY, 5, false, 'Matemática', '2026-12-04');
    expect(afterSameDay.streak_days).toBe(4);
    expect(afterSameDay.xp_points).toBe(60);
    expect(afterSameDay.today_xp).toBe(20);
    expect(afterSameDay.total_answered).toBe(6);
    expect(afterSameDay.total_wrong).toBe(2);
    expect(afterSameDay.subject_stats['Matemática']).toEqual({ total: 2, correct: 1 });

    // Multi-day gap (2026-12-08): streak resets to 1, today_xp starts fresh -> 20
    const afterGap = addProfileXP(STATS_KEY, 20, true, 'Física', '2026-12-08');
    expect(afterGap.streak_days).toBe(1);
    expect(afterGap.last_study_date).toBe('2026-12-08');
    expect(afterGap.today_xp).toBe(20);
    expect(afterGap.xp_points).toBe(80);
    expect(afterGap.subject_stats['Física']).toEqual({ total: 1, correct: 1 });
  });

  it('clamps daily_goal_xp within [10, 500] and recovers cleanly from corrupted JSON', () => {
    const low = setProfileDailyGoalXP(STATS_KEY, 2, '2026-12-04');
    expect(low.daily_goal_xp).toBe(10);

    const high = setProfileDailyGoalXP(STATS_KEY, 999, '2026-12-04');
    expect(high.daily_goal_xp).toBe(500);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    localStorage.setItem(STATS_KEY, '{not_valid_json');

    const fallback = readProfileStatistics(STATS_KEY, '2026-12-04');
    expect(fallback.streak_days).toBe(1);
    expect(fallback.total_answered).toBe(0);
    expect(fallback.last_study_date).toBe('2026-12-04');
    expect(warnSpy).toHaveBeenCalled();
  });

  it('rejects non-finite, negative, and zero XP deltas in addProfileXP without mutating state', () => {
    writeProfileStatistics(STATS_KEY, {
      ...createDefaultStatistics('2026-12-04'),
      streak_days: 2,
      xp_points: 50,
      today_xp: 15,
      total_answered: 3,
      total_correct: 2,
      total_wrong: 1,
      last_study_date: '2026-12-04',
    });

    for (const invalidDelta of [NaN, Infinity, -Infinity, -25, 0]) {
      const next = addProfileXP(STATS_KEY, invalidDelta, true, 'Biologia', '2026-12-04');
      expect(next.xp_points).toBe(50);
      expect(next.today_xp).toBe(15);
      expect(next.total_answered).toBe(3);
      expect(next.subject_stats['Biologia']).toBeUndefined();
    }
  });
});
