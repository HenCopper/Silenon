// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Question, UserAnswerRecord } from '../../types/question';
import { maybeReplenishLoadingTipsInBackground } from '../loadingTipsManager';

const mockGenerateMicroTipsBatch = vi.fn();
const mockGetAIKeys = vi.fn();

vi.mock('../aiOrchestrator', () => ({
  generateMicroTipsBatch: (...args: unknown[]) => mockGenerateMicroTipsBatch(...args),
  getAIKeys: () => mockGetAIKeys(),
}));

function buildSampleQuestion(id: number): Question {
  return {
    sequence_id: id,
    database_id: 'db_enem',
    metadata: {
      reference_code: `ENEM-2025-${id}`,
      subject: 'Física',
      topics: ['Eletrodinâmica'],
      year: 2025,
      exam_board: 'INEP',
      institution: 'ENEM',
      exam_name: 'ENEM 2025',
      role: 'Candidato',
    },
    associated_context: {
      has_associated_context: false,
      title: '',
      source: '',
      content: '',
    },
    stem: {
      full_text: 'Em um circuito com resistores em paralelo, qual grandeza permanece igual em todos os ramos?',
    },
    options: [
      {
        letter: 'A',
        text: 'A corrente elétrica total.',
        is_correct: false,
        why_wrong_or_right: 'Em paralelo, a corrente se divide entre os ramos.',
      },
      {
        letter: 'B',
        text: 'A diferença de potencial (tensão).',
        is_correct: true,
        why_wrong_or_right: 'Todos os ramos compartilham os mesmos nós, logo a tensão é igual.',
      },
    ],
    resolution: {
      cot_reasoning: 'Em associação paralela, a ddp é constante.',
      deduced_answer: 'B',
      pedagogical_explanation: 'Resistores em paralelo estão submetidos à mesma tensão elétrica.',
    },
  };
}

describe('loadingTipsManager background replenishment', () => {
  const PROFILE_ID = 'profile_tips_test';
  const META_KEY = `silenon_loading_tips_meta_v1_${PROFILE_ID}`;

  beforeEach(() => {
    localStorage.clear();
    mockGetAIKeys.mockReturnValue({ groqApiKey: 'test-groq-key', geminiApiKey: '' });
    mockGenerateMicroTipsBatch.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not increment dailyCount or mark question in recentErrorQuestionIds when generateMicroTipsBatch returns empty', async () => {
    mockGenerateMicroTipsBatch.mockResolvedValueOnce([]);

    const question = buildSampleQuestion(42);
    const answers: Record<number, UserAnswerRecord[]> = {
      42: [
        {
          question_id: 42,
          selected_letter: 'A',
          is_correct: false,
          timestamp: Date.now(),
          time_spent_seconds: 15,
          mode: 'practice',
        },
      ],
    };

    await maybeReplenishLoadingTipsInBackground({
      profileId: PROFILE_ID,
      questions: [question],
      answers,
      activeDatabaseId: 'all',
      triggerReason: 'new-error',
    });

    expect(mockGenerateMicroTipsBatch).toHaveBeenCalledTimes(1);
    const metaRaw = localStorage.getItem(META_KEY);
    expect(metaRaw).not.toBeNull();
    const meta = JSON.parse(metaRaw!);
    expect(meta.dailyCount).toBe(0);
    expect(meta.recentErrorQuestionIds).toEqual([]);
  });

  it('does not increment dailyCount or mark question in recentErrorQuestionIds when generateMicroTipsBatch throws', async () => {
    mockGenerateMicroTipsBatch.mockRejectedValueOnce(new Error('Network timeout'));

    const question = buildSampleQuestion(77);
    const answers: Record<number, UserAnswerRecord[]> = {
      77: [
        {
          question_id: 77,
          selected_letter: 'A',
          is_correct: false,
          timestamp: Date.now(),
          time_spent_seconds: 15,
          mode: 'practice',
        },
      ],
    };

    await maybeReplenishLoadingTipsInBackground({
      profileId: PROFILE_ID,
      questions: [question],
      answers,
      activeDatabaseId: 'all',
      triggerReason: 'new-error',
    });

    expect(mockGenerateMicroTipsBatch).toHaveBeenCalledTimes(1);
    const metaRaw = localStorage.getItem(META_KEY);
    expect(metaRaw).not.toBeNull();
    const meta = JSON.parse(metaRaw!);
    expect(meta.dailyCount).toBe(0);
    expect(meta.recentErrorQuestionIds).toEqual([]);
  });
});
