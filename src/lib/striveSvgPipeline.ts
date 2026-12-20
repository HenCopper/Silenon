/**
 * Pipeline puro/DOM de manipulação, sanitização, rasterização e prompts de gráficos SVG do Strive.
 * Módulo 100% independente (sem importar aiOrchestrator.ts).
 */

export type SvgVisualReviewAction = 'approve' | 'patch' | 'regenerate';

export interface SvgVisualReviewPatch {
  find: string;
  replace: string;
}

export interface SvgVisualReviewResponse {
  action: SvgVisualReviewAction;
  patches: SvgVisualReviewPatch[];
  feedback?: string;
}

export interface SvgPromptPair {
  systemPrompt: string;
  userPrompt: string;
}

export function normalizeGraphShortTitle(rawTitle: string): string {
  const clean = (rawTitle || '')
    .replace(/^["'“”«»\s]+|["'“”«»\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 'Gráfico ilustrativo';
  return clean.length > 50 ? `${clean.slice(0, 47).trim()}...` : clean;
}

function escapeXmlText(input: string): string {
  return (input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildFallbackGraphSvg(title: string, description: string): string {
  const safeTitle = escapeXmlText(normalizeGraphShortTitle(title));
  const safeDesc = escapeXmlText((description || '').slice(0, 88));
  return `<svg viewBox="0 0 600 360" xmlns="http://www.w3.org/2000/svg" class="w-full h-auto max-h-[65vh]" fill="none">
  <g stroke="currentColor" stroke-opacity="0.14" stroke-width="1" stroke-dasharray="4 4">
    <line x1="70" y1="70" x2="540" y2="70" />
    <line x1="70" y1="135" x2="540" y2="135" />
    <line x1="70" y1="200" x2="540" y2="200" />
    <line x1="70" y1="265" x2="540" y2="265" />
    <line x1="185" y1="50" x2="185" y2="295" />
    <line x1="305" y1="50" x2="305" y2="295" />
    <line x1="425" y1="50" x2="425" y2="295" />
  </g>
  <g stroke="currentColor" stroke-width="2" stroke-linecap="round">
    <line x1="70" y1="295" x2="550" y2="295" />
    <line x1="70" y1="295" x2="70" y2="45" />
    <polyline points="542,290 552,295 542,300" fill="none" />
    <polyline points="65,53 70,43 75,53" fill="none" />
  </g>
  <path d="M 85 270 Q 230 85 355 165 T 525 75" stroke="var(--theme-accent)" stroke-width="3" fill="none" stroke-linecap="round" />
  <circle cx="235" cy="142" r="5" fill="var(--theme-accent)" />
  <circle cx="355" cy="165" r="5" fill="var(--theme-accent)" />
  <text x="300" y="28" text-anchor="middle" fill="currentColor" font-family="sans-serif" font-size="14" font-weight="700">${safeTitle}</text>
  <text x="300" y="334" text-anchor="middle" fill="currentColor" fill-opacity="0.75" font-family="sans-serif" font-size="11">${safeDesc}</text>
</svg>`;
}

const ALLOWED_SVG_TAGS = new Set([
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'defs',
  'marker',
  'clippath',
  'mask',
  'lineargradient',
  'radialgradient',
  'stop',
  'pattern',
  'symbol',
  'use',
  'title',
  'desc',
]);

const URL_BEARING_ATTRS = new Set([
  'fill',
  'stroke',
  'filter',
  'clip-path',
  'mask',
  'marker-start',
  'marker-mid',
  'marker-end',
]);

function isSafeFragmentReference(rawValue: string): boolean {
  const trimmed = (rawValue || '').trim();
  return /^#[A-Za-z_][\w:.-]*$/.test(trimmed);
}

function hasUnsafeCssUrlOrExpression(rawValue: string): boolean {
  const compact = (rawValue || '').replace(/[\u0000-\u0020\u007f-\u009f]+/g, ' ').trim();
  if (/expression\s*\(|javascript\s*:|vbscript\s*:|@import/i.test(compact)) {
    return true;
  }
  const urlMatches = compact.matchAll(/url\s*\(\s*(['"]?)(.*?)\1\s*\)/gi);
  for (const m of urlMatches) {
    const target = (m[2] || '').trim();
    if (!isSafeFragmentReference(target)) {
      return true;
    }
  }
  return false;
}

function removeAttrCleanly(el: Element, attr: Attr): void {
  if (attr.namespaceURI) {
    el.removeAttributeNS(attr.namespaceURI, attr.localName);
  } else {
    el.removeAttribute(attr.name);
  }
}

function parseAndSanitizeSvgDocument(rawSvg: string): { doc: Document; svgRoot: Element } | null {
  if (!rawSvg || typeof rawSvg !== 'string') return null;
  if (typeof DOMParser === 'undefined' || typeof XMLSerializer === 'undefined') {
    return null;
  }

  const svgStart = rawSvg.search(/<svg[\s>]/i);
  if (svgStart < 0) return null;
  const svgEnd = rawSvg.toLowerCase().lastIndexOf('</svg>');
  const extracted = svgEnd >= svgStart ? rawSvg.slice(svgStart, svgEnd + 6) : rawSvg.slice(svgStart);

  const parser = new DOMParser();
  const doc = parser.parseFromString(extracted, 'image/svg+xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    return null;
  }

  const svgRoot = doc.documentElement;
  if (!svgRoot || svgRoot.localName.toLowerCase() !== 'svg') {
    return null;
  }

  // Remove any element not strictly in the static SVG whitelist (blocks script, foreignObject, iframe, style, animate, set, etc.)
  const descendants = Array.from(svgRoot.getElementsByTagName('*'));
  for (let i = descendants.length - 1; i >= 0; i--) {
    const el = descendants[i];
    if (!el.parentNode) continue;
    const tag = el.localName.toLowerCase();
    if (!ALLOWED_SVG_TAGS.has(tag)) {
      el.parentNode.removeChild(el);
    }
  }

  // Sanitize attributes on root and all allowed descendants
  const cleanElements: Element[] = [svgRoot, ...Array.from(svgRoot.getElementsByTagName('*'))];
  for (const el of cleanElements) {
    if (!el.parentNode && el !== svgRoot) continue;
    const tag = el.localName.toLowerCase();
    const attrs = Array.from(el.attributes);
    let removeElement = false;

    for (const attr of attrs) {
      const attrNameLower = attr.name.toLowerCase();
      const attrLocalLower = (attr.localName || attr.name).toLowerCase();
      const attrValue = attr.value || '';

      // Block all inline event handlers (on*)
      if (attrNameLower.startsWith('on') || attrLocalLower.startsWith('on')) {
        removeAttrCleanly(el, attr);
        continue;
      }

      // Block external <use> and unsafe href / xlink:href / src references
      if (
        attrNameLower === 'href' ||
        attrNameLower === 'xlink:href' ||
        attrLocalLower === 'href' ||
        attrNameLower === 'src' ||
        attrLocalLower === 'src'
      ) {
        if (!isSafeFragmentReference(attrValue)) {
          if (tag === 'use') {
            removeElement = true;
            break;
          }
          removeAttrCleanly(el, attr);
        }
        continue;
      }

      // Block unsafe inline style values (external url(...), expression(...), javascript:)
      if (attrLocalLower === 'style') {
        if (hasUnsafeCssUrlOrExpression(attrValue)) {
          removeAttrCleanly(el, attr);
        }
        continue;
      }

      // Block external url(...) references on paint/filter/clip/marker attributes
      if (URL_BEARING_ATTRS.has(attrLocalLower) && hasUnsafeCssUrlOrExpression(attrValue)) {
        removeAttrCleanly(el, attr);
      }
    }

    if (removeElement && el.parentNode) {
      el.parentNode.removeChild(el);
    }
  }

  return { doc, svgRoot };
}

/**
 * Sanitizador SVG unificado baseado em DOMParser com whitelist estrita de tags e atributos.
 * Bloqueia <script>, <foreignObject>, <iframe>, <style>, <animate>, <set>, <use> externo e handlers on*.
 */
export function sanitizeSvgMarkup(rawSvg: string): string {
  const parsed = parseAndSanitizeSvgDocument(rawSvg);
  if (!parsed) return '';
  return new XMLSerializer().serializeToString(parsed.svgRoot);
}

function normalizeThemeColorValue(rawValue: string): string {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) return trimmed;
  const lower = trimmed.toLowerCase();
  if (
    lower === 'none' ||
    lower === 'transparent' ||
    lower === 'currentcolor' ||
    lower.startsWith('url(#') ||
    lower.startsWith('var(')
  ) {
    return trimmed;
  }
  const hexRegex = new RegExp('^\\x23[0-9a-fA-F]{3,8}$');
  if (hexRegex.test(trimmed) || /^(?:rgb|hsl)a?\([^)]*\)$/i.test(trimmed) || lower === 'black' || lower === 'white') {
    return 'currentColor';
  }
  return trimmed;
}

export function sanitizeGeneratedSvg(rawOutput: string): string | null {
  const parsed = parseAndSanitizeSvgDocument(rawOutput);
  if (!parsed) return null;

  const { svgRoot } = parsed;

  // Remove apenas retângulos de fundo opaco que cobrem todo o canvas (preserva molduras transparentes)
  const rects = Array.from(svgRoot.getElementsByTagName('rect'));
  for (const rect of rects) {
    const w = (rect.getAttribute('width') || '').trim().toLowerCase();
    const h = (rect.getAttribute('height') || '').trim().toLowerCase();
    const isFullWidth = w === '100%' || w === '600' || w === '600px';
    const isFullHeight = h === '100%' || h === '360' || h === '360px';
    if (isFullWidth && isFullHeight && rect.parentNode) {
      const fillAttr = (rect.getAttribute('fill') || '').trim().toLowerCase();
      const fillOpacityAttr = (rect.getAttribute('fill-opacity') || '').trim();
      const fillOpacityNum = fillOpacityAttr !== '' ? Number(fillOpacityAttr) : 1;
      const styleAttr = (rect.getAttribute('style') || '').toLowerCase();
      const isTransparentFill =
        fillAttr === 'none' ||
        fillAttr === 'transparent' ||
        (Number.isFinite(fillOpacityNum) && fillOpacityNum <= 0) ||
        /\bfill\s*:\s*(?:none|transparent)\b/.test(styleAttr) ||
        /\bfill-opacity\s*:\s*0(?:\.0+)?\b/.test(styleAttr);
      if (!isTransparentFill) {
        rect.parentNode.removeChild(rect);
      }
    }
  }

  // Normaliza cores literais hex/rgb/hsl/black/white para currentColor preservando var(--theme-accent) e none
  const allNodes: Element[] = [svgRoot, ...Array.from(svgRoot.getElementsByTagName('*'))];
  for (const el of allNodes) {
    for (const paintAttr of ['fill', 'stroke', 'color', 'stop-color']) {
      const val = el.getAttribute(paintAttr);
      if (val !== null) {
        const normalized = normalizeThemeColorValue(val);
        if (normalized !== val) {
          el.setAttribute(paintAttr, normalized);
        }
      }
    }
    const styleAttr = el.getAttribute('style');
    if (styleAttr) {
      const hexInlineRegex = new RegExp('\\x23[0-9a-fA-F]{3,8}\\b', 'g');
      const cleanedStyle = styleAttr
        .replace(hexInlineRegex, 'currentColor')
        .replace(/\b(?:rgb|hsl)a?\([^)]*\)/gi, 'currentColor')
        .replace(/(fill|stroke|color)\s*:\s*(?:black|white)\b/gi, '$1:currentColor');
      if (cleanedStyle !== styleAttr) {
        el.setAttribute('style', cleanedStyle);
      }
    }
  }

  // Garante viewBox="0 0 600 360", xmlns e classe responsiva na tag <svg>
  if (!svgRoot.getAttribute('viewBox')) {
    svgRoot.setAttribute('viewBox', '0 0 600 360');
  }
  if (!svgRoot.getAttribute('xmlns')) {
    svgRoot.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }
  if (!svgRoot.getAttribute('class')) {
    svgRoot.setAttribute('class', 'w-full h-auto max-h-[65vh]');
  }

  return new XMLSerializer().serializeToString(svgRoot);
}

/**
 * Renderiza um SVG em um <canvas> offscreen (600x360) com fundo contrastante apenas para captura,
 * resolvendo temporariamente `currentColor` e `var(--theme-accent)` na cópia de rasterização
 * a partir do tema ativo em `document.body || document.documentElement` para gerar um PNG base64
 * fiel para inspeção visual multimodal.
 */
export async function renderSvgToPngBase64(
  svgCode: string,
  width: number = 600,
  height: number = 360
): Promise<string | null> {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof Blob === 'undefined'
  ) {
    return null;
  }

  try {
    const safeWidth = Number.isFinite(width) && width > 0 ? Math.round(width) : 600;
    const safeHeight = Number.isFinite(height) && height > 0 ? Math.round(height) : 360;
    const computedStyle = window.getComputedStyle(document.body || document.documentElement);
    const bgColor =
      computedStyle.getPropertyValue('--theme-surface').trim() ||
      computedStyle.getPropertyValue('--theme-card-bg').trim() ||
      computedStyle.getPropertyValue('--theme-app-bg').trim() ||
      'rgb(255, 255, 255)';
    const inkColor =
      computedStyle.getPropertyValue('--theme-text-primary').trim() ||
      'rgb(15, 23, 42)';
    const accentColor =
      computedStyle.getPropertyValue('--theme-accent').trim() ||
      'rgb(37, 72, 120)';

    let rasterSvg = svgCode
      .replace(/var\(\s*(--theme-[a-z0-9-]+)(?:\s*,\s*([^)]+))?\s*\)/gi, (_m, varName: string, fallback?: string) => {
        const resolved = computedStyle.getPropertyValue(varName).trim();
        if (resolved) return resolved;
        if (fallback && fallback.trim()) return fallback.trim();
        return varName.toLowerCase() === '--theme-accent' ? accentColor : inkColor;
      })
      .replace(/currentColor/gi, inkColor);

    rasterSvg = rasterSvg.replace(/<svg\b([^>]*)>/i, (_full, attrs: string) => {
      let nextAttrs = attrs
        .replace(/\bwidth\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(/\bheight\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
      nextAttrs += ` width="${safeWidth}" height="${safeHeight}"`;
      return `<svg${nextAttrs}>`;
    });

    const blob = new Blob([rasterSvg], { type: 'image/svg+xml;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        const timer = window.setTimeout(() => {
          reject(new Error('Timeout ao rasterizar SVG para revisão visual.'));
        }, 3500);

        image.onload = () => {
          window.clearTimeout(timer);
          resolve(image);
        };
        image.onerror = () => {
          window.clearTimeout(timer);
          reject(new Error('Falha ao carregar SVG no elemento Image.'));
        };
        image.src = objectUrl;
      });

      const canvas = document.createElement('canvas');
      canvas.width = safeWidth;
      canvas.height = safeHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, safeWidth, safeHeight);
      ctx.drawImage(img, 0, 0, safeWidth, safeHeight);

      const dataUrl = canvas.toDataURL('image/png');
      const base64 = dataUrl.replace(/^data:image\/png;base64,/i, '').trim();
      return base64 || null;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
}

export function parseSvgVisualReviewJson(rawText: string): SvgVisualReviewResponse | null {
  if (!rawText || typeof rawText !== 'string') return null;

  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: any = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      } catch {
        return null;
      }
    } else {
      return null;
    }
  }

  if (!parsed || typeof parsed !== 'object') return null;

  const rawPatches = Array.isArray(parsed.patches) ? parsed.patches : [];
  const patches: SvgVisualReviewPatch[] = rawPatches
    .filter(
      (item: any): item is SvgVisualReviewPatch =>
        Boolean(item) &&
        typeof item.find === 'string' &&
        typeof item.replace === 'string' &&
        item.find.length > 0
    )
    .map((item: SvgVisualReviewPatch) => ({
      find: item.find,
      replace: item.replace,
    }));

  const feedback =
    typeof parsed.feedback === 'string' && parsed.feedback.trim()
      ? parsed.feedback.trim().slice(0, 900)
      : undefined;

  const rawAction = typeof parsed.action === 'string' ? parsed.action.trim().toLowerCase() : '';
  let action: SvgVisualReviewAction;
  if (rawAction === 'approve' || rawAction === 'patch' || rawAction === 'regenerate') {
    action = rawAction;
  } else if (parsed.approved === true) {
    action = 'approve';
  } else if (patches.length > 0) {
    action = 'patch';
  } else if (feedback) {
    action = 'regenerate';
  } else {
    action = 'approve';
  }

  return { action, patches, feedback };
}

export function applyDeterministicSvgPatches(
  originalSvg: string,
  patches: SvgVisualReviewPatch[]
): { svg: string; appliedCount: number } {
  let patched = originalSvg;
  let appliedCount = 0;

  for (const patch of patches) {
    if (!patch.find || patch.find === patch.replace) continue;
    if (!patched.includes(patch.find)) continue;
    patched = patched.replace(patch.find, patch.replace);
    appliedCount += 1;
  }

  if (appliedCount > 0) {
    const sanitized = sanitizeGeneratedSvg(patched) || sanitizeSvgMarkup(patched);
    if (!sanitized) {
      return { svg: originalSvg, appliedCount: 0 };
    }
    return { svg: sanitized, appliedCount };
  }

  return { svg: patched, appliedCount };
}

export const SVG_GENERATOR_SYSTEM_PROMPT = `Você é um gerador especialista de gráficos e diagramas pedagógicos em SVG para estudantes do ENEM.
REGRAS OBRIGATÓRIAS DO SVG:
1. Retorne EXCLUSIVAMENTE o código <svg viewBox="0 0 600 360" xmlns="http://www.w3.org/2000/svg">...</svg>, sem markdown, sem blocos \`\`\` e sem texto antes ou depois.
2. NUNCA coloque <rect> de fundo cobrindo todo o canvas (branco ou escuro). O fundo deve ser 100% transparente.
3. Use APENAS \`currentColor\` para eixos, linhas de grade (com \`stroke-opacity="0.16"\`), bordas de caixas e textos/rótulos (\`fill="currentColor"\`), e use \`var(--theme-accent)\` para a curva principal, vetores em destaque, setas ou pontos notáveis. NUNCA use códigos hexadecimais ou rgb().
4. Deixe margem interna segura dentro de \`viewBox="0 0 600 360"\` (x entre 55 e 545, y entre 40 e 320) para que nenhum rótulo, seta, caixa ou título seja cortado nas bordas.
5. Evite qualquer sobreposição de texto: afaste rótulos de pontos e eixos por pelo menos 14px das linhas e curvas. Use font-family="sans-serif" e font-size entre 11 e 14.
6. PARA DIAGRAMAS, CICLOS E FLUXOGRAMAS (REGRA ESTRITA): desenhe os nós como retângulos arredondados (\`<rect rx="12" fill="currentColor" fill-opacity="0.10" stroke="currentColor" stroke-width="1.5" />\`, ou \`var(--theme-accent)\` no nó de destaque) com o texto **centralizado dentro de cada caixa** (\`text-anchor="middle"\` e \`dominant-baseline="middle"\` ou \`<tspan>\` alinhados no centro da caixa). É PROIBIDO desenhar círculos vazios com legendas soltas fora. Conecte as caixas com setas limpas exatamente de borda a borda usando \`<defs><marker ...>\` e \`marker-end="url(#...)"\`, mantendo margem segura dentro de \`viewBox="0 0 600 360"\`.`;

export function buildSvgGeneratorPrompts(params: {
  shortTitle: string;
  description: string;
  contextSummary?: string;
  regenerationFeedback?: string;
  previousSvg?: string;
}): SvgPromptPair {
  const { shortTitle, description, contextSummary, regenerationFeedback, previousSvg } = params;

  if (regenerationFeedback && previousSvg) {
    const userPrompt = [
      `Título curto: ${shortTitle}`,
      `Especificação detalhada do gráfico/diagrama: ${description}`,
      contextSummary ? `Contexto resumido da explicação: ${contextSummary}` : '',
      `A primeira versão do SVG foi reprovada na inspeção visual com o seguinte feedback objetivo:`,
      regenerationFeedback,
      `SVG anterior (use apenas como referência do que corrigir):\n${previousSvg}`,
      `Gere agora um NOVO <svg viewBox="0 0 600 360" xmlns="http://www.w3.org/2000/svg">...</svg> limpo, corrigindo 100% dos defeitos apontados e seguindo rigorosamente todas as regras.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    return {
      systemPrompt: SVG_GENERATOR_SYSTEM_PROMPT,
      userPrompt,
    };
  }

  const userPrompt = [
    `Título curto: ${shortTitle}`,
    `Especificação detalhada do gráfico/diagrama: ${description}`,
    contextSummary ? `Contexto resumido da explicação: ${contextSummary}` : '',
    `Gere agora apenas o <svg viewBox="0 0 600 360" xmlns="http://www.w3.org/2000/svg">...</svg> completo e matematicamente fiel.`,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    systemPrompt: SVG_GENERATOR_SYSTEM_PROMPT,
    userPrompt,
  };
}

export function buildSvgVisualReviewPrompts(params: {
  shortTitle: string;
  description: string;
  svgToReview: string;
  allowRegenerate: boolean;
  hasPngAttachment: boolean;
}): SvgPromptPair {
  const { shortTitle, description, svgToReview, allowRegenerate, hasPngAttachment } = params;

  const allowedActionsRule = allowRegenerate
    ? `3. Responda EXCLUSIVAMENTE em JSON válido no formato exato:
   {"action": "approve" | "patch" | "regenerate", "patches": [{"find": "trecho exato presente no SVG original", "replace": "trecho corrigido"}], "feedback": "descrição objetiva dos defeitos estruturais apenas quando action === regenerate"}
4. Escolha o caminho adequado:
   - "approve": quando o gráfico/diagrama estiver visualmente limpo, legível, sem textos sobrepostos, sem cortes fora do viewBox (0 0 600 360) e fiel à descrição. Retorne {"action": "approve", "patches": []}.
   - "patch": quando houver defeitos pontuais fáceis de corrigir por substituição literal (ex.: coordenada x/y de texto, text-anchor, deslocamento de rótulo ou cor). Cada "find" DEVE existir literalmente no SVG original e "replace" deve preservar exclusivamente "currentColor" e "var(--theme-accent)".
   - "regenerate": quando houver falha estrutural grave (ex.: diagrama confuso, círculos vazios com legendas soltas em vez de caixas arredondadas com texto centralizado, muitas sobreposições, setas desconectadas ou gráfico matematicamente incorreto). Neste caso, NÃO gere SVG — apenas descreva no campo "feedback" exatamente o que precisa ser corrigido.`
    : `3. Responda EXCLUSIVAMENTE em JSON válido no formato exato:
   {"action": "approve" | "patch", "patches": [{"find": "trecho exato presente no SVG original", "replace": "trecho corrigido"}]}
4. Escolha apenas "approve" (se o SVG estiver limpo e legível) ou "patch" (substituições cirúrgicas literais). Cada "find" DEVE existir literalmente no SVG original e "replace" deve preservar exclusivamente "currentColor" e "var(--theme-accent)".`;

  const systemPrompt = `Você é um revisor visual de gráficos e diagramas pedagógicos SVG (viewBox="0 0 600 360").
REGRAS ESTRITAS:
1. Inspecione a imagem PNG renderizada (quando anexada) em conjunto com o código <svg> original, o título e a descrição pedagógica solicitada.
2. NUNCA regenere nem devolva o código <svg> inteiro na sua resposta.
${allowedActionsRule}`;

  const userPrompt = [
    `Título curto: ${shortTitle}`,
    `Descrição esperada: ${description}`,
    hasPngAttachment
      ? 'A imagem PNG anexada é a renderização real (600x360) do SVG abaixo com as cores do tema ativo.'
      : 'Revise estruturalmente as coordenadas do SVG abaixo.',
    `Código SVG atual:\n${svgToReview}`,
    allowRegenerate
      ? `Retorne apenas o JSON {"action": "approve" | "patch" | "regenerate", "patches"?: [...], "feedback"?: "..."}.`
      : `Retorne apenas o JSON {"action": "approve" | "patch", "patches"?: [...]}.`,
  ].join('\n\n');

  return { systemPrompt, userPrompt };
}
