import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FilterState, Question, SRSItem, UserBookmark } from '../../types/question';
import {
  FastSearchEngine,
  isUnsafeRegexPattern,
  MAX_REGEX_PATTERN_LENGTH,
  normalizeText,
} from '../searchEngine';

const DEFAULT_FILTERS: FilterState = {
  database_id: 'all',
  subject: 'all',
  exam_board: 'all',
  year: 'all',
  topic: 'all',
  status: 'all',
  searchQuery: '',
};

function makeQuestion(
  id: number,
  params: {
    db?: string;
    subject: string;
    board: string;
    year: number;
    topics: string[];
    stem: string;
    answer?: string;
  }
): Question {
  return {
    sequence_id: id,
    database_id: params.db || 'db_main',
    metadata: {
      reference_code: `Q-${id}`,
      subject: params.subject,
      topics: params.topics,
      year: params.year,
      exam_board: params.board,
      institution: 'ENEM',
      exam_name: 'ENEM',
      role: 'Geral',
    },
    associated_context: {
      has_associated_context: false,
      title: '',
      source: '',
      content: '',
    },
    stem: { full_text: params.stem },
    options: [
      { letter: 'A', text: 'Opção A', is_correct: true, why_wrong_or_right: 'Correta.' },
      { letter: 'B', text: 'Opção B', is_correct: false, why_wrong_or_right: 'Incorreta.' },
    ],
    resolution: {
      cot_reasoning: '',
      deduced_answer: params.answer || 'A',
      pedagogical_explanation: 'Explicação padrão.',
    },
  };
}

describe('FastSearchEngine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-10T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const pool: Question[] = [
    makeQuestion(1, {
      db: 'db_enem',
      subject: 'Biologia',
      board: 'INEP',
      year: 2024,
      topics: ['Fotossíntese', 'Ecologia'],
      stem: 'A fotossíntese realiza a conversão de energia luminosa em química.',
    }),
    makeQuestion(2, {
      db: 'db_enem',
      subject: 'Física',
      board: 'INEP',
      year: 2023,
      topics: ['Cinemática'],
      stem: 'Um móvel percorre uma distância com aceleração constante.',
    }),
    makeQuestion(3, {
      db: 'db_fuvest',
      subject: 'Biologia',
      board: 'FUVEST',
      year: 2024,
      topics: ['Genética'],
      stem: 'A replicação do DNA ocorre na fase S da intérfase.',
    }),
    // Exact duplicate of question 1 in another database
    makeQuestion(4, {
      db: 'db_extra',
      subject: 'Biologia',
      board: 'INEP',
      year: 2024,
      topics: ['Fotossíntese', 'Ecologia'],
      stem: 'A fotossíntese realiza a conversão de energia luminosa em química.',
    }),
  ];

  it('normalizes diacritics and case cleanly', () => {
    expect(normalizeText('  Fotossíntese & AÇÃO ')).toBe('fotossintese & acao');
  });

  it('indexes facets and deduplicates twin matches in filter results', () => {
    const engine = new FastSearchEngine(pool);
    expect(engine.subjects).toEqual(['Biologia', 'Física']);
    expect(engine.examBoards).toEqual(['FUVEST', 'INEP']);
    expect(engine.years).toEqual([2024, 2023]);

    const allIndices = engine.filter(DEFAULT_FILTERS, {}, {}, {});
    expect(allIndices).toEqual([0, 1, 2]);
  });

  it('filters by subject, board, year, topic, database, and accent-insensitive text query', () => {
    const engine = new FastSearchEngine(pool);

    expect(
      engine.filter({ ...DEFAULT_FILTERS, subject: 'Biologia', exam_board: 'FUVEST' }, {}, {}, {})
    ).toEqual([2]);

    expect(
      engine.filter({ ...DEFAULT_FILTERS, year: 2023, topic: 'Cinemática' }, {}, {}, {})
    ).toEqual([1]);

    expect(
      engine.filter({ ...DEFAULT_FILTERS, database_id: 'db_extra' }, {}, {}, {})
    ).toEqual([3]);

    expect(
      engine.filter({ ...DEFAULT_FILTERS, searchQuery: 'fotossintese luminosa' }, {}, {}, {})
    ).toEqual([0]);

    expect(
      engine.filter({ ...DEFAULT_FILTERS, searchQuery: '/acelera[cç][aã]o/i' }, {}, {}, {})
    ).toEqual([1]);

    // Regex search with /g or /y flag must match all matching questions without stateful lastIndex false negatives
    expect(
      engine.filter({ ...DEFAULT_FILTERS, searchQuery: '/biologia/gi' }, {}, {}, {})
    ).toEqual([0, 2]);
    expect(
      engine.filter({ ...DEFAULT_FILTERS, searchQuery: '/inep/gy' }, {}, {}, {})
    ).toEqual([0, 1]);

    // Invalid regex safely returns empty list
    expect(
      engine.filter(
        { ...DEFAULT_FILTERS, searchQuery: '[unclosed', isRegexSearch: true },
        {},
        {},
        {}
      )
    ).toEqual([]);
  });

  it('filters by answer status, bookmarks, SRS due dates, and computes disjunctive facet counts', () => {
    const engine = new FastSearchEngine(pool);
    const srsMap: Record<number, SRSItem> = {
      1: {
        question_id: 1,
        repetition_count: 1,
        ease_factor: 2.5,
        interval_days: 1,
        next_review_date: '2026-05-09',
        last_reviewed_date: '2026-05-08',
        state: 'review',
        streak: 1,
        consecutive_correct: 1,
        total_reviews: 1,
        correct_reviews: 1,
      },
    };
    const bookmarksMap: Record<number, UserBookmark> = {
      2: { question_id: 2, note: 'Revisar fórmula', tags: [], created_at: 1000 },
    };
    const lastAnswerMap: Record<number, { is_correct: boolean }> = {
      1: { is_correct: true },
      4: { is_correct: true },
      2: { is_correct: false },
    };

    expect(
      engine.filter({ ...DEFAULT_FILTERS, status: 'correct' }, srsMap, bookmarksMap, lastAnswerMap)
    ).toEqual([0]);
    expect(
      engine.filter({ ...DEFAULT_FILTERS, status: 'wrong' }, srsMap, bookmarksMap, lastAnswerMap)
    ).toEqual([1]);
    expect(
      engine.filter(
        { ...DEFAULT_FILTERS, status: 'unanswered' },
        srsMap,
        bookmarksMap,
        lastAnswerMap
      )
    ).toEqual([2]);
    expect(
      engine.filter(
        { ...DEFAULT_FILTERS, status: 'bookmarked' },
        srsMap,
        bookmarksMap,
        lastAnswerMap
      )
    ).toEqual([1]);
    expect(
      engine.filter({ ...DEFAULT_FILTERS, status: 'srs_due' }, srsMap, bookmarksMap, lastAnswerMap)
    ).toEqual([0]);

    // Selecting subject='Física' still shows disjunctive subject counts for Biologia
    const facets = engine.getFacetCounts(
      { ...DEFAULT_FILTERS, subject: 'Física' },
      srsMap,
      bookmarksMap,
      lastAnswerMap
    );
    expect(facets.subjectCounts).toEqual({ Biologia: 2, Física: 1 });
    expect(facets.statusCounts).toEqual({
      all: 1,
      unanswered: 0,
      correct: 0,
      wrong: 1,
      bookmarked: 1,
      srs_due: 0,
    });
  });

  it('blocks abusive ReDoS regex patterns and oversized regex queries safely', () => {
    const engine = new FastSearchEngine(pool);

    expect(isUnsafeRegexPattern('(a+)+$')).toBe(true);
    expect(isUnsafeRegexPattern('([a-z]*)*')).toBe(true);
    expect(isUnsafeRegexPattern('(\\w+)\\1')).toBe(true);
    expect(isUnsafeRegexPattern('a{100,}')).toBe(true);
    expect(isUnsafeRegexPattern('a'.repeat(MAX_REGEX_PATTERN_LENGTH + 1))).toBe(true);

    // Safe regexes remain allowed
    expect(isUnsafeRegexPattern('acelera[cç][aã]o')).toBe(false);
    expect(isUnsafeRegexPattern('^.*biologia.*$')).toBe(false);

    // Engine returns empty list on unsafe regexes without catastrophic backtracking
    expect(
      engine.filter(
        { ...DEFAULT_FILTERS, searchQuery: '(a+)+$', isRegexSearch: true },
        {},
        {},
        {}
      )
    ).toEqual([]);
    expect(
      engine.filter(
        { ...DEFAULT_FILTERS, searchQuery: '/([a-z]+)+$/i' },
        {},
        {},
        {}
      )
    ).toEqual([]);

    // Plain text query over max length does not throw
    const veryLongQuery = 'fotossintese '.repeat(30);
    expect(() =>
      engine.filter({ ...DEFAULT_FILTERS, searchQuery: veryLongQuery }, {}, {}, {})
    ).not.toThrow();
    expect(
      engine.filter({ ...DEFAULT_FILTERS, searchQuery: veryLongQuery }, {}, {}, {})
    ).toEqual([0]);
  });
});
