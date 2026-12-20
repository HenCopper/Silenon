import {
  LearningDiagnosisResult,
  MAX_REQUEST_CHAR_BUDGET,
  STRICT_SYSTEM_PROMPT_CONFIDENTIALITY_HEADER,
  resolveAIStorageProfileId,
} from './aiTypesAndModels';
import {
  extractSafeJson,
  formatRelativeTime,
  trimLinesToCharBudget,
} from './safetyAndFormatting';
import { executeGlobalChatCompletion } from './aiTransport';

const LAST_DIAGNOSIS_STORAGE_KEY = 'memoriz_ai_last_diagnosis_v1';

export function getSavedLearningDiagnosis(profileId?: string): LearningDiagnosisResult | null {
  if (typeof window === 'undefined') return null;
  try {
    const pid = resolveAIStorageProfileId(profileId);
    const scopedKey = `${LAST_DIAGNOSIS_STORAGE_KEY}_${pid}`;
    let raw = localStorage.getItem(scopedKey);
    if (!raw) {
      const legacyRaw = localStorage.getItem(LAST_DIAGNOSIS_STORAGE_KEY);
      if (legacyRaw) {
        raw = legacyRaw;
        try {
          localStorage.setItem(scopedKey, legacyRaw);
          localStorage.removeItem(LAST_DIAGNOSIS_STORAGE_KEY);
        } catch {
          // ignore
        }
      }
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LearningDiagnosisResult> | null;
    if (parsed && Array.isArray(parsed.priorityList) && Array.isArray(parsed.reinforcementList)) {
      return parsed as LearningDiagnosisResult;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveLearningDiagnosis(
  diagnosis: LearningDiagnosisResult,
  profileId?: string
): void {
  if (typeof window === 'undefined') return;
  try {
    const pid = resolveAIStorageProfileId(profileId);
    localStorage.setItem(`${LAST_DIAGNOSIS_STORAGE_KEY}_${pid}`, JSON.stringify(diagnosis));
  } catch (err) {
    console.warn('[AIOrchestrator] Failed to persist learning diagnosis:', err);
  }
}

/**
 * Gera o diagnóstico "Melhore meu Aprendizado" cruzando as dificuldades reais das interações
 * não analisadas do Quat com os temas de maior incidência do 2º Dia do ENEM (Matemática e Ciências da Natureza).
 */
export async function generateLearningImprovementDiagnosis(params: {
  profileId?: string;
  unanalyzedSummaries: Array<{
    questionId: number;
    subject: string;
    tags: string[];
    blockingTags: string[];
    studentTranscripts: string[];
    aiReasonings: string[];
    updatedAt: number;
  }>;
  recentAnswersSummary?: string;
  onStatusChange?: (status: string) => void;
}): Promise<LearningDiagnosisResult> {
  const { profileId, unanalyzedSummaries, recentAnswersSummary = '', onStatusChange } = params;

  const systemPrompt = `${STRICT_SYSTEM_PROMPT_CONFIDENTIALITY_HEADER}

Você é um estrategista pedagógico especialista no 2º Dia do ENEM (Domingo: Matemática e suas Tecnologias + Ciências da Natureza: Física, Química e Biologia).
Analise os registros reais de raciocínio e lacunas do estudante coletados pelo Otto e cruze-os com as questões fundamentais que mais caem no 2º Dia do ENEM (como Matemática Básica, Razão e Proporção, Estatística, Geometria, Funções, Eletrodinâmica, Termologia, Ondulatória, Ecologia, Bioenergética, Citologia, Estequiometria, Química Orgânica, Equilíbrio/pH).

ANCORAGEM ESTRITA EM EVIDÊNCIAS E ANTI-ALUCINAÇÃO:
- Baseie 100% do seu diagnóstico exclusivamente nas evidências concretas fornecidas: interações socráticas não analisadas salvas no IndexedDB e o resumo de respostas recentes do aluno.
- É TERMINANTEMENTE PROIBIDO inventar erros anteriores, criar históricos fictícios, extrapolar números ou deduzir desempenho em temas que o estudante ainda não resolveu na plataforma.
- Se houver ausência de registros em determinada disciplina (ex: o estudante não realizou questões de Física ou Biologia no período), declare expressamente a ausência desse registro no campo "summary" antes de recomendar foco geral nas questões fundamentais que mais caem.
- É PROIBIDO usar travessões (—) nos textos gerados.

Retorne EXCLUSIVAMENTE um JSON válido com esta estrutura exata:
{
  "summary": "Síntese clara, prática e objetiva do padrão atual do estudante para o 2º Dia do ENEM.",
  "priorityList": [
    {
      "topic": "Nome do Tópico Prioritário (Dia 2 ENEM)",
      "subject": "Matemática | Física | Química | Biologia",
      "reason": "Por que este tópico é prioridade cruzando a lacuna do aluno com os assuntos mais recorrentes do ENEM.",
      "action": "Ação prática e rápida de revisão ou resolução para hoje."
    }
  ],
  "reinforcementList": [
    {
      "topic": "Nome do Tópico de Reforço",
      "subject": "Disciplina",
      "tip": "Dica objetiva de fixação ou detalhe de atenção para não perder questão fundamental."
    }
  ]
}`;

  const sortedSummaries = [...unanalyzedSummaries].sort(
    (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)
  );
  const availableForUserChars = Math.max(4000, MAX_REQUEST_CHAR_BUDGET - systemPrompt.length - 512);
  const maxRecentAnswersChars = Math.min(40000, Math.floor(availableForUserChars * 0.25));
  const boundedRecentAnswers = trimLinesToCharBudget(recentAnswersSummary, maxRecentAnswersChars);
  const remainingForThreadsChars = Math.max(
    2000,
    availableForUserChars - boundedRecentAnswers.length - 200
  );

  const selectedThreadBlocks: string[] = [];
  let usedThreadChars = 0;
  for (let idx = 0; idx < sortedSummaries.length; idx++) {
    const item = sortedSummaries[idx];
    const relTime = formatRelativeTime(item.updatedAt || Date.now());
    const block = [
      `#${idx + 1} Questão #${item.questionId} (${item.subject}) - ${relTime}`,
      `Tópicos: ${item.tags.join(', ') || 'Geral'}`,
      `Lacunas Diagnosticadas (blockingTags): ${item.blockingTags.join(', ') || 'Em análise'}`,
      `Dúvidas/Falas do Aluno: ${item.studentTranscripts.join(' | ')}`,
      `Diagnóstico Interno da IA: ${item.aiReasonings.join(' | ')}`,
    ].join('\n');

    if (usedThreadChars + block.length + 2 <= remainingForThreadsChars) {
      selectedThreadBlocks.push(block);
      usedThreadChars += block.length + 2;
    } else {
      break;
    }
  }

  const interactionsContext = selectedThreadBlocks.join('\n\n');

  const userContent = [
    `INTERAÇÕES NO OTTO NÃO ANALISADAS (${selectedThreadBlocks.length} questões):`,
    interactionsContext ||
      'Nenhuma interação detalhada no Otto disponível; baseie-se no histórico recente.',
    boundedRecentAnswers ? `\nRESUMO DE QUESTÕES RECENTES DO ALUNO:\n${boundedRecentAnswers}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const { text } = await executeGlobalChatCompletion(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ],
    {
      jsonMode: true,
      temperature: 0.35,
      flowName: 'learning-diagnosis',
      onStatusChange,
    }
  );

  const parsed = extractSafeJson(text);
  const summary = typeof parsed?.summary === 'string' ? parsed.summary.trim() : '';
  const rawPriority = Array.isArray(parsed?.priorityList) ? parsed.priorityList : [];
  const rawReinforcement = Array.isArray(parsed?.reinforcementList) ? parsed.reinforcementList : [];

  const priorityList = rawPriority
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .map((p) => ({
      topic: typeof p.topic === 'string' ? p.topic.trim() : '',
      subject: typeof p.subject === 'string' && p.subject.trim() ? p.subject.trim() : 'Matemática',
      reason:
        typeof p.reason === 'string' && p.reason.trim()
          ? p.reason.trim()
          : 'Alta recorrência nas questões fundamentais do 2º Dia.',
      action:
        typeof p.action === 'string' && p.action.trim()
          ? p.action.trim()
          : 'Revisar interpretação de comando e relações diretas/inversas.',
    }))
    .filter((p) => p.topic.length > 0);

  const reinforcementList = rawReinforcement
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .map((r) => ({
      topic: typeof r.topic === 'string' ? r.topic.trim() : '',
      subject:
        typeof r.subject === 'string' && r.subject.trim()
          ? r.subject.trim()
          : 'Ciências da Natureza',
      tip:
        typeof r.tip === 'string' && r.tip.trim()
          ? r.tip.trim()
          : 'Sublinhe grandezas nos eixos antes de aplicar qualquer fórmula.',
    }))
    .filter((r) => r.topic.length > 0);

  if (!parsed || !summary || (priorityList.length === 0 && reinforcementList.length === 0)) {
    throw new Error(
      'Diagnóstico retornado pela IA está incompleto ou malformado. O diagnóstico anterior foi mantido.'
    );
  }

  const result: LearningDiagnosisResult = {
    generatedAt: Date.now(),
    summary,
    priorityList,
    reinforcementList,
  };

  saveLearningDiagnosis(result, profileId);
  return result;
}
