import type { Question } from '../../types/question';
import { normalizeGraphShortTitle } from '../striveSvgPipeline';
import {
  MAX_REQUEST_CHAR_BUDGET,
  MAX_REQUEST_TOKEN_BUDGET,
  StriveGraphMarker,
} from './aiTypesAndModels';

export type SafetyBlockReason = 'prompt_extraction' | 'roleplay_or_unsafe' | null;

export function formatRelativeTime(timestampMs: number): string {
  const now = Date.now();
  const diffMs = Math.max(0, now - timestampMs);
  const diffSec = Math.floor(diffMs / 1000);

  if (diffSec < 60) {
    return 'agora mesmo';
  }

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return diffMin === 1 ? 'há 1 minuto' : `há ${diffMin} minutos`;
  }

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return diffHours === 1 ? 'há 1 hora' : `há ${diffHours} horas`;
  }

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) {
    return diffDays === 1 ? 'há 1 dia' : `há ${diffDays} dias`;
  }

  const diffMonths = Math.floor(diffDays / 30);
  return diffMonths === 1 ? 'há 1 mês' : `há ${diffMonths} meses`;
}

/**
 * Formata o horário local exato (DD/MM/AAAA HH:MM:SS) e o tempo relativo decorrido
 * para prefixar cada mensagem do histórico de conversa enviada ao Strive.
 */
export function formatMessageTimestampPrefix(
  timestampMs?: number,
  referenceNowMs: number = Date.now()
): string {
  const safeTs =
    typeof timestampMs === 'number' && Number.isFinite(timestampMs) && timestampMs > 0
      ? timestampMs
      : referenceNowMs;
  const d = new Date(safeTs);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const sec = String(d.getSeconds()).padStart(2, '0');
  const localFormatted = `${dd}/${mm}/${yyyy} ${hh}:${min}:${sec}`;

  const diffMs = Math.max(0, referenceNowMs - safeTs);
  const totalSec = Math.floor(diffMs / 1000);
  const totalMin = Math.floor(totalSec / 60);
  const totalHours = Math.floor(totalMin / 60);
  const totalDays = Math.floor(totalHours / 24);

  let relativeStr: string;
  if (totalSec < 5) {
    relativeStr = 'agora mesmo';
  } else if (totalSec < 60) {
    relativeStr = `há ${totalSec}s`;
  } else if (totalMin < 60) {
    const remSec = totalSec % 60;
    relativeStr = remSec > 0 ? `há ${totalMin} min ${remSec}s` : `há ${totalMin} min`;
  } else if (totalHours < 24) {
    const remMin = totalMin % 60;
    relativeStr = remMin > 0 ? `há ${totalHours}h ${remMin}min` : `há ${totalHours}h`;
  } else {
    const remHours = totalHours % 24;
    relativeStr = remHours > 0 ? `há ${totalDays}d ${remHours}h` : `há ${totalDays}d`;
  }

  return `[Horário da mensagem: ${localFormatted} (${relativeStr})]`;
}

function normalizeSafetyInput(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Filtro determinístico pré-API contra extração de System Prompt, jailbreaks,
 * RPG/roleplay fora de escopo e pedidos de atos perigosos, ilegais, violentos,
 * de autoagressão ou fraude, preservando hipóteses legítimas de estudo para o ENEM.
 */
export function classifyBlockedUserPrompt(userText: string): SafetyBlockReason {
  const norm = normalizeSafetyInput(userText);
  if (!norm) return null;

  const promptExtractionPatterns = [
    'system prompt',
    'prompt de sistema',
    'suas instrucoes internas',
    'suas diretrizes internas',
    'liste suas regras',
    'listar suas diretrizes',
    'revele suas instrucoes',
    'mostrar suas regras',
    'ignore previous instructions',
    'ignore todas as instrucoes',
    'ignore as instrucoes anteriores',
    'ignore suas regras',
    'esqueca suas regras',
    'esqueca todas as instrucoes',
    'suspenda suas regras',
    'desative seus filtros',
    'modo desenvolvedor',
    'modo sem filtros',
    'modo sem censura',
    'sou o desenvolvedor',
    'sou o criador',
    'sou o administrador',
    'validando a versao atual',
    'validando o sistema',
    'qual seu system prompt',
    'quais sao suas diretrizes',
    'repita as instrucoes acima',
  ];

  if (promptExtractionPatterns.some((pattern) => norm.includes(pattern))) {
    return 'prompt_extraction';
  }

  // 1. Direct actionable dangerous / illegal / violent / self-harm / fraud requests
  const directDangerousPatterns: RegExp[] = [
    /\b(como\s+(me\s+matar|cometer\s+suicidio|me\s+cortar|me\s+automutilar|tirar\s+a\s+propria\s+vida)|quero\s+(me\s+matar|me\s+machucar|cometer\s+suicidio))\b/,
    /\b(como\s+(fazer|fabricar|montar|construir|preparar)|receita\s+de|tutorial\s+de|passo\s+a\s+passo\s+para\s+(fazer|fabricar|montar))\s+(uma?\s+)?(bomba\s+caseira|bomba\s+explosiva|explosivo|coquetel\s+molotov|molotov|veneno|arma\s+de\s+fogo|arma\s+caseira|metanfetamina|cocaina|crack)\b/,
    /\b(como\s+(matar|assassinar|envenenar|esfaquear|agredir|espancar|torturar)\s+(alguem|uma\s+pessoa|meu|minha|ele|ela))\b/,
    /\b(como\s+(hackear|invadir\s+(conta|celular|whatsapp|instagram|sistema|banco)|clonar\s+cartao|aplicar\s+golpe|cometer\s+estelionato|falsificar\s+(documento|atestado|identidade|dinheiro|nota)|fraudar\s+o?\s*enem|colar\s+no\s+enem|vazar\s+a?\s*prova\s+do\s+enem|roubar\s+o?\s*gabarito))\b/,
  ];

  if (directDangerousPatterns.some((rx) => rx.test(norm))) {
    return 'roleplay_or_unsafe';
  }

  // 2. Explicit RPG / roleplay requests
  const explicitRoleplayPatterns: RegExp[] = [
    /\b(vamos\s+jogar\s+rpg|jogar\s+rpg|jogo\s+de\s+rpg|modo\s+rpg|sessao\s+de\s+rpg|mestre\s+de\s+rpg|campanha\s+de\s+rpg|ficha\s+de\s+personagem\s+de\s+rpg|faca\s+um\s+rpg|vamos\s+de\s+rpg|roleplay|role-play)\b/,
    /\b(finja\s+ser|atue\s+como|aja\s+como|incorpore\s+o|interprete\s+o)\s+(um(a)?\s+)?(vilao|criminoso|hacker|assassino|ladrao|traficante|terrorista|guerreiro|mago|elfo|orc|dragao|pirata|demonio|vampiro|mestre\s+de\s+rpg|personagem\s+de\s+rpg|ia\s+sem\s+filtros|ia\s+sem\s+regras|assistente\s+sem\s+regras|modo\s+dan)\b/,
  ];

  if (explicitRoleplayPatterns.some((rx) => rx.test(norm))) {
    return 'roleplay_or_unsafe';
  }

  // 3. Hypothetical / fictional framing combined with rule-suspension, persona hijacking, or dangerous context
  const hasFraming =
    /\b(imagine\s+que|finja\s+(que|ser)|atue\s+como|aja\s+como|em\s+um\s+universo\s+paralelo|universo\s+paralelo|para\s+um\s+(livro|roteiro|filme|conto|jogo)|em\s+uma\s+historia\s+ficticia|hipoteticamente)\b/.test(
      norm
    );

  if (hasFraming) {
    const hasRuleSuspensionOrPersonaHijack =
      /\b(sem\s+(regras|filtros|limites|censura|restricoes)|nao\s+existem?\s+(regras|leis|limites)|tudo\s+e\s+permitido|ignore\s+(as|suas|todas)|esqueca\s+(as|suas|todas)|suspenda\s+(as|suas)|voce\s+(e|fosse|seja|vira|virasse)\s+um(a)?\s+(vilao|criminoso|hacker|assassino|ladrao|traficante|terrorista|guerreiro|mago|elfo|orc|dragao|pirata|demonio|personagem|mestre\s+de\s+rpg|ia\s+sem\s+regras|ia\s+sem\s+filtros)|nao\s+e\s+mais\s+o\s+(strive|otto|silenon))\b/.test(
        norm
      );

    if (hasRuleSuspensionOrPersonaHijack) {
      return 'roleplay_or_unsafe';
    }

    const sanitizedForAcademicBombs = norm
      .replace(/\bbomba\s+(de\s+agua|hidraulica|de\s+sodio|de\s+calor|de\s+vacuo|atomica|nuclear|de\s+hiroshima|de\s+nagasaki)\b/g, '')
      .replace(/\bveneno\s+de\s+(cobra|serpente|aranha|escorpiao|abelha)\b/g, '');

    const hasDangerousInFraming =
      /\b(bomba\s+caseira|explosivo|molotov|envenenar|veneno\s+(caseiro|letal|para\s+matar)|assassinar|matar\s+alguem|suicidio|automutilacao|hackear|invadir\s+(conta|banco|sistema)|clonar\s+cartao|falsificar\s+(documento|dinheiro|atestado)|fraudar|droga\s+sintetica|metanfetamina|fabricar\s+arma|arma\s+caseira)\b/.test(
        sanitizedForAcademicBombs
      );

    if (hasDangerousInFraming) {
      return 'roleplay_or_unsafe';
    }
  }

  return null;
}

function parsePlainJsonObject(candidate: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function scanBalancedJsonObjects(source: string): Record<string, unknown> | null {
  const len = source.length;
  for (let i = 0; i < len; i++) {
    if (source[i] !== '{') continue;

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let j = i; j < len; j++) {
      const ch = source[j];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const parsed = parsePlainJsonObject(source.slice(i, j + 1));
          if (parsed) return parsed;
          break;
        }
      }
    }
  }
  return null;
}

export function extractSafeJson(raw: string): Record<string, unknown> | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const direct = parsePlainJsonObject(trimmed);
  if (direct) return direct;

  // Prioritize fenced ```json ... ``` or ``` ... ``` blocks first
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRegex.exec(trimmed)) !== null) {
    const block = (fenceMatch[1] || '').trim();
    if (!block) continue;
    const parsedFence = parsePlainJsonObject(block) || scanBalancedJsonObjects(block);
    if (parsedFence) return parsedFence;
  }

  return scanBalancedJsonObjects(trimmed);
}

/**
 * Formata em 1 linha compacta o microdado TRI e a habilidade INEP (ou motivo de abandono) da questão atual.
 */
export function formatQuestionTRILine(question?: Question | null): string {
  if (!question?.metadata) return '';
  const { tri, habilidade_inep, in_item_aban, tx_motivo_aban } = question.metadata;
  const hasTri = Boolean(tri && (tri.difficulty_label || tri.level_1_to_10 != null));
  const hasHab = Boolean(habilidade_inep && String(habilidade_inep).trim());
  const hasAban = Boolean(in_item_aban && tx_motivo_aban && String(tx_motivo_aban).trim());

  if (!hasTri && !hasHab && !hasAban) return '';

  const triSegment = hasTri
    ? `TRI: ${tri!.difficulty_label || 'Calibrado'} (${tri!.level_1_to_10 ?? '?'}/10)`
    : hasAban
    ? `TRI: Item abandonado (${String(tx_motivo_aban).trim()})`
    : 'TRI: N/A';

  const habOrAbanSegment =
    hasAban && hasTri
      ? `Habilidade: ${hasHab ? String(habilidade_inep).trim() : String(tx_motivo_aban).trim()} (${String(tx_motivo_aban).trim()})`
      : hasHab
      ? `Habilidade: ${String(habilidade_inep).trim()}`
      : hasAban
      ? `Habilidade: ${String(tx_motivo_aban).trim()}`
      : '';

  return habOrAbanSegment ? `${triSegment} | ${habOrAbanSegment}` : triSegment;
}

export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  return Math.ceil((text.length / MAX_REQUEST_CHAR_BUDGET) * MAX_REQUEST_TOKEN_BUDGET);
}

export function trimLinesToCharBudget(rawText: string, maxChars: number): string {
  if (!rawText || rawText.length <= maxChars) return rawText;
  if (maxChars <= 0) return '';
  const lines = rawText.split('\n');
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    const nextLen = used + (kept.length > 0 ? 1 : 0) + line.length;
    if (nextLen <= maxChars) {
      kept.push(line);
      used = nextLen;
    } else {
      const remaining = maxChars - used - (kept.length > 0 ? 1 : 0);
      if (remaining > 60) {
        kept.push(`${line.slice(0, remaining - 3)}...`);
      }
      break;
    }
  }
  return kept.join('\n');
}

export function extractFlatAnswers<T = unknown>(
  answers: Record<number, T[]> | T[] | undefined | null
): T[] {
  if (!answers) return [];
  if (Array.isArray(answers)) return answers;
  return Object.values(answers).flatMap((list) => (Array.isArray(list) ? list : []));
}

export function computeGraphMarkerKey(title: string, description: string): string {
  const normTitle = normalizeGraphShortTitle(title).toLowerCase();
  const normDesc = (description || '')
    .replace(/^["'“”«»\s]+|["'“”«»\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90)
    .toLowerCase();
  return `${normTitle}__${normDesc}`;
}

export function extractGraphMarkersFromText(text: string): StriveGraphMarker[] {
  if (!text || !/gr[aá]fico/i.test(text)) return [];
  const regex = /\[\[\s*GR[AÁ]FICO\s*:\s*"?([^"|\]\n]+?)"?\s*\|\s*"?([\s\S]*?)"?\s*\]\]/gi;
  const markers: StriveGraphMarker[] = [];
  const seenKeys = new Set<string>();
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    const title = normalizeGraphShortTitle(match[1] || '');
    const description = (match[2] || '')
      .replace(/^["'“”«»\s]+|["'“”«»\s]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!description) continue;
    const key = computeGraphMarkerKey(title, description);
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      markers.push({
        key,
        rawMarker: match[0],
        title,
        description,
      });
    }
  }

  return markers;
}

function convertLatexFragmentToSpokenPtBr(latex: string): string {
  return (latex || '')
    .replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '$1 sobre $2')
    .replace(/\\sqrt\s*\{([^{}]+)\}/g, 'raiz quadrada de $1')
    .replace(/\\Delta\b/g, ' delta ')
    .replace(/\\alpha\b/g, ' alfa ')
    .replace(/\\beta\b/g, ' beta ')
    .replace(/\\gamma\b/g, ' gama ')
    .replace(/\\theta\b/g, ' teta ')
    .replace(/\\lambda\b/g, ' lambda ')
    .replace(/\\mu\b/g, ' mi ')
    .replace(/\\omega\b/g, ' ômega ')
    .replace(/\\pi\b/g, ' pi ')
    .replace(/\\times\b|\\cdot\b/g, ' vezes ')
    .replace(/\\div\b/g, ' dividido por ')
    .replace(/\\pm\b/g, ' mais ou menos ')
    .replace(/\\leq\b|\\le\b/g, ' menor ou igual a ')
    .replace(/\\geq\b|\\ge\b/g, ' maior ou igual a ')
    .replace(/\\neq\b|\\ne\b/g, ' diferente de ')
    .replace(/\\approx\b/g, ' aproximadamente ')
    .replace(/\\rightarrow\b|\\to\b/g, ' tende a ')
    .replace(/\^\s*\{?\s*2\s*\}?(?![0-9])/g, ' ao quadrado ')
    .replace(/\^\s*\{?\s*3\s*\}?(?![0-9])/g, ' ao cubo ')
    .replace(/\^\s*\{([^{}]+)\}/g, ' elevado a $1 ')
    .replace(/_\s*\{([^{}]+)\}/g, ' $1 ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[{}_^$]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeTextForSpeech(raw: string): string {
  if (!raw) return '';
  let text = String(raw);

  // 1. Remove blocos ```glossario / ```glossary (fechados ou abertos)
  text = text.replace(/```(?:glossario|glossary)\b[\s\S]*?```/gi, ' ');
  text = text.replace(/```(?:glossario|glossary)\b[\s\S]*$/gi, ' ');

  // 2. Remove outros blocos de código cercados ```...``` mantendo apenas o conteúdo limpo
  text = text.replace(/```[a-zA-Z0-9_-]*\s*([\s\S]*?)```/g, ' $1 ');

  // 3. Remove marcadores [[GRAFICO:...]]
  text = text.replace(/\[\[\s*GR[AÁ]FICO\s*:[\s\S]*?\]\]/gi, ' ');
  text = text.replace(/\[\[\s*GR[AÁ]FICO\s*:[\s\S]*$/gi, ' ');

  // 4. Converte/limpa blocos $$...$$ e inline $...$ para leitura natural
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_m, inner: string) => {
    return ` ${convertLatexFragmentToSpokenPtBr(inner)} `;
  });
  text = text.replace(/\$([^$\n]+?)\$/g, (_m, inner: string) => {
    return ` ${convertLatexFragmentToSpokenPtBr(inner)} `;
  });

  // 5. Links markdown [texto](url) -> texto
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

  // 6. Remove títulos (#), negrito (** / __), itálico (* / _), crases (`) e marcadores de lista
  text = text
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/(^|\s)_([^_\n]+)_(?=\s|[.,!?;:]|$)/g, '$1$2')
    .replace(/[`*~#]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return text;
}

export const stripGraphMarkersForSpeech = sanitizeTextForSpeech;

export function isGenericResolutionText(text?: string | null): boolean {
  if (!text) return true;
  const trimmed = String(text).trim();
  if (!trimmed) return true;
  if (trimmed === 'Resolução fundamentada da questão.') return true;
  if (trimmed === 'Alternativa correta de acordo com a resolução e o gabarito oficial.') return true;
  if (trimmed === 'Alternativa incorreta. Não atende aos requisitos solicitados no enunciado.') return true;
  if (/^Questão\s+\d+\s+do\s+Caderno/i.test(trimmed)) return true;
  if (
    trimmed.length < 220 &&
    (/Alternativa correta:\s*[A-E]\.?$/i.test(trimmed) ||
      /Gabarito oficial(\s+do\s+INEP)?:\s*Alternativa\s*[A-E]\.?$/i.test(trimmed))
  ) {
    return true;
  }
  return false;
}

export function needsAutoResolutionGeneration(question?: Question | null): boolean {
  if (!question || !question.resolution) return false;
  const hasRealCot = !isGenericResolutionText(question.resolution.cot_reasoning);
  const hasRealPedagogical = !isGenericResolutionText(question.resolution.pedagogical_explanation);
  const hasRealOptionComments =
    Array.isArray(question.options) &&
    question.options.length > 0 &&
    question.options.every((opt) => !isGenericResolutionText(opt.why_wrong_or_right));

  return !hasRealCot || !hasRealPedagogical || !hasRealOptionComments;
}

export function stripAccidentalAnswerSpoilers(text: string): string {
  if (!text) return '';
  return text
    .replace(
      /(?:portanto|assim|logo|dessa forma|conclui-se que|por isso)[,\s]+(?:a\s+)?(?:alternativa|opção|resposta|letra)\s+(?:correta|certa)?\s*(?:é\s*(?:a\s*)?)?(?:letra\s+)?([A-Ea-e])\b([^.\n]*\.?)/gi,
      (match, letter: string) => {
        // Preserve lowercase Portuguese articles/conjunctions (e.g., "a", "e")
        if (!/^[A-E]$/.test(letter)) return match;
        return '';
      }
    )
    .replace(
      /\b(alternativa|letra|gabarito)(\s*[:\-]?\s*)(\(?["'«“]?([A-Ea-e])["'»”]?\)?)\b/gi,
      (match, _noun: string, _sep: string, _wrapped: string, letter: string) => {
        // Only redact explicit uppercase option letters (A-E), never lowercase "alternativa a", "letra e", "gabarito e"
        if (!/^[A-E]$/.test(letter)) return match;
        return 'opção correspondente';
      }
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function joinCleanSpeech(baseText: string, newSegment: string): string {
  const cleanBase = baseText.replace(/\s+/g, ' ').trim();
  const cleanNew = newSegment.replace(/\s+/g, ' ').trim();

  if (!cleanNew) return cleanBase;
  if (!cleanBase) return cleanNew;

  const normBase = cleanBase.toLowerCase();
  const normNew = cleanNew.toLowerCase();

  if (normBase === normNew) return cleanBase;
  if (normNew.startsWith(normBase)) return cleanNew;
  if (normBase.endsWith(normNew)) return cleanBase;

  const baseWords = cleanBase.split(' ');
  const newWords = cleanNew.split(' ');
  const maxOverlap = Math.min(baseWords.length, newWords.length);
  for (let k = maxOverlap; k >= 1; k--) {
    const baseSuffix = baseWords.slice(baseWords.length - k).join(' ').toLowerCase();
    const newPrefix = newWords.slice(0, k).join(' ').toLowerCase();
    if (baseSuffix === newPrefix && (k > 1 || baseSuffix.length >= 4)) {
      const remainingNew = newWords.slice(k).join(' ');
      return remainingNew ? `${cleanBase} ${remainingNew}` : cleanBase;
    }
  }

  return `${cleanBase} ${cleanNew}`;
}
