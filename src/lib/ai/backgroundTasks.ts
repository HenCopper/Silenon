import type { Question } from '../../types/question';
import { LocalStorageManager } from '../storage';
import { getAIKeys, recordRequestLog } from '../aiTelemetry';
import {
  ThinkingCacheEntry,
  consolidateThinkingTags,
  getThinkingCacheEntry,
  saveThinkingCacheEntry,
} from '../thinkingCache';
import {
  AIMessage,
  AI_REQUEST_TIMEOUT_MS,
  AutoResolutionPayload,
  DEFAULT_GEMINI_MODEL,
  GROQ_FALLBACK_MODELS,
  GROQ_PRIMARY_MODEL,
} from './aiTypesAndModels';
import {
  extractSafeJson,
  needsAutoResolutionGeneration,
  stripAccidentalAnswerSpoilers,
} from './safetyAndFormatting';
import { callGeminiModel, callGroqModel, toAIErrorMeta } from './aiTransport';

const inFlightAutoResolutions = new Map<string, Promise<AutoResolutionPayload | null>>();
const activeAutoResolutionControllers = new Map<string, AbortController>();

function shouldShortCircuitGroqFallback(errMeta: { status?: number; message: string }): boolean {
  if (errMeta.status === 401 || errMeta.status === 403 || errMeta.status === 429) {
    return true;
  }
  return /\b(401|403|429)\b|rate.?limit|resource_exhausted|invalid.?api.?key/i.test(
    errMeta.message || ''
  );
}

/**
 * Gera silenciosamente em segundo plano o "Destrinchando" (explicação conceitual da pergunta sem spoiler de gabarito)
 * e os Comentários Pedagógicos curtos de cada alternativa, salvando diretamente na questão do banco ativo no LocalStorageManager.
 */
export async function autoGenerateAndPersistQuestionResolution(
  question: Question,
  signal?: AbortSignal
): Promise<AutoResolutionPayload | null> {
  if (!question || !needsAutoResolutionGeneration(question) || signal?.aborted) {
    return null;
  }

  const { groqApiKey, geminiApiKey } = getAIKeys();
  const cleanGroqKey = (groqApiKey || '').trim();
  const cleanGeminiKey = (geminiApiKey || '').trim();
  if (!cleanGroqKey && !cleanGeminiKey) {
    return null;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return null;
  }

  const dedupKey = `${question.content_hash || question.sequence_id}`;
  const existingPromise = inFlightAutoResolutions.get(dedupKey);
  if (existingPromise) {
    return existingPromise;
  }

  const taskController = new AbortController();
  activeAutoResolutionControllers.set(dedupKey, taskController);
  const handleCallerAbort = () => {
    taskController.abort();
  };
  if (signal) {
    if (signal.aborted) {
      taskController.abort();
    } else {
      signal.addEventListener('abort', handleCallerAbort, { once: true });
    }
  }

  const taskPromise = (async (): Promise<AutoResolutionPayload | null> => {
    try {
      if (taskController.signal.aborted) return null;

      const deducedAnswer = String(question.resolution?.deduced_answer || 'A')
        .trim()
        .toUpperCase();
      const optionsBlock = (question.options || [])
        .map((o) => `${o.letter}) ${o.text || '[Alternativa visual/imagem]'}`)
        .join('\n');

      const supportContext =
        question.associated_context?.has_associated_context &&
        question.associated_context?.content?.trim()
          ? `Texto de Apoio:\n${question.associated_context.content.trim().slice(0, 1200)}\n\n`
          : '';

      const systemPrompt = `Você é um professor especialista no ENEM. Gere dois conteúdos distintos em JSON para a questão fornecida:

1. "destrinchando":
   - Explicação conceitual da PERGUNTA EM SI (2 a 3 parágrafos claros e diretos).
   - Ensine o conteúdo, os porquês e o raciocínio que o enunciado cobra.
   - REGRA INVIOLÁVEL (ZERO SPOILER): É ESTRITAMENTE PROIBIDO revelar, citar ou entregar qual é a letra da alternativa correta (NUNCA escreva "Alternativa A/B/C/D/E", "letra C", "portanto a correta é..." ou equivalente). Foque 100% em ensinar o conceito e o fenômeno/cálculo que a questão exige.

2. "option_comments":
   - Objeto com uma chave para cada alternativa ("A", "B", "C", "D", "E").
   - Cada valor deve ser um Comentário Pedagógico CURTO E DIRETO (1 frase objetiva, ~12 a 28 palavras) dizendo diretamente por que aquela alternativa está certa ou por que está errada.

Retorne EXCLUSIVAMENTE um JSON válido neste formato exato:
{
  "destrinchando": "Explicação conceitual da pergunta em si, sem revelar nem citar nenhuma letra de alternativa...",
  "option_comments": {
    "A": "Comentário curto e direto dizendo objetivamente por que A está certa ou errada.",
    "B": "Comentário curto e direto dizendo objetivamente por que B está certa ou errada.",
    "C": "Comentário curto e direto dizendo objetivamente por que C está certa ou errada.",
    "D": "Comentário curto e direto dizendo objetivamente por que D está certa ou errada.",
    "E": "Comentário curto e direto dizendo objetivamente por que E está certa ou errada."
  }
}`;

      const userPrompt = [
        `Disciplina: ${question.metadata?.subject || 'Geral'}`,
        question.metadata?.topics?.length
          ? `Tópicos: ${question.metadata.topics.join(', ')}`
          : '',
        question.metadata?.habilidade_inep
          ? `Habilidade INEP: ${question.metadata.habilidade_inep}`
          : '',
        `${supportContext}Enunciado:\n${question.stem?.full_text || ''}`,
        `Alternativas:\n${optionsBlock}`,
        `Gabarito Oficial (APENAS PARA OS COMENTÁRIOS DAS ALTERNATIVAS — NUNCA REVELE NO CAMPO "destrinchando"): Alternativa ${deducedAnswer}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const messages: AIMessage[] = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ];

      let rawResponseText = '';

      if (cleanGroqKey) {
        const groqChain = [GROQ_PRIMARY_MODEL, ...GROQ_FALLBACK_MODELS];
        for (const model of groqChain) {
          if (taskController.signal.aborted) return null;
          try {
            const res = await callGroqModel(
              model,
              messages,
              cleanGroqKey,
              true,
              0.3,
              undefined,
              taskController.signal
            );
            if (res.text && res.text.trim()) {
              rawResponseText = res.text;
              break;
            }
          } catch (err: unknown) {
            const errMeta = toAIErrorMeta(err);
            if (errMeta.isExternalAbort || errMeta.name === 'AbortError' || taskController.signal.aborted) {
              return null;
            }
            if (shouldShortCircuitGroqFallback(errMeta)) {
              break;
            }
          }
        }
      }

      if (!rawResponseText && cleanGeminiKey && !taskController.signal.aborted) {
        try {
          const gemRes = await callGeminiModel(
            DEFAULT_GEMINI_MODEL,
            messages,
            cleanGeminiKey,
            true,
            undefined,
            AI_REQUEST_TIMEOUT_MS,
            undefined,
            undefined,
            undefined,
            taskController.signal
          );
          rawResponseText = gemRes.text;
        } catch (err: unknown) {
          const errMeta = toAIErrorMeta(err);
          if (errMeta.isExternalAbort || errMeta.name === 'AbortError' || taskController.signal.aborted) {
            return null;
          }
        }
      }

      if (!rawResponseText || taskController.signal.aborted) {
        return null;
      }

      const parsed = extractSafeJson(rawResponseText);
      if (!parsed || typeof parsed !== 'object') {
        return null;
      }

      const rawDestrinchando =
        typeof parsed.destrinchando === 'string' ? parsed.destrinchando.trim() : '';
      const cleanDestrinchando = stripAccidentalAnswerSpoilers(rawDestrinchando);
      if (!cleanDestrinchando || cleanDestrinchando.length < 30) {
        return null;
      }

      const rawOptionComments =
        parsed.option_comments && typeof parsed.option_comments === 'object'
          ? (parsed.option_comments as Record<string, unknown>)
          : {};

      const optionComments: Record<string, string> = {};
      for (const opt of question.options || []) {
        const letter = String(opt.letter || '').trim().toUpperCase();
        if (!letter) continue;
        const comment = String(
          rawOptionComments[letter] ?? rawOptionComments[letter.toLowerCase()] ?? ''
        )
          .replace(/\s+/g, ' ')
          .trim();
        if (comment) {
          optionComments[letter] = comment;
        }
      }

      const correctOptComment = optionComments[deducedAnswer] || '';
      const formattedPedagogicalLines: string[] = [];
      for (const opt of question.options || []) {
        const letter = String(opt.letter || '').trim().toUpperCase();
        const comment = optionComments[letter];
        if (comment) {
          formattedPedagogicalLines.push(`${letter}) ${comment}`);
        }
      }

      const pedagogical_explanation =
        formattedPedagogicalLines.length > 0
          ? formattedPedagogicalLines.join('\n')
          : correctOptComment || cleanDestrinchando;

      if (taskController.signal.aborted) {
        return null;
      }

      LocalStorageManager.updateQuestionResolution(
        question.sequence_id,
        question.content_hash,
        {
          cot_reasoning: cleanDestrinchando,
          pedagogical_explanation,
          optionComments,
        }
      );

      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('silenon:question-resolution-updated', {
            detail: {
              questionId: question.sequence_id,
              contentHash: question.content_hash,
              cot_reasoning: cleanDestrinchando,
              pedagogical_explanation,
              optionComments,
            },
          })
        );
      }

      return {
        cot_reasoning: cleanDestrinchando,
        pedagogical_explanation,
        optionComments,
      };
    } catch {
      return null;
    } finally {
      signal?.removeEventListener('abort', handleCallerAbort);
      inFlightAutoResolutions.delete(dedupKey);
      if (activeAutoResolutionControllers.get(dedupKey) === taskController) {
        activeAutoResolutionControllers.delete(dedupKey);
      }
    }
  })();

  inFlightAutoResolutions.set(dedupKey, taskPromise);
  return taskPromise;
}

const inFlightBackgroundThinking = new Map<string, Promise<ThinkingCacheEntry | null>>();
const activeBgThinkingControllers = new Map<string, AbortController>();

export async function runOttoBackgroundThinking(params: {
  profileId: string;
  question: Question;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<ThinkingCacheEntry | null> {
  const { question, forceRefresh = false, signal } = params;
  if (!question || typeof question.sequence_id !== 'number' || signal?.aborted) {
    return null;
  }

  const cleanProfileId =
    (typeof params.profileId === 'string' && params.profileId.trim()) ||
    LocalStorageManager.getUserAccount()?.id ||
    'user_main';
  const questionId = question.sequence_id;

  try {
    if (!forceRefresh) {
      const cached = await getThinkingCacheEntry(cleanProfileId, questionId);
      if (cached && cached.coreConcept && cached.stepHints.length > 0) {
        return cached;
      }
    }
  } catch {
    // Continua silenciosamente se leitura do cache falhar
  }

  if (signal?.aborted) {
    return null;
  }

  const { groqApiKey } = getAIKeys();
  const cleanGroqKey = (groqApiKey || '').trim();
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (!cleanGroqKey || isOffline) {
    return null;
  }

  const dedupKey = `${cleanProfileId}::${questionId}`;
  const existingTask = inFlightBackgroundThinking.get(dedupKey);
  if (existingTask && !forceRefresh) {
    return existingTask;
  }

  if (forceRefresh) {
    activeBgThinkingControllers.get(dedupKey)?.abort();
  }

  const taskController = new AbortController();
  activeBgThinkingControllers.set(dedupKey, taskController);
  const handleCallerAbort = () => {
    taskController.abort();
  };
  if (signal) {
    if (signal.aborted) {
      taskController.abort();
    } else {
      signal.addEventListener('abort', handleCallerAbort, { once: true });
    }
  }

  const taskPromise = (async (): Promise<ThinkingCacheEntry | null> => {
    try {
      if (taskController.signal.aborted) return null;

      const subject = question.metadata?.subject || 'Geral';
      const baseTopics = Array.isArray(question.metadata?.topics)
        ? question.metadata.topics
        : [];
      const deducedAnswer = String(question.resolution?.deduced_answer || '')
        .trim()
        .toUpperCase();

      const optionsBlock = (question.options || [])
        .map((o) => {
          const extra: string[] = [];
          if (o.distractor_type) extra.push(`distrator: ${o.distractor_type}`);
          if (o.why_wrong_or_right) extra.push(`nota: ${o.why_wrong_or_right}`);
          return `${o.letter}) ${o.text}${extra.length ? ` [${extra.join(' | ')}]` : ''}`;
        })
        .join('\n');

      const contextBlock =
        question.associated_context?.has_associated_context &&
        question.associated_context?.content
          ? `Texto de Apoio:\n${question.associated_context.content.slice(0, 900)}`
          : '';

      const systemPrompt = `Você é o motor de raciocínio de bastidor do Otto (Tutor Socrático do Silenon para o ENEM).
Sua tarefa é estruturar o mapa lógico da questão para apoiar o tutor de voz ao vivo SEM entregar o gabarito.
Retorne EXCLUSIVAMENTE um JSON válido com a estrutura exata:
{
  "tags": ["tag conceitual 1", "tag 2", "tag 3"],
  "coreConcept": "Síntese direta em 1 a 2 frases do princípio ou conceito central exigido na questão (sem citar letras A-E).",
  "stepHints": [
    "Passo lógico 1 para destravar a leitura do enunciado sem dar spoiler",
    "Passo lógico 2 conectando os dados à relação/fórmula ou argumento central",
    "Passo lógico 3 para validar a conclusão por mérito próprio"
  ],
  "commonTraps": [
    "Armadilha ou confusão conceitual comum 1 presente nos distratores (sem revelar qual letra é a certa)",
    "Armadilha ou confusão conceitual comum 2"
  ]
}
REGRAS INVIOLÁVEIS:
- NUNCA mencione qual letra (A, B, C, D ou E) é a resposta correta em coreConcept ou stepHints.
- Em commonTraps, descreva o erro conceitual das alternativas incorretas de forma socrática.`;

      const userPrompt = [
        `Questão #${questionId} (${subject} • ${baseTopics.join(', ') || 'Geral'})`,
        contextBlock,
        `Enunciado:\n${question.stem.full_text}`,
        `Alternativas:\n${optionsBlock}`,
        deducedAnswer
          ? `Referência interna de bastidor (PROIBIDO revelar a letra ${deducedAnswer}): ${
              question.resolution?.pedagogical_explanation ||
              question.resolution?.cot_reasoning ||
              ''
            }`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const messages: AIMessage[] = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ];

      const groqChain = [GROQ_PRIMARY_MODEL, ...GROQ_FALLBACK_MODELS];
      let rawText = '';
      let resolvedModel = GROQ_PRIMARY_MODEL;

      for (let i = 0; i < groqChain.length; i++) {
        if (taskController.signal.aborted) return null;
        const model = groqChain[i];
        const t0 = Date.now();
        try {
          const res = await callGroqModel(
            model,
            messages,
            cleanGroqKey,
            true,
            0.25,
            undefined,
            taskController.signal
          );
          if (res.text && res.text.trim()) {
            rawText = res.text;
            resolvedModel = model;
            recordRequestLog({
              id: `req_${Date.now()}_otto_bg`,
              timestamp: Date.now(),
              isoTime: new Date().toISOString(),
              flow: 'otto-background-thinking',
              requestedModel: GROQ_PRIMARY_MODEL,
              resolvedModel: model,
              durationMs: Date.now() - t0,
              httpStatus: res.status,
              outcome: i === 0 ? 'success' : 'fallback',
              statusTransitions: [],
              requestSummary: {
                messageCount: messages.length,
                systemPromptLength: systemPrompt.length,
                userPreview: `Q#${questionId} (${subject})`,
                jsonMode: true,
              },
              responsePreview: res.text.slice(0, 160),
            });
            break;
          }
        } catch (err: unknown) {
          const errMeta = toAIErrorMeta(err);
          if (errMeta.isExternalAbort || errMeta.name === 'AbortError' || taskController.signal.aborted) {
            return null;
          }
          recordRequestLog({
            id: `req_${Date.now()}_otto_bg_err`,
            timestamp: Date.now(),
            isoTime: new Date().toISOString(),
            flow: 'otto-background-thinking',
            requestedModel: model,
            resolvedModel: model,
            durationMs: Date.now() - t0,
            httpStatus: typeof errMeta.status === 'number' ? errMeta.status : 500,
            outcome: 'error',
            statusTransitions: [],
            errorMessage: errMeta.message,
            requestSummary: {
              messageCount: messages.length,
              systemPromptLength: systemPrompt.length,
              userPreview: `Q#${questionId} (${subject})`,
              jsonMode: true,
            },
          });
          if (shouldShortCircuitGroqFallback(errMeta)) {
            break;
          }
        }
      }

      if (!rawText || taskController.signal.aborted) {
        return null;
      }

      const parsed = extractSafeJson(rawText);
      if (!parsed || typeof parsed !== 'object') {
        return null;
      }

      const coreConcept = stripAccidentalAnswerSpoilers(
        typeof parsed.coreConcept === 'string' ? parsed.coreConcept.trim() : ''
      );
      const stepHints = (Array.isArray(parsed.stepHints) ? parsed.stepHints : [])
        .map((s: unknown) =>
          typeof s === 'string' ? stripAccidentalAnswerSpoilers(s.trim()) : ''
        )
        .filter((s: string) => s.length > 0)
        .slice(0, 5);
      const commonTraps = (Array.isArray(parsed.commonTraps) ? parsed.commonTraps : [])
        .map((s: unknown) =>
          typeof s === 'string' ? stripAccidentalAnswerSpoilers(s.trim()) : ''
        )
        .filter((s: string) => s.length > 0)
        .slice(0, 5);

      if (!coreConcept && stepHints.length === 0) {
        return null;
      }

      if (taskController.signal.aborted) {
        return null;
      }

      const consolidatedTags = consolidateThinkingTags(
        [subject, ...baseTopics],
        Array.isArray(parsed.tags)
          ? parsed.tags.map((t: unknown) => String(t || '').trim())
          : []
      );

      const saved = await saveThinkingCacheEntry({
        profileId: cleanProfileId,
        questionId,
        subject,
        tags: consolidatedTags,
        coreConcept: coreConcept || `Análise conceitual de ${subject}.`,
        stepHints,
        commonTraps,
        sourceModel: resolvedModel,
        updatedAt: Date.now(),
      });

      return saved;
    } catch {
      return null;
    } finally {
      signal?.removeEventListener('abort', handleCallerAbort);
      inFlightBackgroundThinking.delete(dedupKey);
      if (activeBgThinkingControllers.get(dedupKey) === taskController) {
        activeBgThinkingControllers.delete(dedupKey);
      }
    }
  })();

  inFlightBackgroundThinking.set(dedupKey, taskPromise);
  return taskPromise;
}
