import {
  QuestionDatabase,
  SRSItem,
  SimuladoResult,
  UserAnswerRecord,
  UserBookmark,
  UserStatistics,
} from '../types/question';

export interface MergeableStudyProgress {
  stats?: UserStatistics;
  srsItems?: Record<number, SRSItem>;
  answers?: Record<number, UserAnswerRecord[]>;
  bookmarks?: Record<number, UserBookmark>;
}

export function getAnswerTimestampMs(rec: UserAnswerRecord): number {
  const legacyTsMs = (rec as UserAnswerRecord & { timestamp_ms?: unknown }).timestamp_ms;
  if (typeof legacyTsMs === 'number' && Number.isFinite(legacyTsMs) && legacyTsMs > 0) {
    return legacyTsMs;
  }
  if (typeof rec.timestamp === 'number' && Number.isFinite(rec.timestamp) && rec.timestamp > 0) {
    return rec.timestamp;
  }
  if (typeof rec.timestamp === 'string') {
    const parsed = Date.parse(rec.timestamp);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

function pickRicherAnswerRecord(a: UserAnswerRecord, b: UserAnswerRecord): UserAnswerRecord {
  const scoreRecord = (rec: UserAnswerRecord): number => {
    let score = 0;
    if (rec.content_hash) score += 2;
    if (rec.database_id) score += 1;
    if (Array.isArray(rec.eliminated_options) && rec.eliminated_options.length > 0) score += 2;
    if (typeof rec.eliminated_options_timestamp === 'number') score += 1;
    if (typeof rec.time_spent_seconds === 'number' && rec.time_spent_seconds > 0) score += 1;
    return score;
  };

  const scoreA = scoreRecord(a);
  const scoreB = scoreRecord(b);
  if (scoreA !== scoreB) {
    return scoreA > scoreB ? a : b;
  }

  const keyA = `${a.selected_letter || ''}|${a.is_correct ? '1' : '0'}|${a.mode || ''}|${a.time_spent_seconds ?? 0}`;
  const keyB = `${b.selected_letter || ''}|${b.is_correct ? '1' : '0'}|${b.mode || ''}|${b.time_spent_seconds ?? 0}`;
  return keyA >= keyB ? a : b;
}

/**
 * Deterministically merges answer histories by (question_id + timestamp).
 * Commutative and idempotent: merge(A, B) === merge(B, A).
 */
export function mergeAnswersDeterministic(
  localAnswers?: Record<number, UserAnswerRecord[]>,
  remoteAnswers?: Record<number, UserAnswerRecord[]>
): Record<number, UserAnswerRecord[]> {
  const merged: Record<number, UserAnswerRecord[]> = {};
  const questionIds = new Set<number>();

  for (const source of [localAnswers, remoteAnswers]) {
    if (!source || typeof source !== 'object') continue;
    for (const rawQid of Object.keys(source)) {
      const qid = Number(rawQid);
      if (Number.isFinite(qid)) {
        questionIds.add(qid);
      }
    }
  }

  const sortedQids = Array.from(questionIds).sort((a, b) => a - b);

  for (const qid of sortedQids) {
    const localList = Array.isArray(localAnswers?.[qid]) ? localAnswers[qid] : [];
    const remoteList = Array.isArray(remoteAnswers?.[qid]) ? remoteAnswers[qid] : [];
    const byRecordKey = new Map<string, UserAnswerRecord>();

    for (const rec of [...localList, ...remoteList]) {
      if (!rec || typeof rec !== 'object') continue;
      const ts = getAnswerTimestampMs(rec);
      const normalizedRec: UserAnswerRecord = {
        ...rec,
        question_id: qid,
        ...(ts > 0 ? { timestamp: ts } : {}),
      };

      const recordKey =
        ts > 0
          ? `${qid}|${ts}`
          : `${qid}|0|${normalizedRec.selected_letter || ''}|${normalizedRec.is_correct ? '1' : '0'}|${normalizedRec.time_spent_seconds ?? ''}`;

      const existing = byRecordKey.get(recordKey);
      if (!existing) {
        byRecordKey.set(recordKey, normalizedRec);
      } else {
        byRecordKey.set(recordKey, pickRicherAnswerRecord(existing, normalizedRec));
      }
    }

    const combined = Array.from(byRecordKey.values());
    combined.sort((a, b) => {
      const timeDiff = getAnswerTimestampMs(a) - getAnswerTimestampMs(b);
      if (timeDiff !== 0) return timeDiff;
      const letterCmp = String(a.selected_letter || '').localeCompare(String(b.selected_letter || ''));
      if (letterCmp !== 0) return letterCmp;
      return Number(Boolean(a.is_correct)) - Number(Boolean(b.is_correct));
    });

    if (combined.length > 0) {
      merged[qid] = combined;
    }
  }

  return merged;
}

function getBookmarkRecencyMs(bm: UserBookmark): number {
  const updated = typeof bm.updated_at === 'number' && Number.isFinite(bm.updated_at) ? bm.updated_at : 0;
  const created = typeof bm.created_at === 'number' && Number.isFinite(bm.created_at) ? bm.created_at : 0;
  return Math.max(updated, created);
}

/**
 * Deterministically merges bookmarks by choosing the most recent record per question_id.
 * Commutative and idempotent: merge(A, B) === merge(B, A).
 */
export function mergeBookmarksDeterministic(
  localBookmarks?: Record<number, UserBookmark>,
  remoteBookmarks?: Record<number, UserBookmark>
): Record<number, UserBookmark> {
  const merged: Record<number, UserBookmark> = {};
  const questionIds = new Set<number>();

  for (const source of [localBookmarks, remoteBookmarks]) {
    if (!source || typeof source !== 'object') continue;
    for (const rawQid of Object.keys(source)) {
      const qid = Number(rawQid);
      if (Number.isFinite(qid)) {
        questionIds.add(qid);
      }
    }
  }

  const sortedQids = Array.from(questionIds).sort((a, b) => a - b);

  for (const qid of sortedQids) {
    const localBm = localBookmarks?.[qid];
    const remoteBm = remoteBookmarks?.[qid];

    if (localBm && !remoteBm) {
      merged[qid] = { ...localBm, question_id: qid };
      continue;
    }
    if (!localBm && remoteBm) {
      merged[qid] = { ...remoteBm, question_id: qid };
      continue;
    }
    if (!localBm || !remoteBm) continue;

    const localRecency = getBookmarkRecencyMs(localBm);
    const remoteRecency = getBookmarkRecencyMs(remoteBm);

    if (localRecency !== remoteRecency) {
      merged[qid] = localRecency > remoteRecency
        ? { ...localBm, question_id: qid }
        : { ...remoteBm, question_id: qid };
      continue;
    }

    const localNote = (localBm.note || '').trim();
    const remoteNote = (remoteBm.note || '').trim();
    if (localNote.length !== remoteNote.length) {
      merged[qid] = localNote.length > remoteNote.length
        ? { ...localBm, question_id: qid }
        : { ...remoteBm, question_id: qid };
      continue;
    }

    const localTagsCount = Array.isArray(localBm.tags) ? localBm.tags.length : 0;
    const remoteTagsCount = Array.isArray(remoteBm.tags) ? remoteBm.tags.length : 0;
    if (localTagsCount !== remoteTagsCount) {
      merged[qid] = localTagsCount > remoteTagsCount
        ? { ...localBm, question_id: qid }
        : { ...remoteBm, question_id: qid };
      continue;
    }

    merged[qid] = localNote >= remoteNote
      ? { ...localBm, question_id: qid }
      : { ...remoteBm, question_id: qid };
  }

  return merged;
}

/**
 * Deterministically merges SRS items per question_id, preferring the most recently reviewed / progressed item.
 */
export function mergeSRSItemsDeterministic(
  localSRS?: Record<number, SRSItem>,
  remoteSRS?: Record<number, SRSItem>
): Record<number, SRSItem> {
  const merged: Record<number, SRSItem> = {};
  const questionIds = new Set<number>();

  for (const source of [localSRS, remoteSRS]) {
    if (!source || typeof source !== 'object') continue;
    for (const rawQid of Object.keys(source)) {
      const qid = Number(rawQid);
      if (Number.isFinite(qid)) {
        questionIds.add(qid);
      }
    }
  }

  const sortedQids = Array.from(questionIds).sort((a, b) => a - b);

  for (const qid of sortedQids) {
    const localItem = localSRS?.[qid];
    const remoteItem = remoteSRS?.[qid];

    if (localItem && !remoteItem) {
      merged[qid] = { ...localItem, question_id: qid };
      continue;
    }
    if (!localItem && remoteItem) {
      merged[qid] = { ...remoteItem, question_id: qid };
      continue;
    }
    if (!localItem || !remoteItem) continue;

    const localDate = localItem.last_reviewed_date || '';
    const remoteDate = remoteItem.last_reviewed_date || '';
    if (localDate !== remoteDate) {
      merged[qid] = localDate > remoteDate
        ? { ...localItem, question_id: qid }
        : { ...remoteItem, question_id: qid };
      continue;
    }

    const localReviews = Number(localItem.total_reviews) || 0;
    const remoteReviews = Number(remoteItem.total_reviews) || 0;
    if (localReviews !== remoteReviews) {
      merged[qid] = localReviews > remoteReviews
        ? { ...localItem, question_id: qid }
        : { ...remoteItem, question_id: qid };
      continue;
    }

    const localNext = localItem.next_review_date || '';
    const remoteNext = remoteItem.next_review_date || '';
    if (localNext !== remoteNext) {
      merged[qid] = localNext > remoteNext
        ? { ...localItem, question_id: qid }
        : { ...remoteItem, question_id: qid };
      continue;
    }

    const localRep = Number(localItem.repetition_count) || 0;
    const remoteRep = Number(remoteItem.repetition_count) || 0;
    merged[qid] = localRep >= remoteRep
      ? { ...localItem, question_id: qid }
      : { ...remoteItem, question_id: qid };
  }

  return merged;
}

/**
 * Deterministically merges user statistics snapshots without losing accumulated XP or counts.
 */
export function mergeStatisticsDeterministic(
  localStats?: UserStatistics,
  remoteStats?: UserStatistics
): UserStatistics | undefined {
  if (!localStats && !remoteStats) return undefined;
  if (!localStats) return remoteStats ? { ...remoteStats, subject_stats: { ...(remoteStats.subject_stats || {}) } } : undefined;
  if (!remoteStats) return { ...localStats, subject_stats: { ...(localStats.subject_stats || {}) } };

  const localDate = localStats.last_study_date || '';
  const remoteDate = remoteStats.last_study_date || '';
  const latestDate = localDate >= remoteDate ? localDate : remoteDate;

  let todayXp: number;
  let streakDays: number;
  if (localDate === remoteDate) {
    todayXp = Math.max(Number(localStats.today_xp) || 0, Number(remoteStats.today_xp) || 0);
    streakDays = Math.max(Number(localStats.streak_days) || 1, Number(remoteStats.streak_days) || 1);
  } else if (localDate > remoteDate) {
    todayXp = Number(localStats.today_xp) || 0;
    streakDays = Number(localStats.streak_days) || 1;
  } else {
    todayXp = Number(remoteStats.today_xp) || 0;
    streakDays = Number(remoteStats.streak_days) || 1;
  }

  const subjectKeys = new Set<string>([
    ...Object.keys(localStats.subject_stats || {}),
    ...Object.keys(remoteStats.subject_stats || {}),
  ]);
  const mergedSubjects: Record<string, { total: number; correct: number }> = {};
  for (const subject of Array.from(subjectKeys).sort()) {
    const lSub = localStats.subject_stats?.[subject];
    const rSub = remoteStats.subject_stats?.[subject];
    const total = Math.max(Number(lSub?.total) || 0, Number(rSub?.total) || 0);
    const correct = Math.min(total, Math.max(Number(lSub?.correct) || 0, Number(rSub?.correct) || 0));
    mergedSubjects[subject] = { total, correct };
  }

  const totalCorrect = Math.max(Number(localStats.total_correct) || 0, Number(remoteStats.total_correct) || 0);
  const totalWrong = Math.max(Number(localStats.total_wrong) || 0, Number(remoteStats.total_wrong) || 0);
  const totalAnswered = Math.max(
    Number(localStats.total_answered) || 0,
    Number(remoteStats.total_answered) || 0,
    totalCorrect + totalWrong
  );

  const dailyGoalXp =
    typeof localStats.daily_goal_xp === 'number' && localStats.daily_goal_xp > 0
      ? localStats.daily_goal_xp
      : typeof remoteStats.daily_goal_xp === 'number' && remoteStats.daily_goal_xp > 0
        ? remoteStats.daily_goal_xp
        : 50;

  return {
    total_answered: totalAnswered,
    total_correct: totalCorrect,
    total_wrong: totalWrong,
    streak_days: streakDays,
    last_study_date: latestDate,
    xp_points: Math.max(Number(localStats.xp_points) || 0, Number(remoteStats.xp_points) || 0),
    daily_goal_xp: dailyGoalXp,
    today_xp: todayXp,
    subject_stats: mergedSubjects,
  };
}

/**
 * Deterministically merges simulado histories by ID, preserving newest first.
 */
export function mergeSimuladosDeterministic(
  localSimulados?: SimuladoResult[],
  remoteSimulados?: SimuladoResult[]
): SimuladoResult[] {
  const byId = new Map<string, SimuladoResult>();

  for (const list of [remoteSimulados, localSimulados]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item !== 'object' || !item.id) continue;
      const existing = byId.get(item.id);
      if (!existing) {
        byId.set(item.id, item);
      } else {
        const existingCount = Object.keys(existing.answers || {}).length;
        const nextCount = Object.keys(item.answers || {}).length;
        if (nextCount > existingCount || (nextCount === existingCount && String(item.date || '') >= String(existing.date || ''))) {
          byId.set(item.id, item);
        }
      }
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    const dateCmp = String(b.date || '').localeCompare(String(a.date || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(b.id || '').localeCompare(String(a.id || ''));
  });
}

/**
 * Deterministically merges full study progress snapshots between local and cloud sessions.
 */
export function mergeStudyProgressDeterministic(
  localData: MergeableStudyProgress,
  remoteData: MergeableStudyProgress
): {
  stats?: UserStatistics;
  srsItems: Record<number, SRSItem>;
  answers: Record<number, UserAnswerRecord[]>;
  bookmarks: Record<number, UserBookmark>;
} {
  return {
    stats: mergeStatisticsDeterministic(localData.stats, remoteData.stats),
    srsItems: mergeSRSItemsDeterministic(localData.srsItems, remoteData.srsItems),
    answers: mergeAnswersDeterministic(localData.answers, remoteData.answers),
    bookmarks: mergeBookmarksDeterministic(localData.bookmarks, remoteData.bookmarks),
  };
}

function getQuestionContentIdentity(q: QuestionDatabase['questions'][number]): string {
  if (q.content_hash && q.content_hash.trim()) {
    return `h:${q.content_hash.trim()}`;
  }
  const stem = String(q.stem?.full_text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  if (stem) {
    return `s:${stem}`;
  }
  const ref = String(q.metadata?.reference_code || '').trim().toUpperCase();
  if (ref) {
    return `r:${ref}`;
  }
  return `i:${q.sequence_id}`;
}

function getDatabaseContentSignature(db: QuestionDatabase): string {
  const qs = Array.isArray(db.questions) ? db.questions : [];
  const base = `${(db.name || '').trim().toLowerCase()}::${qs.length}`;
  if (qs.length === 0) return `${base}::empty`;
  const sampleIndices = new Set<number>();
  const edge = Math.min(5, qs.length);
  for (let i = 0; i < edge; i++) sampleIndices.add(i);
  for (let i = Math.max(0, qs.length - 5); i < qs.length; i++) sampleIndices.add(i);
  const sampled = Array.from(sampleIndices)
    .sort((a, b) => a - b)
    .map((idx) => getQuestionContentIdentity(qs[idx]))
    .join('|');
  return `${base}::${sampled}`;
}

function scoreQuestionRichness(q: QuestionDatabase['questions'][number]): number {
  let score = 0;
  if (q.resolution?.pedagogical_explanation?.trim()) score += 3;
  if (q.resolution?.cot_reasoning?.trim()) score += 2;
  if (q.associated_context?.content?.trim()) score += 1;
  if (Array.isArray(q.media) && q.media.length > 0) score += q.media.length * 2;
  if (Array.isArray(q.resolution?.media) && q.resolution.media.length > 0) {
    score += q.resolution.media.length * 2;
  }
  if (Array.isArray(q.options)) {
    for (const opt of q.options) {
      if (opt.why_wrong_or_right?.trim()) score += 1;
      if (opt.media_url?.trim()) score += 2;
      if (Array.isArray(opt.media) && opt.media.length > 0) score += opt.media.length * 2;
    }
  }
  return score;
}

function scoreDatabaseRichness(db: QuestionDatabase): number {
  let score = db.catalog_version ? 2 : 0;
  if (!Array.isArray(db.questions)) return score;
  for (const q of db.questions) {
    score += scoreQuestionRichness(q);
  }
  return score;
}

function mergeEnrichedLocalIntoCloudDatabase(
  localDb: QuestionDatabase,
  cloudDb: QuestionDatabase
): QuestionDatabase {
  const localByIdentity = new Map<string, QuestionDatabase['questions'][number]>();
  for (const lq of localDb.questions) {
    localByIdentity.set(getQuestionContentIdentity(lq), lq);
  }

  const mergedQuestions = cloudDb.questions.map((cq) => {
    const lq = localByIdentity.get(getQuestionContentIdentity(cq));
    if (!lq) return cq;
    if (scoreQuestionRichness(lq) > scoreQuestionRichness(cq)) {
      return {
        ...cq,
        media: Array.isArray(lq.media) && lq.media.length >= (cq.media?.length || 0) ? lq.media : cq.media,
        resolution: {
          ...cq.resolution,
          cot_reasoning:
            (lq.resolution?.cot_reasoning?.trim()?.length || 0) > (cq.resolution?.cot_reasoning?.trim()?.length || 0)
              ? lq.resolution.cot_reasoning
              : cq.resolution.cot_reasoning,
          pedagogical_explanation:
            (lq.resolution?.pedagogical_explanation?.trim()?.length || 0) >
            (cq.resolution?.pedagogical_explanation?.trim()?.length || 0)
              ? lq.resolution.pedagogical_explanation
              : cq.resolution.pedagogical_explanation,
          media:
            Array.isArray(lq.resolution?.media) && lq.resolution.media.length > (cq.resolution?.media?.length || 0)
              ? lq.resolution.media
              : cq.resolution.media,
        },
        options: Array.isArray(cq.options)
          ? cq.options.map((cOpt) => {
              const lOpt = Array.isArray(lq.options)
                ? lq.options.find((o) => o.letter === cOpt.letter)
                : undefined;
              if (!lOpt) return cOpt;
              return {
                ...cOpt,
                why_wrong_or_right:
                  (lOpt.why_wrong_or_right?.trim()?.length || 0) > (cOpt.why_wrong_or_right?.trim()?.length || 0)
                    ? lOpt.why_wrong_or_right
                    : cOpt.why_wrong_or_right,
                media_url: lOpt.media_url || cOpt.media_url,
                media:
                  Array.isArray(lOpt.media) && lOpt.media.length > (cOpt.media?.length || 0)
                    ? lOpt.media
                    : cOpt.media,
              };
            })
          : cq.options,
      };
    }
    return cq;
  });

  return {
    ...cloudDb,
    catalog_version: cloudDb.catalog_version || localDb.catalog_version,
    questions: mergedQuestions,
  };
}

/**
 * Deterministically merges local and cloud QuestionDatabase lists without duplicating banks,
 * preserving locally enriched banks and explicit deletions.
 */
export function mergeCloudDatabasesWithLocal(
  localDatabases: QuestionDatabase[],
  cloudDatabases: QuestionDatabase[],
  deletedDatabaseIds?: Iterable<string>
): QuestionDatabase[] {
  const deletedSet = new Set<string>(
    deletedDatabaseIds
      ? Array.from(deletedDatabaseIds)
          .map((id) => String(id || '').trim())
          .filter(Boolean)
      : []
  );

  if (!Array.isArray(cloudDatabases) || cloudDatabases.length === 0) {
    return localDatabases;
  }

  const merged = [...localDatabases];
  const byId = new Map<string, number>();
  const byContentSignature = new Map<string, number>();

  merged.forEach((dbItem, index) => {
    byId.set(dbItem.id, index);
    byContentSignature.set(getDatabaseContentSignature(dbItem), index);
  });

  for (const cloudDb of cloudDatabases) {
    if (!cloudDb || !Array.isArray(cloudDb.questions) || cloudDb.questions.length === 0) continue;
    if (deletedSet.has(cloudDb.id)) continue;

    const existingIdxById = byId.get(cloudDb.id);
    if (existingIdxById !== undefined) {
      const existing = merged[existingIdxById];
      if (!existing.is_default) {
        if (cloudDb.questions.length > existing.questions.length) {
          merged[existingIdxById] = mergeEnrichedLocalIntoCloudDatabase(existing, cloudDb);
        } else if (cloudDb.questions.length === existing.questions.length) {
          const localRichness = scoreDatabaseRichness(existing);
          const cloudRichness = scoreDatabaseRichness(cloudDb);
          if (cloudRichness > localRichness) {
            merged[existingIdxById] = mergeEnrichedLocalIntoCloudDatabase(existing, cloudDb);
          } else if (
            cloudRichness === localRichness &&
            (cloudDb.created_at || 0) > (existing.created_at || 0)
          ) {
            merged[existingIdxById] = mergeEnrichedLocalIntoCloudDatabase(existing, cloudDb);
          }
        }
      }
      continue;
    }

    const contentSig = getDatabaseContentSignature(cloudDb);
    if (byContentSignature.has(contentSig)) {
      continue;
    }

    byId.set(cloudDb.id, merged.length);
    byContentSignature.set(contentSig, merged.length);
    merged.push(cloudDb);
  }

  return merged;
}
