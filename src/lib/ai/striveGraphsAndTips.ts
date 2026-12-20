import type { Question, UserAnswerRecord, UserStatistics } from '../../types/question';
import { getAIKeys, recordRequestLog } from '../aiTelemetry';
import {
  SvgVisualReviewResponse,
  normalizeGraphShortTitle,
  buildFallbackGraphSvg,
  sanitizeGeneratedSvg,
  renderSvgToPngBase64,
  parseSvgVisualReviewJson,
  applyDeterministicSvgPatches,
  buildSvgGeneratorPrompts,
  buildSvgVisualReviewPrompts,
} from '../striveSvgPipeline';
import {
  AIAttachmentPayload,
  AIMessage,
  AI_REQUEST_TIMEOUT_MS,
  DEFAULT_GEMINI_MODEL,
  GROQ_PRIMARY_MODEL,
  GROQ_SUGGESTIONS_MODELS,
  GROQ_SVG_MODELS,
  GeneratedMicroTip,
  LOADING_TIPS_FALLBACK_GEMINI_MODEL,
  MicroTipErrorContext,
  STRIVE_SUGGESTIONS_CACHE_KEY,
  resolveAIStorageProfileId,
} from './aiTypesAndModels';
import { extractFlatAnswers, extractSafeJson } from './safetyAndFormatting';
import { callGeminiModel, callGroqModel, toAIErrorMeta } from './aiTransport';

export const DEFAULT_STRIVE_SUGGESTIONS: string[] = [
  'Como organizar meu ritmo de estudo?',
  'Quais temas mais caem na prova?',
  'Vamos revisar conceitos fundamentais hoje?',
];

interface CachedStriveSuggestionsPayload {
  suggestions: string[];
  totalAnswered: number;
  lastAnswerTimestamp: number;
}

function sanitizeSuggestionItem(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .trim()
    .replace(/^["'“”«»\-*•\d.)\s]+/, '')
    .replace(/["'“”«»]+$/, '')
    .replace(/\bquest[aã]o\s*#?\d+\b/gi, '')
    .replace(/#\d+\b/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return '';
  const words = cleaned.split(/\s+/);
  return words.length > 7 ? words.slice(0, 7).join(' ') : cleaned;
}

function readStriveSuggestionsCache(profileId?: string): CachedStriveSuggestionsPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const pid = resolveAIStorageProfileId(profileId);
    const scopedKey = `${STRIVE_SUGGESTIONS_CACHE_KEY}_${pid}`;
    let raw = localStorage.getItem(scopedKey);
    if (!raw) {
      const legacyRaw = localStorage.getItem(STRIVE_SUGGESTIONS_CACHE_KEY);
      if (legacyRaw) {
        raw = legacyRaw;
        try {
          localStorage.setItem(scopedKey, legacyRaw);
          localStorage.removeItem(STRIVE_SUGGESTIONS_CACHE_KEY);
        } catch {
          // ignore
        }
      }
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedStriveSuggestionsPayload> | null;
    if (
      parsed &&
      Array.isArray(parsed.suggestions) &&
      parsed.suggestions.length === 3 &&
      parsed.suggestions.every((s): s is string => typeof s === 'string' && s.trim().length > 0) &&
      typeof parsed.totalAnswered === 'number' &&
      typeof parsed.lastAnswerTimestamp === 'number'
    ) {
      return {
        suggestions: parsed.suggestions.map((s) => s.trim()),
        totalAnswered: parsed.totalAnswered,
        lastAnswerTimestamp: parsed.lastAnswerTimestamp,
      };
    }
  } catch {
    // Ignore invalid cache
  }
  return null;
}

export function getCachedStriveSuggestions(
  answers?: Record<number, UserAnswerRecord[]> | UserAnswerRecord[] | null,
  profileId?: string
): string[] {
  if (answers) {
    const flat = extractFlatAnswers<UserAnswerRecord>(answers);
    if (flat.length === 0) {
      return [...DEFAULT_STRIVE_SUGGESTIONS];
    }
  }
  const cached = readStriveSuggestionsCache(profileId);
  if (cached && cached.suggestions.length === 3) {
    return cached.suggestions;
  }
  return [...DEFAULT_STRIVE_SUGGESTIONS];
}

export async function generateDynamicStriveSuggestions(
  answers: Record<number, UserAnswerRecord[]> | UserAnswerRecord[] | undefined | null,
  questions: Question[],
  stats?: UserStatistics | null,
  profileId?: string
): Promise<string[]> {
  const flatAnswers = extractFlatAnswers<UserAnswerRecord>(answers);
  const totalAnswered =
    typeof stats?.total_answered === 'number' && stats.total_answered > flatAnswers.length
      ? stats.total_answered
      : flatAnswers.length;

  if (flatAnswers.length === 0) {
    return [...DEFAULT_STRIVE_SUGGESTIONS];
  }

  const lastAnswerTimestamp = flatAnswers.reduce(
    (maxTs, item) =>
      typeof item?.timestamp === 'number' && item.timestamp > maxTs ? item.timestamp : maxTs,
    0
  );

  const cached = readStriveSuggestionsCache(profileId);
  if (
    cached &&
    cached.totalAnswered === totalAnswered &&
    cached.lastAnswerTimestamp === lastAnswerTimestamp &&
    cached.suggestions.length === 3
  ) {
    return cached.suggestions;
  }

  const { groqApiKey } = getAIKeys();
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (!groqApiKey || isOffline) {
    return cached?.suggestions?.length === 3 ? cached.suggestions : [...DEFAULT_STRIVE_SUGGESTIONS];
  }

  const questionById = new Map<number, Question>();
  for (const q of questions || []) {
    if (q && typeof q.sequence_id === 'number') {
      questionById.set(q.sequence_id, q);
    }
  }

  const recentAnswers = [...flatAnswers]
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, 8)
    .map((ans) => {
      const q = questionById.get(ans.question_id);
      const selectedOpt = q?.options?.find(
        (opt) => opt.letter.toUpperCase() === String(ans.selected_letter || '').toUpperCase()
      );
      return {
        subject: q?.metadata?.subject || 'Geral',
        topics: (q?.metadata?.topics || []).slice(0, 4),
        is_correct: Boolean(ans.is_correct),
        selected_letter: ans.selected_letter,
        distractor_type: selectedOpt?.distractor_type || undefined,
        why_wrong_or_right: selectedOpt?.why_wrong_or_right
          ? selectedOpt.why_wrong_or_right.slice(0, 200)
          : undefined,
      };
    });

  const messages: AIMessage[] = [
    {
      role: 'system',
      content: `Você gera 3 sugestões curtas de mensagens iniciais que o próprio estudante pode enviar ao seu mentor de estudos (Strive) no estilo WhatsApp.
REGRAS OBRIGATÓRIAS:
1. Retorne EXCLUSIVAMENTE um objeto JSON válido no formato: {"suggestions": ["frase 1", "frase 2", "frase 3"]}.
2. Cada frase deve ter NO MÁXIMO 7 PALAVRAS, em primeira pessoa do estudante para o mentor, tom humano, leve e natural (exemplos: "Vamos treinar divisão", "Me explica melhor eletrodinâmica", "Bora revisar regra de três?").
3. Baseie as 3 sugestões diretamente nos padrões dos distratores marcados (distractor_type / why_wrong_or_right) ou nos tópicos das tentativas recentes, priorizando onde houve erro ou confusão conceitual.
4. É PROIBIDO citar números de questões, alternativas (A, B, C, D, E), nomes de arquivos ou bancos de dados.`,
    },
    {
      role: 'user',
      content: `Últimas respostas compactas do estudante:\n${JSON.stringify(recentAnswers)}`,
    },
  ];

  const modelsToTry = GROQ_SUGGESTIONS_MODELS;

  for (const model of modelsToTry) {
    const t0 = Date.now();
    try {
      const { text, status } = await callGroqModel(model, messages, groqApiKey, true, 0.45);
      const parsed = extractSafeJson(text);
      const rawList = Array.isArray(parsed?.suggestions) ? parsed.suggestions : [];
      const cleanedList = rawList
        .map((item) => sanitizeSuggestionItem(item))
        .filter((item) => item.length > 0)
        .slice(0, 3);

      recordRequestLog({
        id: `req_${Date.now()}_sugg`,
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: 'strive-suggestions',
        requestedModel: model,
        resolvedModel: model,
        durationMs: Date.now() - t0,
        httpStatus: status,
        outcome: cleanedList.length === 3 ? 'success' : 'fallback',
        statusTransitions: [],
        requestSummary: {
          messageCount: messages.length,
          systemPromptLength: messages[0].content.length,
          userPreview: 'Sugestões dinâmicas Strive',
          jsonMode: true,
        },
        responsePreview: cleanedList.join(' | '),
      });

      if (cleanedList.length === 3) {
        const payload: CachedStriveSuggestionsPayload = {
          suggestions: cleanedList,
          totalAnswered,
          lastAnswerTimestamp,
        };
        try {
          const pid = resolveAIStorageProfileId(profileId);
          localStorage.setItem(`${STRIVE_SUGGESTIONS_CACHE_KEY}_${pid}`, JSON.stringify(payload));
        } catch {
          // Ignore quota errors
        }
        return cleanedList;
      }
    } catch (err: unknown) {
      const errMeta = toAIErrorMeta(err);
      recordRequestLog({
        id: `req_${Date.now()}_sugg_err`,
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: 'strive-suggestions',
        requestedModel: model,
        resolvedModel: model,
        durationMs: Date.now() - t0,
        httpStatus: typeof errMeta.status === 'number' ? errMeta.status : 500,
        outcome: 'error',
        statusTransitions: [],
        errorMessage: errMeta.message,
        requestSummary: {
          messageCount: messages.length,
          systemPromptLength: messages[0].content.length,
          userPreview: 'Sugestões dinâmicas Strive',
          jsonMode: true,
        },
      });
    }
  }

  return cached?.suggestions?.length === 3 ? cached.suggestions : [...DEFAULT_STRIVE_SUGGESTIONS];
}

export async function generateAndValidateStriveGraphSVG(params: {
  title: string;
  description: string;
  contextSummary?: string;
}): Promise<string> {
  const shortTitle = normalizeGraphShortTitle(params.title);
  const description = (params.description || '').trim();
  const contextSummary = (params.contextSummary || '').trim().slice(0, 600);

  const { geminiApiKey, groqApiKey } = getAIKeys();
  const cleanGroqKey = (groqApiKey || '').trim();
  const cleanGeminiKey = (geminiApiKey || '').trim();

  if (!cleanGroqKey && !cleanGeminiKey) {
    return buildFallbackGraphSvg(shortTitle, description);
  }

  const { systemPrompt: groqSystemPrompt, userPrompt: groqUserPrompt } = buildSvgGeneratorPrompts({
    shortTitle,
    description,
    contextSummary,
  });

  let candidateSvg: string | null = null;

  if (cleanGroqKey) {
    const groqModels = GROQ_SVG_MODELS;
    for (const model of groqModels) {
      const t0 = Date.now();
      try {
        const { text, status } = await callGroqModel(
          model,
          [
            { role: 'system', content: groqSystemPrompt },
            { role: 'user', content: groqUserPrompt },
          ],
          cleanGroqKey,
          false,
          0.25
        );
        const sanitized = sanitizeGeneratedSvg(text);
        recordRequestLog({
          id: `req_${Date.now()}_svg_groq`,
          timestamp: Date.now(),
          isoTime: new Date().toISOString(),
          flow: 'svg-graph:generate',
          requestedModel: model,
          resolvedModel: model,
          durationMs: Date.now() - t0,
          httpStatus: status,
          outcome: sanitized ? 'success' : 'fallback',
          statusTransitions: [],
          requestSummary: {
            messageCount: 2,
            systemPromptLength: groqSystemPrompt.length,
            userPreview: shortTitle,
            jsonMode: false,
          },
          responsePreview: sanitized ? `SVG gerado (${sanitized.length} chars)` : 'SVG inválido',
        });
        if (sanitized) {
          candidateSvg = sanitized;
          break;
        }
      } catch (err: unknown) {
        const errMeta = toAIErrorMeta(err);
        recordRequestLog({
          id: `req_${Date.now()}_svg_groq_err`,
          timestamp: Date.now(),
          isoTime: new Date().toISOString(),
          flow: 'svg-graph:generate',
          requestedModel: model,
          resolvedModel: model,
          durationMs: Date.now() - t0,
          httpStatus: typeof errMeta.status === 'number' ? errMeta.status : 500,
          outcome: 'error',
          statusTransitions: [],
          errorMessage: errMeta.message,
          requestSummary: {
            messageCount: 2,
            systemPromptLength: groqSystemPrompt.length,
            userPreview: shortTitle,
            jsonMode: false,
          },
        });
      }
    }
  }

  if (!candidateSvg && cleanGeminiKey) {
    const t0 = Date.now();
    try {
      const genRes = await callGeminiModel(
        DEFAULT_GEMINI_MODEL,
        [
          { role: 'system', content: groqSystemPrompt },
          { role: 'user', content: groqUserPrompt },
        ],
        cleanGeminiKey,
        false,
        undefined,
        25000
      );
      const sanitized = sanitizeGeneratedSvg(genRes.text);
      recordRequestLog({
        id: `req_${Date.now()}_svg_gen_gemini`,
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: 'svg-graph:generate',
        requestedModel: DEFAULT_GEMINI_MODEL,
        resolvedModel: genRes.modelUsed,
        upstreamModelUsed: genRes.upstreamModelUsed,
        durationMs: Date.now() - t0,
        httpStatus: genRes.status,
        outcome: sanitized ? 'success' : 'fallback',
        statusTransitions: [],
        serverAttempts: genRes.serverAttempts,
        requestSummary: {
          messageCount: 2,
          systemPromptLength: groqSystemPrompt.length,
          userPreview: shortTitle,
          jsonMode: false,
        },
        responsePreview: sanitized ? `SVG gerado (${sanitized.length} chars)` : 'SVG inválido',
      });
      if (sanitized) {
        candidateSvg = sanitized;
      }
    } catch (err: unknown) {
      const errMeta = toAIErrorMeta(err);
      recordRequestLog({
        id: `req_${Date.now()}_svg_gen_gemini_err`,
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: 'svg-graph:generate',
        requestedModel: DEFAULT_GEMINI_MODEL,
        resolvedModel: DEFAULT_GEMINI_MODEL,
        durationMs: Date.now() - t0,
        httpStatus: typeof errMeta.status === 'number' ? errMeta.status : 500,
        outcome: 'error',
        statusTransitions: [],
        serverAttempts: errMeta.serverAttempts,
        errorMessage: errMeta.message,
        requestSummary: {
          messageCount: 2,
          systemPromptLength: groqSystemPrompt.length,
          userPreview: shortTitle,
          jsonMode: false,
        },
      });
    }
  }

  const runVisualReviewPass = async (
    svgToReview: string,
    allowRegenerate: boolean,
    passLabel: 'initial' | 'final'
  ): Promise<{ svg: string; review: SvgVisualReviewResponse | null }> => {
    const t0 = Date.now();
    try {
      const pngBase64 = await renderSvgToPngBase64(svgToReview, 600, 360);
      const attachments: AIAttachmentPayload[] | undefined = pngBase64
        ? [{ mimeType: 'image/png', data: pngBase64, name: `svg-review-${passLabel}.png` }]
        : undefined;

      const { systemPrompt: reviewSystemPrompt, userPrompt: reviewUserPrompt } =
        buildSvgVisualReviewPrompts({
          shortTitle,
          description,
          svgToReview,
          allowRegenerate,
          hasPngAttachment: Boolean(pngBase64),
        });

      const geminiRes = await callGeminiModel(
        DEFAULT_GEMINI_MODEL,
        [
          { role: 'system', content: reviewSystemPrompt },
          { role: 'user', content: reviewUserPrompt },
        ],
        cleanGeminiKey,
        true,
        undefined,
        25000,
        attachments
      );

      const parsedReview = parseSvgVisualReviewJson(geminiRes.text);
      let effectiveReview = parsedReview;
      if (effectiveReview && !allowRegenerate && effectiveReview.action === 'regenerate') {
        effectiveReview = {
          action: effectiveReview.patches.length > 0 ? 'patch' : 'approve',
          patches: effectiveReview.patches,
        };
      }

      let resolvedSvg = svgToReview;
      let appliedPatches = 0;

      if (effectiveReview?.action === 'patch' && effectiveReview.patches.length > 0) {
        const { svg: patchedSvg, appliedCount } = applyDeterministicSvgPatches(
          svgToReview,
          effectiveReview.patches
        );
        appliedPatches = appliedCount;
        if (appliedCount > 0) {
          const sanitizedPatched = sanitizeGeneratedSvg(patchedSvg);
          if (sanitizedPatched) {
            resolvedSvg = sanitizedPatched;
          }
        }
      }

      const previewSummary = !effectiveReview
        ? 'JSON de revisão inválido (mantido original)'
        : effectiveReview.action === 'approve'
        ? `Aprovado (${passLabel})`
        : effectiveReview.action === 'patch'
        ? appliedPatches > 0
          ? `Patch aplicado (${appliedPatches} diff${appliedPatches === 1 ? '' : 's'})`
          : 'Patch sem correspondência literal (mantido original)'
        : `Solicitou regeneração: ${(effectiveReview.feedback || '').slice(0, 100)}`;

      recordRequestLog({
        id: `req_${Date.now()}_svg_val_${passLabel}`,
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: 'svg-graph:validate',
        requestedModel: DEFAULT_GEMINI_MODEL,
        resolvedModel: geminiRes.modelUsed,
        upstreamModelUsed: geminiRes.upstreamModelUsed,
        durationMs: Date.now() - t0,
        httpStatus: geminiRes.status,
        outcome: effectiveReview ? 'success' : 'fallback',
        statusTransitions: [],
        serverAttempts: geminiRes.serverAttempts,
        requestSummary: {
          messageCount: 2,
          systemPromptLength: reviewSystemPrompt.length,
          userPreview: `${shortTitle} [${passLabel}${pngBase64 ? ' · PNG 600x360' : ''}]`,
          jsonMode: true,
        },
        responsePreview: previewSummary,
      });

      return { svg: resolvedSvg, review: effectiveReview };
    } catch (err: unknown) {
      const errMeta = toAIErrorMeta(err);
      recordRequestLog({
        id: `req_${Date.now()}_svg_val_${passLabel}_err`,
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: 'svg-graph:validate',
        requestedModel: DEFAULT_GEMINI_MODEL,
        resolvedModel: DEFAULT_GEMINI_MODEL,
        durationMs: Date.now() - t0,
        httpStatus: typeof errMeta.status === 'number' ? errMeta.status : 500,
        outcome: 'error',
        statusTransitions: [],
        serverAttempts: errMeta.serverAttempts,
        errorMessage: errMeta.message,
        requestSummary: {
          messageCount: 2,
          systemPromptLength: 0,
          userPreview: `${shortTitle} [${passLabel}]`,
          jsonMode: true,
        },
      });
      return { svg: svgToReview, review: null };
    }
  };

  if (candidateSvg && cleanGeminiKey) {
    const firstPass = await runVisualReviewPass(candidateSvg, Boolean(cleanGroqKey), 'initial');

    if (firstPass.review?.action === 'regenerate' && cleanGroqKey) {
      const feedbackText =
        firstPass.review.feedback ||
        'Corrija sobreposições de texto, alinhamento das caixas/eixos, conexões das setas e margens dentro do viewBox 0 0 600 360.';

      const { systemPrompt: regenSystemPrompt, userPrompt: regenerateUserPrompt } =
        buildSvgGeneratorPrompts({
          shortTitle,
          description,
          contextSummary,
          regenerationFeedback: feedbackText,
          previousSvg: candidateSvg,
        });

      let regeneratedSvg: string | null = null;
      const tRegen = Date.now();
      try {
        const { text, status } = await callGroqModel(
          GROQ_PRIMARY_MODEL,
          [
            { role: 'system', content: regenSystemPrompt },
            { role: 'user', content: regenerateUserPrompt },
          ],
          cleanGroqKey,
          false,
          0.2
        );
        const sanitizedRegen = sanitizeGeneratedSvg(text);
        recordRequestLog({
          id: `req_${Date.now()}_svg_groq_regen`,
          timestamp: Date.now(),
          isoTime: new Date().toISOString(),
          flow: 'svg-graph:regenerate',
          requestedModel: GROQ_PRIMARY_MODEL,
          resolvedModel: GROQ_PRIMARY_MODEL,
          durationMs: Date.now() - tRegen,
          httpStatus: status,
          outcome: sanitizedRegen ? 'success' : 'fallback',
          statusTransitions: [],
          requestSummary: {
            messageCount: 2,
            systemPromptLength: regenSystemPrompt.length,
            userPreview: `${shortTitle} [regen]`,
            jsonMode: false,
          },
          responsePreview: sanitizedRegen
            ? `SVG regenerado (${sanitizedRegen.length} chars)`
            : 'SVG regenerado inválido',
        });
        if (sanitizedRegen) {
          regeneratedSvg = sanitizedRegen;
        }
      } catch (err: unknown) {
        const errMeta = toAIErrorMeta(err);
        recordRequestLog({
          id: `req_${Date.now()}_svg_groq_regen_err`,
          timestamp: Date.now(),
          isoTime: new Date().toISOString(),
          flow: 'svg-graph:regenerate',
          requestedModel: GROQ_PRIMARY_MODEL,
          resolvedModel: GROQ_PRIMARY_MODEL,
          durationMs: Date.now() - tRegen,
          httpStatus: typeof errMeta.status === 'number' ? errMeta.status : 500,
          outcome: 'error',
          statusTransitions: [],
          errorMessage: errMeta.message,
          requestSummary: {
            messageCount: 2,
            systemPromptLength: regenSystemPrompt.length,
            userPreview: `${shortTitle} [regen]`,
            jsonMode: false,
          },
        });
      }

      if (regeneratedSvg) {
        const finalPass = await runVisualReviewPass(regeneratedSvg, false, 'final');
        return finalPass.svg;
      }

      return buildFallbackGraphSvg(shortTitle, description);
    }

    return firstPass.svg;
  }

  return candidateSvg || buildFallbackGraphSvg(shortTitle, description);
}

export async function generateMicroTipsBatch(params: {
  focusTags: string[];
  existingTips?: string[];
  count?: number;
  errorContext?: MicroTipErrorContext;
}): Promise<GeneratedMicroTip[]> {
  const { groqApiKey, geminiApiKey } = getAIKeys();
  const cleanGroqKey = (groqApiKey || '').trim();
  const cleanGeminiKey = (geminiApiKey || '').trim();

  if (!cleanGroqKey && !cleanGeminiKey) {
    return [];
  }

  const errCtx = params.errorContext;
  const targetCount = errCtx ? 1 : Math.max(1, Math.min(12, params.count ?? 8));
  const cleanTags = (params.focusTags || [])
    .map((t) => String(t || '').trim())
    .filter(Boolean)
    .slice(0, 10);

  const existingSamples = (params.existingTips || [])
    .map((t) => String(t || '').trim())
    .filter(Boolean)
    .slice(0, 12);

  const systemPrompt = errCtx
    ? `Você é um especialista em psicometria e didática do ENEM. Sua missão é transformar um erro real cometido pelo estudante em 1 única micro-dica cirúrgica, seca e memorável para a tela de abertura do aplicativo.

PROCESSO OBRIGATÓRIO DE CRIAÇÃO:
1. Identifique a confusão conceitual exata que levou o estudante a marcar a alternativa ${errCtx.chosenOptionLetter} com base na explicação do distrator (whyWrongOrRight)${errCtx.distractorType ? ` e no tipo de armadilha (${errCtx.distractorType})` : ''}.
2. Planeje cada palavra com precisão para produzir APENAS 1 dica seca, autossuficiente e memorável de 1 a 2 frases (MÁXIMO de 28 palavras), atacando diretamente essa armadilha conceitual e mostrando o contraste certo.
3. PROIBIDO: saudações, tom motivacional, frases como "lembre-se que", "tenha atenção", "leia com cuidado", clichês de estudo, ou citar o número da questão ou a letra da alternativa.
4. Retorne EXCLUSIVAMENTE um JSON válido no formato:
   {"tips": [{"text": "...", "tags": ["tag1", "tag2"]}]}
   contendo exatamente 1 item.`
    : `Você escreve micro-dicas pedagógicas para aparecerem na tela de abertura de um aplicativo de estudos para o ENEM.

REGRAS OBRIGATÓRIAS:
1. Retorne EXCLUSIVAMENTE um JSON válido no formato:
   {"tips": [{"text": "...", "tags": ["tag1", "tag2"]}]}
   contendo exatamente ${targetCount} itens.
2. Cada dica deve ter entre 16 e 28 palavras, escrita em português natural, claro e direto.
3. Cada dica deve ser 100% AUTOSSUFICIENTE e ensinar o "PORQUÊ" ou o contraste-chave do conceito, para qualquer pessoa entender mesmo sem ter estudado o assunto antes.
4. Inspire-se no nível de clareza destes exemplos (NÃO os copie):
   - "Carros amassam a frente na batida para aumentar o tempo de parada: quanto mais tempo dura o impacto, menor a força que chega ao passageiro."
   - "Quando a escala de uma maquete dobra, comprimentos dobram (×2), áreas quadruplicam (×2²) e volumes multiplicam por oito (×2³)."
5. PROIBIDO: clichês motivacionais ("leia com atenção", "revise o conteúdo", "acredite em você", "lembre-se que"), fórmulas soltas sem explicação do significado, referências a números de questões, alternativas ou enunciados específicos.`;

  const userPromptLines: string[] = errCtx
    ? [
        `ERRO REAL DO ESTUDANTE PARA LAPIDAR A DICA:`,
        `- Matéria / Tópico: ${errCtx.subject}${errCtx.topic ? ` • ${errCtx.topic}` : ''}`,
        `- Resumo do enunciado: ${errCtx.stemSnippet}`,
        `- Alternativa incorreta marcada (${errCtx.chosenOptionLetter}): ${errCtx.chosenOptionText}`,
        `- Por que essa alternativa é uma armadilha (whyWrongOrRight): ${errCtx.whyWrongOrRight}`,
        ...(errCtx.distractorType ? [`- Tipo de distrator: ${errCtx.distractorType}`] : []),
        ...(errCtx.correctExplanation
          ? [`- Síntese do raciocínio correto: ${errCtx.correctExplanation}`]
          : []),
        `Gere exatamente 1 micro-dica de 1 a 2 frases (máximo 28 palavras) que vacine o estudante contra essa confusão específica, usando as tags prioritárias: ${cleanTags.join(', ') || errCtx.subject}.`,
      ]
    : [
        `Gere ${targetCount} micro-dicas inéditas alinhadas prioritariamente a estes assuntos/tags: ${cleanTags.join(', ') || 'Matemática, Física, Química, Biologia, Linguagens'}.`,
      ];

  if (existingSamples.length > 0) {
    userPromptLines.push(
      `Evite repetir ou parafrasear estas dicas já existentes:\n- ${existingSamples.join('\n- ')}`
    );
  }

  const messages: AIMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPromptLines.join('\n\n') },
  ];

  const parseTipsFromRaw = (rawText: string): GeneratedMicroTip[] => {
    const parsed = extractSafeJson(rawText);
    const list = Array.isArray(parsed?.tips) ? parsed.tips : [];
    const results: GeneratedMicroTip[] = [];
    for (const rawItem of list) {
      const item = (rawItem && typeof rawItem === 'object' ? rawItem : {}) as Record<
        string,
        unknown
      >;
      const text = typeof item.text === 'string' ? item.text.replace(/\s+/g, ' ').trim() : '';
      if (!text) continue;
      const tags = Array.isArray(item.tags)
        ? item.tags.map((t: unknown) => String(t || '').trim()).filter(Boolean).slice(0, 5)
        : [];
      results.push({
        text,
        tags: tags.length > 0 ? tags : cleanTags.slice(0, 3),
      });
      if (results.length >= targetCount) break;
    }
    return results;
  };

  if (cleanGeminiKey) {
    const t0 = Date.now();
    try {
      const geminiRes = await callGeminiModel(
        LOADING_TIPS_FALLBACK_GEMINI_MODEL,
        messages,
        cleanGeminiKey,
        false,
        undefined,
        AI_REQUEST_TIMEOUT_MS
      );
      const parsedTips = parseTipsFromRaw(geminiRes.text);
      recordRequestLog({
        id: `req_${Date.now()}_tips_gemma`,
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: 'loading-tips',
        requestedModel: LOADING_TIPS_FALLBACK_GEMINI_MODEL,
        resolvedModel: geminiRes.modelUsed,
        upstreamModelUsed: geminiRes.upstreamModelUsed,
        durationMs: Date.now() - t0,
        httpStatus: geminiRes.status,
        outcome: parsedTips.length > 0 ? 'success' : 'fallback',
        statusTransitions: [],
        serverAttempts: geminiRes.serverAttempts,
        requestSummary: {
          messageCount: messages.length,
          systemPromptLength: systemPrompt.length,
          userPreview: errCtx
            ? `Q#${errCtx.questionId} (${errCtx.chosenOptionLetter}) - ${cleanTags.join(', ')}`
            : cleanTags.join(', '),
          jsonMode: false,
        },
        responsePreview: `${parsedTips.length} dica(s) gerada(s)`,
      });
      if (parsedTips.length > 0) {
        return parsedTips;
      }
    } catch (err: unknown) {
      const errMeta = toAIErrorMeta(err);
      recordRequestLog({
        id: `req_${Date.now()}_tips_gemma_err`,
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: 'loading-tips',
        requestedModel: LOADING_TIPS_FALLBACK_GEMINI_MODEL,
        resolvedModel: LOADING_TIPS_FALLBACK_GEMINI_MODEL,
        durationMs: Date.now() - t0,
        httpStatus: typeof errMeta.status === 'number' ? errMeta.status : 500,
        outcome: 'error',
        statusTransitions: [],
        serverAttempts: errMeta.serverAttempts,
        errorMessage: errMeta.message,
        requestSummary: {
          messageCount: messages.length,
          systemPromptLength: systemPrompt.length,
          userPreview: errCtx
            ? `Q#${errCtx.questionId} (${errCtx.chosenOptionLetter}) - ${cleanTags.join(', ')}`
            : cleanTags.join(', '),
          jsonMode: false,
        },
      });
    }
  }

  if (cleanGroqKey) {
    const t0 = Date.now();
    try {
      const groqRes = await callGroqModel(
        GROQ_PRIMARY_MODEL,
        messages,
        cleanGroqKey,
        true,
        0.45
      );

      const parsedTips = parseTipsFromRaw(String(groqRes.text));
      recordRequestLog({
        id: `req_${Date.now()}_tips_groq`,
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: 'loading-tips',
        requestedModel: GROQ_PRIMARY_MODEL,
        resolvedModel: groqRes.modelUsed || GROQ_PRIMARY_MODEL,
        durationMs: Date.now() - t0,
        httpStatus: groqRes.status,
        outcome: parsedTips.length > 0 ? 'success' : 'fallback',
        statusTransitions: [],
        requestSummary: {
          messageCount: messages.length,
          systemPromptLength: systemPrompt.length,
          userPreview: errCtx
            ? `Q#${errCtx.questionId} (${errCtx.chosenOptionLetter}) - ${cleanTags.join(', ')}`
            : cleanTags.join(', '),
          jsonMode: true,
        },
        responsePreview: `${parsedTips.length} dica(s) gerada(s)`,
      });

      if (parsedTips.length > 0) {
        return parsedTips;
      }
    } catch (err: unknown) {
      const errMeta = toAIErrorMeta(err);
      recordRequestLog({
        id: `req_${Date.now()}_tips_groq_err`,
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: 'loading-tips',
        requestedModel: GROQ_PRIMARY_MODEL,
        resolvedModel: GROQ_PRIMARY_MODEL,
        durationMs: Date.now() - t0,
        httpStatus: typeof errMeta.status === 'number' ? errMeta.status : 500,
        outcome: 'error',
        statusTransitions: [],
        errorMessage: errMeta.message,
        requestSummary: {
          messageCount: messages.length,
          systemPromptLength: systemPrompt.length,
          userPreview: errCtx
            ? `Q#${errCtx.questionId} (${errCtx.chosenOptionLetter}) - ${cleanTags.join(', ')}`
            : cleanTags.join(', '),
          jsonMode: true,
        },
      });
    }
  }

  return [];
}
