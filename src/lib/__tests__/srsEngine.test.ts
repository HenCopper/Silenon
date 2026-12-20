import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addDaysToDate,
  calculateNextSRS,
  createDefaultSRSItem,
  getMasteryBadge,
  getMasteryPercentage,
  getTodayDateString,
  isItemDueForReview,
} from '../srsEngine';

describe('srsEngine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-10T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('formats today date string and adds days accurately across month boundaries', () => {
    expect(getTodayDateString()).toBe('2026-05-10');
    expect(addDaysToDate('2026-05-10', 1)).toBe('2026-05-11');
    expect(addDaysToDate('2026-05-30', 3)).toBe('2026-06-02');
  });

  it('creates a default new SRS item with SM-2 baseline ease factor', () => {
    const item = createDefaultSRSItem(42);
    expect(item).toMatchObject({
      question_id: 42,
      repetition_count: 0,
      ease_factor: 2.5,
      interval_days: 0,
      next_review_date: '2026-05-10',
      last_reviewed_date: null,
      state: 'new',
      streak: 0,
      consecutive_correct: 0,
      total_reviews: 0,
      correct_reviews: 0,
    });
    expect(isItemDueForReview(item)).toBe(false);
    expect(getMasteryPercentage(item)).toBe(0);
  });

  it('handles rating 1 (failed/hard) by resetting streak and penalizing ease factor with 1.3 floor', () => {
    const initial = calculateNextSRS(undefined, 2, 10);
    const failed = calculateNextSRS(initial, 1, 10);

    expect(failed.repetition_count).toBe(0);
    expect(failed.interval_days).toBe(1);
    expect(failed.streak).toBe(0);
    expect(failed.consecutive_correct).toBe(0);
    expect(failed.state).toBe('learning');
    expect(failed.next_review_date).toBe('2026-05-11');
    expect(failed.ease_factor).toBeCloseTo(2.2, 5);

    let item = failed;
    for (let i = 0; i < 10; i++) {
      item = calculateNextSRS(item, 1, 10);
    }
    expect(item.ease_factor).toBe(1.3);
  });

  it('progresses intervals across repeated Good (2) and Easy (3) ratings until mastered', () => {
    const r1 = calculateNextSRS(undefined, 2, 99);
    expect(r1.interval_days).toBe(1);
    expect(r1.state).toBe('review');
    expect(r1.ease_factor).toBeCloseTo(2.45, 5);

    const r2 = calculateNextSRS(r1, 2, 99);
    expect(r2.interval_days).toBe(3);
    expect(r2.consecutive_correct).toBe(2);

    const r3 = calculateNextSRS(r2, 3, 99);
    expect(r3.interval_days).toBeGreaterThanOrEqual(7);
    expect(r3.ease_factor).toBeGreaterThan(r2.ease_factor);

    const r4 = calculateNextSRS(r3, 3, 99);
    const r5 = calculateNextSRS(r4, 3, 99);
    expect(r5.consecutive_correct).toBe(5);
    expect(r5.interval_days).toBeGreaterThanOrEqual(14);
    expect(r5.state).toBe('mastered');
    expect(getMasteryPercentage(r5)).toBe(100);
  });

  it('caps ease factor at 3.2 and interval_days at 180 on repeated Easy (3) ratings', () => {
    let item = calculateNextSRS(undefined, 3, 7);
    for (let i = 0; i < 12; i++) {
      item = calculateNextSRS(item, 3, 7);
    }
    expect(item.ease_factor).toBe(3.2);
    expect(item.interval_days).toBe(180);
  });

  it('handles invalid dates in addDaysToDate and uses 1.9 ease factor denominator in getMasteryPercentage', () => {
    expect(addDaysToDate('not-a-date', 4)).toBe('2026-05-14');
    expect(addDaysToDate('2026-99-99', 2)).toBe('2026-05-12');
    expect(addDaysToDate('2026-05-10', Number.NaN)).toBe('2026-05-10');

    // ease_factor = 3.2 -> (3.2 - 1.3) / 1.9 * 20 = 20; consecutive_correct = 2 -> 36; total = 56
    const highEaseItem = {
      ...createDefaultSRSItem(5),
      state: 'review' as const,
      total_reviews: 2,
      consecutive_correct: 2,
      ease_factor: 3.2,
    };
    expect(getMasteryPercentage(highEaseItem)).toBe(56);

    // ease_factor = 1.3 -> 0 ease contribution; consecutive_correct = 2 -> 36
    const minEaseItem = {
      ...highEaseItem,
      ease_factor: 1.3,
    };
    expect(getMasteryPercentage(minEaseItem)).toBe(36);
  });

  it('evaluates review due status and mastery badges correctly', () => {
    const dueItem = {
      ...createDefaultSRSItem(1),
      state: 'review' as const,
      next_review_date: '2026-05-10',
      total_reviews: 2,
      consecutive_correct: 2,
    };
    const futureItem = { ...dueItem, next_review_date: '2026-05-12' };

    expect(isItemDueForReview(undefined)).toBe(false);
    expect(isItemDueForReview(dueItem)).toBe(true);
    expect(isItemDueForReview(futureItem)).toBe(false);

    expect(getMasteryBadge(0).label).toBe('Novo');
    expect(getMasteryBadge(20).label).toBe('Aprendiz');
    expect(getMasteryBadge(55).label).toBe('Praticante');
    expect(getMasteryBadge(80).label).toBe('Especialista');
    expect(getMasteryBadge(100).label).toBe('Mestre ★');
  });
});
