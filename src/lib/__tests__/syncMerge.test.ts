import { describe, expect, it } from 'vitest';
import {
  mergeAnswersDeterministic,
  mergeBookmarksDeterministic,
  mergeCloudDatabasesWithLocal,
  mergeSRSItemsDeterministic,
  mergeStatisticsDeterministic,
  mergeStudyProgressDeterministic,
} from '../syncMerge';
import {
  Question,
  QuestionDatabase,
  SRSItem,
  UserAnswerRecord,
  UserBookmark,
  UserStatistics,
} from '../../types/question';

function makeAnswer(overrides: Partial<UserAnswerRecord>): UserAnswerRecord {
  return {
    question_id: 1,
    selected_letter: 'A',
    is_correct: true,
    timestamp: 1_700_000_000_000,
    time_spent_seconds: 30,
    mode: 'practice',
    ...overrides,
  };
}

function makeQuestion(seqId: number, dbId: string): Question {
  return {
    sequence_id: seqId,
    database_id: dbId,
    database_name: dbId,
    metadata: {
      reference_code: `Q-${seqId}`,
      subject: 'Matemática',
      topics: ['Funções', 'Afim'],
      year: 2024,
      exam_board: 'ENEM',
      institution: 'INEP',
      exam_name: 'ENEM 2024',
      role: 'Geral',
    },
    associated_context: {
      has_associated_context: false,
      title: '',
      source: '',
      content: '',
    },
    stem: {
      full_text: `Enunciado da questão ${seqId}`,
    },
    options: [
      { letter: 'A', text: 'Opção A', is_correct: true, why_wrong_or_right: 'Correta' },
      { letter: 'B', text: 'Opção B', is_correct: false, why_wrong_or_right: 'Incorreta' },
    ],
    resolution: {
      deduced_answer: 'A',
      cot_reasoning: 'Passo 1',
      pedagogical_explanation: 'Explicação',
    },
  };
}

describe('syncMerge deterministic cloud/local merging', () => {
  it('merges answers deterministically by question_id + timestamp without losing records across devices', () => {
    const localAnswers: Record<number, UserAnswerRecord[]> = {
      10: [
        makeAnswer({ question_id: 10, timestamp: 1000, selected_letter: 'B', is_correct: false }),
        makeAnswer({
          question_id: 10,
          timestamp: 3000,
          selected_letter: 'A',
          is_correct: true,
          content_hash: 'hash-10',
        }),
      ],
      20: [makeAnswer({ question_id: 20, timestamp: 2500, selected_letter: 'C', is_correct: true })],
    };

    const cloudAnswers: Record<number, UserAnswerRecord[]> = {
      10: [
        makeAnswer({ question_id: 10, timestamp: 2000, selected_letter: 'C', is_correct: false }),
        // Same (question_id, timestamp) as local 3000, but without content_hash
        makeAnswer({ question_id: 10, timestamp: 3000, selected_letter: 'A', is_correct: true }),
      ],
      30: [makeAnswer({ question_id: 30, timestamp: 1500, selected_letter: 'D', is_correct: true })],
    };

    const mergedAB = mergeAnswersDeterministic(localAnswers, cloudAnswers);
    const mergedBA = mergeAnswersDeterministic(cloudAnswers, localAnswers);

    expect(mergedAB).toEqual(mergedBA);
    expect(Object.keys(mergedAB).map(Number)).toEqual([10, 20, 30]);
    expect(mergedAB[10]).toHaveLength(3);
    expect(mergedAB[10].map((r) => r.timestamp)).toEqual([1000, 2000, 3000]);
    expect(mergedAB[10][2].content_hash).toBe('hash-10');
    expect(mergedAB[20]).toHaveLength(1);
    expect(mergedAB[30]).toHaveLength(1);
  });

  it('merges bookmarks by picking the most recent record per question_id commutatively', () => {
    const localBookmarks: Record<number, UserBookmark> = {
      1: { question_id: 1, note: 'Nota antiga local', tags: ['revisar'], created_at: 1000 },
      2: {
        question_id: 2,
        note: 'Nota atualizada local',
        tags: ['importante'],
        created_at: 1000,
        updated_at: 5000,
      },
      3: { question_id: 3, note: 'Só local', tags: [], created_at: 2000 },
    };

    const cloudBookmarks: Record<number, UserBookmark> = {
      1: {
        question_id: 1,
        note: 'Nota mais recente nuvem',
        tags: ['revisar', 'prova'],
        created_at: 1000,
        updated_at: 4000,
      },
      2: { question_id: 2, note: 'Nota velha nuvem', tags: [], created_at: 3000 },
      4: { question_id: 4, note: 'Só nuvem', tags: ['enem'], created_at: 2500 },
    };

    const mergedAB = mergeBookmarksDeterministic(localBookmarks, cloudBookmarks);
    const mergedBA = mergeBookmarksDeterministic(cloudBookmarks, localBookmarks);

    expect(mergedAB).toEqual(mergedBA);
    expect(mergedAB[1].note).toBe('Nota mais recente nuvem');
    expect(mergedAB[2].note).toBe('Nota atualizada local');
    expect(mergedAB[3].note).toBe('Só local');
    expect(mergedAB[4].note).toBe('Só nuvem');
  });

  it('merges SRS items and statistics deterministically keeping the most progressed state', () => {
    const localSRS: Record<number, SRSItem> = {
      5: {
        question_id: 5,
        repetition_count: 1,
        ease_factor: 2.5,
        interval_days: 1,
        next_review_date: '2026-05-11',
        last_reviewed_date: '2026-05-10',
        state: 'review',
        streak: 1,
        consecutive_correct: 1,
        total_reviews: 1,
        correct_reviews: 1,
      },
    };
    const cloudSRS: Record<number, SRSItem> = {
      5: {
        question_id: 5,
        repetition_count: 3,
        ease_factor: 2.7,
        interval_days: 7,
        next_review_date: '2026-05-19',
        last_reviewed_date: '2026-05-12',
        state: 'review',
        streak: 3,
        consecutive_correct: 3,
        total_reviews: 3,
        correct_reviews: 3,
      },
    };

    const mergedSRS = mergeSRSItemsDeterministic(localSRS, cloudSRS);
    expect(mergedSRS[5].last_reviewed_date).toBe('2026-05-12');
    expect(mergedSRS[5].total_reviews).toBe(3);

    const localStats: UserStatistics = {
      total_answered: 12,
      total_correct: 9,
      total_wrong: 3,
      streak_days: 4,
      last_study_date: '2026-05-12',
      xp_points: 180,
      daily_goal_xp: 60,
      today_xp: 45,
      subject_stats: { Matemática: { total: 8, correct: 6 } },
    };
    const cloudStats: UserStatistics = {
      total_answered: 15,
      total_correct: 10,
      total_wrong: 5,
      streak_days: 2,
      last_study_date: '2026-05-11',
      xp_points: 210,
      daily_goal_xp: 50,
      today_xp: 90,
      subject_stats: {
        Matemática: { total: 6, correct: 5 },
        Física: { total: 5, correct: 4 },
      },
    };

    const mergedStats = mergeStatisticsDeterministic(localStats, cloudStats)!;
    expect(mergedStats.total_answered).toBe(15);
    expect(mergedStats.xp_points).toBe(210);
    expect(mergedStats.last_study_date).toBe('2026-05-12');
    expect(mergedStats.today_xp).toBe(45);
    expect(mergedStats.streak_days).toBe(4);
    expect(mergedStats.subject_stats['Matemática']).toEqual({ total: 8, correct: 6 });
    expect(mergedStats.subject_stats['Física']).toEqual({ total: 5, correct: 4 });

    const fullMerged = mergeStudyProgressDeterministic(
      { stats: localStats, srsItems: localSRS, answers: {}, bookmarks: {} },
      { stats: cloudStats, srsItems: cloudSRS, answers: {}, bookmarks: {} }
    );
    expect(fullMerged.stats?.xp_points).toBe(210);
    expect(fullMerged.srsItems[5].total_reviews).toBe(3);
  });

  it('merges local and cloud databases preserving distinct content, local enrichments, and deletion tombstones', () => {
    const localDefault: QuestionDatabase = {
      id: 'default_main',
      name: 'ENEM 2024',
      questions: [makeQuestion(1, 'default_main')],
      created_at: 1000,
      is_default: true,
    };
    const enrichedQuestion: Question = {
      ...makeQuestion(2, 'custom_1'),
      resolution: {
        deduced_answer: 'A',
        cot_reasoning: 'Resolução detalhada enriquecida localmente com passo a passo completo.',
        pedagogical_explanation: 'Comentário pedagógico aprofundado.',
      },
    };
    const localCustom: QuestionDatabase = {
      id: 'custom_1',
      name: 'Meu Caderno',
      questions: [enrichedQuestion],
      created_at: 2000,
      is_default: false,
    };

    const cloudCustomUpdated: QuestionDatabase = {
      id: 'custom_1',
      name: 'Meu Caderno',
      questions: [
        {
          ...makeQuestion(2, 'custom_1'),
          resolution: { deduced_answer: 'A', cot_reasoning: '', pedagogical_explanation: '' },
        },
        makeQuestion(3, 'custom_1'),
      ],
      created_at: 3000,
      is_default: false,
    };
    const cloudSameContentDuplicate: QuestionDatabase = {
      id: 'different_id_same_content',
      name: '  enem 2024  ',
      questions: [makeQuestion(1, 'different_id_same_content')],
      created_at: 4000,
      is_default: false,
    };
    const cloudDistinctContentSameNameLen: QuestionDatabase = {
      id: 'different_id_distinct_content',
      name: '  enem 2024  ',
      questions: [makeQuestion(99, 'different_id_distinct_content')],
      created_at: 4500,
      is_default: false,
    };
    const cloudNewBank: QuestionDatabase = {
      id: 'custom_cloud_only',
      name: 'FUVEST 2025',
      questions: [makeQuestion(4, 'custom_cloud_only'), makeQuestion(5, 'custom_cloud_only')],
      created_at: 5000,
      is_default: false,
    };
    const cloudDeletedBank: QuestionDatabase = {
      id: 'deleted_by_user',
      name: 'Banco Excluído',
      questions: [makeQuestion(77, 'deleted_by_user')],
      created_at: 6000,
      is_default: false,
    };

    const merged = mergeCloudDatabasesWithLocal(
      [localDefault, localCustom],
      [
        cloudCustomUpdated,
        cloudSameContentDuplicate,
        cloudDistinctContentSameNameLen,
        cloudNewBank,
        cloudDeletedBank,
      ],
      ['deleted_by_user']
    );

    expect(merged).toHaveLength(4);
    expect(merged.find((d) => d.id === 'default_main')?.questions).toHaveLength(1);
    const mergedCustom = merged.find((d) => d.id === 'custom_1');
    expect(mergedCustom?.questions).toHaveLength(2);
    expect(mergedCustom?.questions[0]?.resolution.cot_reasoning).toContain(
      'enriquecida localmente'
    );
    expect(merged.find((d) => d.id === 'custom_cloud_only')?.name).toBe('FUVEST 2025');
    expect(merged.find((d) => d.id === 'different_id_same_content')).toBeUndefined();
    expect(merged.find((d) => d.id === 'different_id_distinct_content')).toBeDefined();
    expect(merged.find((d) => d.id === 'deleted_by_user')).toBeUndefined();
  });
});
