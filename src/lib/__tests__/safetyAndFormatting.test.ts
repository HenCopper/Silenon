// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  extractSafeJson,
  stripAccidentalAnswerSpoilers,
} from '../ai/safetyAndFormatting';
import {
  generateLearningImprovementDiagnosis,
  getSavedLearningDiagnosis,
  saveLearningDiagnosis,
} from '../ai/learningDiagnosis';

const mockExecuteGlobalChatCompletion = vi.fn();

vi.mock('../ai/aiTransport', () => ({
  executeGlobalChatCompletion: (...args: unknown[]) => mockExecuteGlobalChatCompletion(...args),
}));

describe('stripAccidentalAnswerSpoilers', () => {
  it('preserves legitimate Portuguese phrases with lowercase articles and conjunctions', () => {
    const input =
      'Compare a alternativa a partir do texto, leia a letra e observe o gabarito e o contexto da questão.';
    expect(stripAccidentalAnswerSpoilers(input)).toBe(input);
  });

  it('redacts accidental uppercase option letters that reveal the answer', () => {
    const input = 'Portanto, a resposta correta é a alternativa C e o gabarito é letra C.';
    const output = stripAccidentalAnswerSpoilers(input);
    expect(output).not.toContain('alternativa C');
    expect(output).not.toContain('letra C');
    expect(output).toContain('opção correspondente');

    expect(stripAccidentalAnswerSpoilers('Portanto, a resposta correta é a letra B.')).toBe('');
  });
});

describe('extractSafeJson with LaTeX braces', () => {
  it('extracts valid JSON even when LaTeX braces appear before and after the JSON object', () => {
    const raw =
      'Considere a fração $\\frac{1}{2}$ antes da resposta.\n' +
      '{"summary": "Foco em razões e proporções", "priorityList": [{"topic": "Porcentagem"}]}\n' +
      'Lembre-se que $\\frac{3}{4} = 0{,}75$ ao final.';

    const parsed = extractSafeJson(raw);
    expect(parsed).toEqual({
      summary: 'Foco em razões e proporções',
      priorityList: [{ topic: 'Porcentagem' }],
    });
  });

  it('extracts JSON from fenced markdown blocks surrounded by LaTeX text', () => {
    const raw =
      'Expressão inicial: $x^{2} + \\frac{1}{2}$.\n```json\n{"ok": true, "value": 42}\n```\nExpressão final: $\\sqrt{9}$.';

    expect(extractSafeJson(raw)).toEqual({ ok: true, value: 42 });
  });
});

describe('generateLearningImprovementDiagnosis', () => {
  const PROFILE_ID = 'test_diag_profile';

  beforeEach(() => {
    localStorage.clear();
    mockExecuteGlobalChatCompletion.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects empty or incomplete AI responses without overwriting the previously saved diagnosis', async () => {
    const previousDiagnosis = {
      generatedAt: 1700000000000,
      summary: 'Diagnóstico anterior válido.',
      priorityList: [
        {
          topic: 'Razão e Proporção',
          subject: 'Matemática',
          reason: 'Alta incidência no 2º Dia.',
          action: 'Resolver 5 questões de regra de três.',
        },
      ],
      reinforcementList: [],
    };
    saveLearningDiagnosis(previousDiagnosis, PROFILE_ID);

    // Case 1: missing summary
    mockExecuteGlobalChatCompletion.mockResolvedValueOnce({
      text: JSON.stringify({
        summary: '   ',
        priorityList: [{ topic: 'Funções', subject: 'Matemática' }],
        reinforcementList: [],
      }),
    });

    await expect(
      generateLearningImprovementDiagnosis({
        profileId: PROFILE_ID,
        unanalyzedSummaries: [],
      })
    ).rejects.toThrow(/incompleto ou malformado/i);

    expect(getSavedLearningDiagnosis(PROFILE_ID)).toEqual(previousDiagnosis);

    // Case 2: summary present, but both priorityList and reinforcementList empty
    mockExecuteGlobalChatCompletion.mockResolvedValueOnce({
      text: JSON.stringify({
        summary: 'Resumo sem tópicos.',
        priorityList: [],
        reinforcementList: [],
      }),
    });

    await expect(
      generateLearningImprovementDiagnosis({
        profileId: PROFILE_ID,
        unanalyzedSummaries: [],
      })
    ).rejects.toThrow(/incompleto ou malformado/i);

    expect(getSavedLearningDiagnosis(PROFILE_ID)).toEqual(previousDiagnosis);
  });
});
