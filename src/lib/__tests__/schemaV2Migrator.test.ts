import { describe, expect, it } from 'vitest';
import { Question } from '../../types/question';
import {
  normalizeQuestionBankToSchemaV2,
  normalizeQuestionToSchemaV2,
  SCHEMA_V2_VERSION,
} from '../schemaV2Migrator';

describe('schemaV2Migrator', () => {
  it('migrates minimal legacy question with defaults, deduced answer, and deterministic content hash', () => {
    const legacy = {
      stem: { full_text: 'Enunciado de teste legado.' },
      options: [
        { letter: 'A', text: 'Primeira' },
        { letter: 'B', text: 'Segunda', is_correct: true },
      ],
    } as unknown as Partial<Question>;

    const migrated = normalizeQuestionToSchemaV2(legacy, 7);

    expect(migrated.sequence_id).toBe(7);
    expect(migrated.question_format).toBe('multiple_choice');
    expect(migrated.resolution.deduced_answer).toBe('B');
    expect(migrated.options[0].is_correct).toBe(false);
    expect(migrated.options[1].is_correct).toBe(true);
    expect(migrated.options[1].why_wrong_or_right).toContain('correta');
    expect(migrated.metadata.reference_code).toBe('MEM-7');
    expect(migrated.metadata.subject).toBe('Conhecimentos Gerais');
    expect(migrated.content_hash).toBeTruthy();
    expect(migrated.provenance?.source_type).toBe('literal_banca');
    expect(migrated.difficulty?.estimated_level).toBe(3);
    expect(migrated.estimated_time_seconds).toBe(180);
  });

  it('auto-detects true_false_cespe format when two Certo/Errado options are provided', () => {
    const cespe = normalizeQuestionToSchemaV2(
      {
        sequence_id: 12,
        stem: { full_text: 'Julgue o item a seguir.' },
        options: [
          { letter: 'C', text: 'Certo' },
          { letter: 'E', text: 'Errado' },
        ],
        resolution: {
          cot_reasoning: 'Análise direta.',
          deduced_answer: 'C',
          pedagogical_explanation: 'Item correto.',
        },
      } as unknown as Partial<Question>,
      12
    );

    expect(cespe.question_format).toBe('true_false_cespe');
    expect(cespe.options[0].is_correct).toBe(true);
    expect(cespe.options[1].is_correct).toBe(false);
  });

  it('preserves rich v2 metadata including TRI parameters, INEP fields, and media sources', () => {
    const richRaw = {
      sequence_id: 45,
      source: 'Fonte Geral 2024',
      metadata: {
        reference_code: 'ENEM-45',
        subject: 'Matemática',
        topics: ['Probabilidade'],
        year: 2024,
        exam_board: 'INEP',
        institution: 'ENEM',
        role: 'Estudante',
        habilidade_inep: 'H28',
        co_item: 99123,
        in_item_aban: 1,
        tri: {
          param_a: 1.85,
          param_b: 0.42,
          param_c: 0.19,
          level_1_to_10: 6,
          difficulty_label: 'Médio',
        },
      },
      associated_context: {
        has_associated_context: false,
        title: 'Gráfico',
        source: '',
        content: 'Observe os dados abaixo.',
      },
      stem: { full_text: 'Calcule a probabilidade.' },
      options: [{ letter: 'A', text: '50%', tipo_distrator: 'Erro de escala' }],
      media: [{ type: 'image', url: 'img/1.png', alt_text: 'Gráfico' }],
      resolution: {
        cot_reasoning: 'Passo a passo',
        deduced_answer: 'A',
        pedagogical_explanation: 'Explicação detalhada',
      },
    } as unknown as Partial<Question>;

    const migrated = normalizeQuestionToSchemaV2(richRaw, 1);

    expect(migrated.associated_context.has_associated_context).toBe(true);
    expect(migrated.associated_context.source).toBe('Fonte Geral 2024');
    expect(migrated.metadata.habilidade_inep).toBe('H28');
    expect(migrated.metadata.co_item).toBe(99123);
    expect(migrated.metadata.in_item_aban).toBe(true);
    expect(migrated.metadata.tri).toEqual({
      param_a: 1.85,
      param_b: 0.42,
      param_c: 0.19,
      level_1_to_10: 6,
      difficulty_label: 'Médio',
    });
    expect(migrated.options[0].distractor_type).toBe('Erro de escala');
    expect(migrated.media?.[0]?.source).toBe('Fonte Geral 2024');
  });

  it('wraps an entire bank with the current Schema v2 version header', () => {
    const q = normalizeQuestionToSchemaV2(
      {
        stem: { full_text: 'Pergunta única' },
        options: [{ letter: 'A', text: 'Única' }],
      } as unknown as Partial<Question>,
      1
    );
    const bank = normalizeQuestionBankToSchemaV2([q]);

    expect(bank.schema_version).toBe(SCHEMA_V2_VERSION);
    expect(bank.question_bank).toHaveLength(1);
    expect(bank.question_bank[0].sequence_id).toBe(1);
  });
});
