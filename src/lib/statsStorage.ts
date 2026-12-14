import { UserStatistics } from '../types/question';
import { getTodayDateString } from './srsEngine';
import { recordAppHealthIssue } from './debugMonitor';

const MS_PER_DAY = 1000 * 3600 * 24;

export function parseIsoDateToUtcMs(dateStr?: string): number | null {
  if (typeof dateStr !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  return Number.isFinite(ms) ? ms : null;
}

export function createDefaultStatistics(todayDate: string = getTodayDateString()): UserStatistics {
  return {
    total_answered: 0,
    total_correct: 0,
    total_wrong: 0,
    streak_days: 1,
    last_study_date: todayDate,
    xp_points: 0,
    daily_goal_xp: 50,
    today_xp: 0,
    subject_stats: {},
  };
}

export const defaultStatistics: UserStatistics = createDefaultStatistics();

export function calculateDayDiff(fromDateStr?: string, toDateStr?: string): number | null {
  const fromUtc = parseIsoDateToUtcMs(fromDateStr);
  const toUtc = parseIsoDateToUtcMs(toDateStr);
  if (fromUtc === null || toUtc === null) return null;
  const diff = Math.round((toUtc - fromUtc) / MS_PER_DAY);
  return Number.isFinite(diff) ? diff : null;
}

/**
 * Normalizes a persisted UserStatistics object and reconciles streak_days / today_xp
 * against the given reference calendar date (YYYY-MM-DD).
 */
export function reconcileStatisticsForDate(
  raw: Partial<UserStatistics> | null | undefined,
  todayDate: string = getTodayDateString()
): UserStatistics {
  if (!raw || typeof raw !== 'object') {
    return createDefaultStatistics(todayDate);
  }

  const normalizedSubjectStats: Record<string, { total: number; correct: number }> = {};
  if (raw.subject_stats && typeof raw.subject_stats === 'object') {
    for (const [subj, entry] of Object.entries(raw.subject_stats)) {
      if (entry && typeof entry === 'object') {
        normalizedSubjectStats[subj] = {
          total: typeof entry.total === 'number' && Number.isFinite(entry.total) ? entry.total : 0,
          correct:
            typeof entry.correct === 'number' && Number.isFinite(entry.correct) ? entry.correct : 0,
        };
      }
    }
  }

  const xpPoints =
    typeof raw.xp_points === 'number' && Number.isFinite(raw.xp_points) && raw.xp_points >= 0
      ? raw.xp_points
      : 0;

  const stats: UserStatistics = {
    total_answered:
      typeof raw.total_answered === 'number' && Number.isFinite(raw.total_answered) && raw.total_answered >= 0
        ? raw.total_answered
        : 0,
    total_correct:
      typeof raw.total_correct === 'number' && Number.isFinite(raw.total_correct) && raw.total_correct >= 0
        ? raw.total_correct
        : 0,
    total_wrong:
      typeof raw.total_wrong === 'number' && Number.isFinite(raw.total_wrong) && raw.total_wrong >= 0
        ? raw.total_wrong
        : 0,
    streak_days:
      typeof raw.streak_days === 'number' && Number.isFinite(raw.streak_days) && raw.streak_days >= 1
        ? raw.streak_days
        : 1,
    last_study_date:
      typeof raw.last_study_date === 'string' && raw.last_study_date.trim()
        ? raw.last_study_date
        : todayDate,
    xp_points: xpPoints,
    daily_goal_xp:
      typeof raw.daily_goal_xp === 'number' &&
      Number.isFinite(raw.daily_goal_xp) &&
      raw.daily_goal_xp > 0
        ? raw.daily_goal_xp
        : 50,
    today_xp:
      typeof raw.today_xp === 'number' && Number.isFinite(raw.today_xp) && raw.today_xp >= 0
        ? raw.today_xp
        : 0,
    subject_stats: normalizedSubjectStats,
  };

  if (stats.last_study_date !== todayDate) {
    const diffDays = calculateDayDiff(stats.last_study_date, todayDate);
    if (diffDays !== null) {
      if (diffDays === 1) {
        // Continuous streak preserved until first study action of today
      } else if (diffDays > 1) {
        // Streak broken
        stats.streak_days = 1;
      }
    }
    stats.today_xp = 0;
  }

  return stats;
}

export function readProfileStatistics(
  statsKey: string,
  todayDate: string = getTodayDateString()
): UserStatistics {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(statsKey);
  } catch (err: unknown) {
    console.warn('[StatsStorage] Unable to access localStorage for statistics:', err);
    return createDefaultStatistics(todayDate);
  }

  if (!raw) {
    return createDefaultStatistics(todayDate);
  }

  try {
    const parsed = JSON.parse(raw) as Partial<UserStatistics>;
    return reconcileStatisticsForDate(parsed, todayDate);
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(`[StatsStorage] Corrupted JSON in ${statsKey}:`, detail);
    recordAppHealthIssue('storage', `Estatísticas corrompidas em ${statsKey}`, detail);
    return createDefaultStatistics(todayDate);
  }
}

export function writeProfileStatistics(statsKey: string, stats: UserStatistics): UserStatistics {
  try {
    localStorage.setItem(statsKey, JSON.stringify(stats));
  } catch (err: unknown) {
    console.warn('[StatsStorage] LocalStorage save error:', err);
  }
  return stats;
}

export function setProfileDailyGoalXP(
  statsKey: string,
  goal: number,
  todayDate: string = getTodayDateString()
): UserStatistics {
  const stats = readProfileStatistics(statsKey, todayDate);
  const clampedGoal = Number.isFinite(goal) ? Math.max(10, Math.min(500, goal)) : 50;
  stats.daily_goal_xp = clampedGoal;
  return writeProfileStatistics(statsKey, stats);
}

export function addProfileXP(
  statsKey: string,
  points: number,
  isCorrect: boolean,
  subject: string,
  todayDate: string = getTodayDateString()
): UserStatistics {
  const stats = readProfileStatistics(statsKey, todayDate);

  // Validate finite positive XP input (reject NaN, Infinity, negative or zero deltas without mutating progress)
  if (typeof points !== 'number' || !Number.isFinite(points) || points <= 0) {
    return stats;
  }

  const normalizedSubject =
    typeof subject === 'string' && subject.trim() ? subject.trim() : 'Geral';

  if (stats.last_study_date !== todayDate) {
    const diffDays = calculateDayDiff(stats.last_study_date, todayDate);
    if (diffDays === 1) {
      stats.streak_days = Math.max(1, stats.streak_days) + 1;
    } else if (diffDays !== null && diffDays > 1) {
      stats.streak_days = 1;
    }
  }

  stats.last_study_date = todayDate;
  stats.total_answered += 1;
  if (isCorrect) stats.total_correct += 1;
  else stats.total_wrong += 1;

  stats.xp_points += points;
  stats.today_xp += points;

  if (!stats.subject_stats[normalizedSubject]) {
    stats.subject_stats[normalizedSubject] = { total: 0, correct: 0 };
  }
  stats.subject_stats[normalizedSubject].total += 1;
  if (isCorrect) stats.subject_stats[normalizedSubject].correct += 1;

  return writeProfileStatistics(statsKey, stats);
}
