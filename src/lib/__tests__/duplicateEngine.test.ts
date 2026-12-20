import { describe, expect, it } from 'vitest';
import { Question } from '../../types/question';
import {
  buildTwinMap,
  countUniqueQuestions,
  deduplicateQuestions,
  getLegacyQuestionContentHash,
  getQuestionContentHash,
  normalizeContentString,
} from '../duplicateEngine';

function createSampleQuestion(overrides: Partial<Question> = {}): Question {
  return {
    sequence_id: 1,
    database_id: 'db_a',
    metadata: {
      reference_code: 'ENEM-2024-1',
      subject: 'Matemática',
      topics: ['Funções'],
      year: 2024,
      exam_board: 'INEP',
      institution: 'ENEM',
      exam_name: 'ENEM 2024',
      role: 'Candidato',
    },
    associated_context: {
      has_associated_context: false,
      title: '',
      source: '',
      content: '',
    },
    stem: {
      full_text: 'Qual o valor de 2 + 2?',
    },
    options: [
      { letter: 'A', text: '3', is_correct: false, why_wrong_or_right: 'Incorreta.' },
      { letter: 'B', text: '4', is_correct: true, why_wrong_or_right: 'Correta.' },
      { letter: 'C', text: '5', is_correct: false, why_wrong_or_right: 'Incorreta.' },
    ],
    resolution: {
      cot_reasoning: 'Soma direta.',
      deduced_answer: 'B',
      pedagogical_explanation: '2 + 2 = 4.',
    },
    ...overrides,
  };
}

describe('duplicateEngine', () => {
  it('normalizes whitespace, newlines, and casing consistently', () => {
    expect(normalizeContentString('  Olá,\r\n\tMundo   2026!  ')).toBe('olá, mundo 2026!');
    expect(normalizeContentString('')).toBe('');
  });

  it('produces compact h2_* hashes identical for equivalent questions across databases and option order', () => {
    const q1 = createSampleQuestion({ sequence_id: 10, database_id: 'db_1' });
    const q2 = createSampleQuestion({
      sequence_id: 25,
      database_id: 'db_2',
      stem: { full_text: '  QUAL O VALOR DE   2 + 2?\n' },
      options: [
        { letter: 'C', text: '5', is_correct: false, why_wrong_or_right: 'Incorreta.' },
        { letter: 'A', text: '3', is_correct: false, why_wrong_or_right: 'Incorreta.' },
        { letter: 'b', text: ' 4 ', is_correct: true, why_wrong_or_right: 'Correta.' },
      ],
      resolution: {
        cot_reasoning: 'Outra explicação',
        deduced_answer: 'b',
        pedagogical_explanation: 'Explicação diferente não altera o hash.',
      },
    });

    const hash1 = getQuestionContentHash(q1);
    const hash2 = getQuestionContentHash(q2);
    expect(hash1).toMatch(/^h2_[0-9a-f]{16}$/);
    expect(hash1).toBe(hash2);
    expect(getLegacyQuestionContentHash(q1)).toBe(getLegacyQuestionContentHash(q2));
    expect(getLegacyQuestionContentHash(q1)).toContain('§§§');
  });

  it('differentiates questions with identical stem when media differs while matching identical idb media across imports', () => {
    const qMediaA = createSampleQuestion({
      sequence_id: 1,
      media: [{ type: 'image', url: 'idb://media/zip_111/questoes/001/fig_a.png', alt_text: 'Figura A' }],
    });
    const qMediaASameFromOtherImport = createSampleQuestion({
      sequence_id: 2,
      media: [{ type: 'image', url: 'idb://media/zip_999/questoes/001/fig_a.png', alt_text: 'Figura A' }],
    });
    const qMediaB = createSampleQuestion({
      sequence_id: 3,
      media: [{ type: 'image', url: 'idb://media/zip_111/questoes/001/fig_b.png', alt_text: 'Figura B' }],
    });

    expect(getQuestionContentHash(qMediaA)).toBe(getQuestionContentHash(qMediaASameFromOtherImport));
    expect(getQuestionContentHash(qMediaA)).not.toBe(getQuestionContentHash(qMediaB));
    // Legacy hash ignores media for backward-compatible matching of older stored records
    expect(getLegacyQuestionContentHash(qMediaA)).toBe(getLegacyQuestionContentHash(qMediaB));
  });

  it('produces distinct hashes when context, stem, options, or answer differ', () => {
    const base = createSampleQuestion({ sequence_id: 1 });
    const diffAnswer = createSampleQuestion({
      sequence_id: 2,
      resolution: { ...base.resolution, deduced_answer: 'C' },
    });
    const diffContext = createSampleQuestion({
      sequence_id: 3,
      associated_context: {
        has_associated_context: true,
        title: 'Texto',
        source: 'Fonte',
        content: 'Contexto adicional importante.',
      },
    });

    expect(getQuestionContentHash(base)).not.toBe(getQuestionContentHash(diffAnswer));
    expect(getQuestionContentHash(base)).not.toBe(getQuestionContentHash(diffContext));
  });

  it('builds a bidirectional twinMap and deduplicates keeping first occurrence', () => {
    const q1 = createSampleQuestion({ sequence_id: 101, database_id: 'db_primary' });
    const q2 = createSampleQuestion({ sequence_id: 202, database_id: 'db_secondary' });
    const q3 = createSampleQuestion({
      sequence_id: 303,
      stem: { full_text: 'Qual a capital do Brasil?' },
    });

    const twinMap = buildTwinMap([q1, q2, q3]);
    expect(twinMap.get(101)).toEqual([101, 202]);
    expect(twinMap.get(202)).toEqual([101, 202]);
    expect(twinMap.get(303)).toEqual([303]);

    const deduped = deduplicateQuestions([q1, q2, q3]);
    expect(deduped.map((q) => q.sequence_id)).toEqual([101, 303]);
    expect(countUniqueQuestions([q1, q2, q3])).toBe(2);
  });
});
