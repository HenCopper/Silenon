export interface MapCodeBlock {
  id: string;
  lines: string[];
  pauseAfterMs: number;
}

export interface MapCodeSnippet {
  id: string;
  fileName: string;
  title: string;
  blocks: MapCodeBlock[];
}

export interface CompiledCodeBlockWindow {
  blockIndex: number;
  startLineIndex: number;
  endLineIndex: number;
  typingStartMs: number;
  typingEndMs: number;
  pauseStartMs: number;
  pauseEndMs: number;
  charCount: number;
}

export interface CompiledCodeTimeline {
  blocks: CompiledCodeBlockWindow[];
  allLines: string[];
  charDurationMs: number;
  totalChars: number;
  totalDurationMs: number;
}

export interface CodeScreenFrame {
  visibleLines: string[];
  phase: 'typing' | 'pause';
  activeBlockIndex: number;
  cursorLineIndex: number;
  cursorColIndex: number;
  progress: number;
}

export const MIN_SNIPPET_CYCLE_MS = 65_000;
export const MAX_SNIPPET_CYCLE_MS = 95_000;
export const MIN_BLOCK_PAUSE_MS = 2_500;
export const MAX_BLOCK_PAUSE_MS = 4_000;

export const MAP_CODE_SNIPPETS: readonly MapCodeSnippet[] = [
  {
    id: 'study-map-graph',
    fileName: 'studyMapGraph.ts',
    title: 'Grafo de pre-requisitos do Mapa de Estudos',
    blocks: [
      {
        id: 'types',
        pauseAfterMs: 2800,
        lines: [
          '// Grafo dirigido de topicos do Mapa de Estudos',
          'export type NodeState = "locked" | "ready" | "mastered";',
          '',
          'export interface StudyMapNode {',
          '  readonly id: string;',
          '  readonly topic: string;',
          '  readonly prerequisites: readonly string[];',
          '  readonly masteryScore: number;',
          '}',
        ],
      },
      {
        id: 'unlock-check',
        pauseAfterMs: 3200,
        lines: [
          '',
          'export function resolveNodeState(',
          '  node: StudyMapNode,',
          '  byId: ReadonlyMap<string, StudyMapNode>',
          '): NodeState {',
          '  if (node.masteryScore >= 0.85) return "mastered";',
          '  const allMet = node.prerequisites.every((depId) => {',
          '    const parent = byId.get(depId);',
          '    return parent !== undefined && parent.masteryScore >= 0.7;',
          '  });',
          '  return allMet ? "ready" : "locked";',
          '}',
        ],
      },
      {
        id: 'frontier',
        pauseAfterMs: 3400,
        lines: [
          '',
          'export function collectNextFrontier(',
          '  nodes: readonly StudyMapNode[]',
          '): StudyMapNode[] {',
          '  const index = new Map(nodes.map((n) => [n.id, n]));',
          '  return nodes',
          '    .filter((n) => resolveNodeState(n, index) === "ready")',
          '    .sort((a, b) => b.masteryScore - a.masteryScore);',
          '}',
        ],
      },
      {
        id: 'summary',
        pauseAfterMs: 3600,
        lines: [
          '',
          'export function computeTrailCompletion(',
          '  nodes: readonly StudyMapNode[]',
          '): number {',
          '  if (nodes.length === 0) return 0;',
          '  const done = nodes.filter((n) => n.masteryScore >= 0.85).length;',
          '  return Math.round((done / nodes.length) * 100);',
          '}',
        ],
      },
    ],
  },
  {
    id: 'trail-planner',
    fileName: 'trailPlanner.ts',
    title: 'Planejador diario de trilha de estudos',
    blocks: [
      {
        id: 'contract',
        pauseAfterMs: 2700,
        lines: [
          '// Planejamento adaptativo de blocos de revisao',
          'export interface TrailCandidate {',
          '  readonly nodeId: string;',
          '  readonly subject: string;',
          '  readonly retention: number;',
          '  readonly estimatedMinutes: number;',
          '}',
        ],
      },
      {
        id: 'priority',
        pauseAfterMs: 3100,
        lines: [
          '',
          'export function scoreTrailPriority(item: TrailCandidate): number {',
          '  const urgency = Math.max(0, 1 - item.retention);',
          '  const compactness = 1 / Math.max(5, item.estimatedMinutes);',
          '  return Number((urgency * 0.82 + compactness * 0.18).toFixed(4));',
          '}',
        ],
      },
      {
        id: 'budget',
        pauseAfterMs: 3300,
        lines: [
          '',
          'export function buildDailyTrailPlan(',
          '  candidates: readonly TrailCandidate[],',
          '  budgetMinutes: number',
          '): TrailCandidate[] {',
          '  const ranked = [...candidates].sort(',
          '    (a, b) => scoreTrailPriority(b) - scoreTrailPriority(a)',
          '  );',
          '  const selected: TrailCandidate[] = [];',
          '  let used = 0;',
          '  for (const item of ranked) {',
          '    if (used + item.estimatedMinutes <= budgetMinutes) {',
          '      selected.push(item);',
          '      used += item.estimatedMinutes;',
          '    }',
          '  }',
          '  return selected;',
          '}',
        ],
      },
      {
        id: 'footer',
        pauseAfterMs: 3600,
        lines: [
          '',
          'export function estimatePlanLoad(',
          '  plan: readonly TrailCandidate[]',
          '): number {',
          '  return plan.reduce(',
          '    (total, step) => total + step.estimatedMinutes,',
          '    0',
          '  );',
          '}',
        ],
      },
    ],
  },
  {
    id: 'dag-layout',
    fileName: 'dagLayout.ts',
    title: 'Motor de coordenadas em camadas para o Mapa',
    blocks: [
      {
        id: 'interfaces',
        pauseAfterMs: 2800,
        lines: [
          '// Layout em camadas para nos conectados do Mapa',
          'export interface GraphEdge {',
          '  readonly from: string;',
          '  readonly to: string;',
          '}',
          '',
          'export interface PositionedNode {',
          '  readonly id: string;',
          '  readonly layer: number;',
          '  readonly x: number;',
          '  readonly y: number;',
          '}',
        ],
      },
      {
        id: 'depths',
        pauseAfterMs: 3200,
        lines: [
          '',
          'export function assignLayers(',
          '  nodeIds: readonly string[],',
          '  edges: readonly GraphEdge[]',
          '): Map<string, number> {',
          '  const depth = new Map<string, number>();',
          '  for (const id of nodeIds) depth.set(id, 0);',
          '  for (let pass = 0; pass < nodeIds.length; pass += 1) {',
          '    for (const edge of edges) {',
          '      const next = (depth.get(edge.from) ?? 0) + 1;',
          '      if (next > (depth.get(edge.to) ?? 0)) {',
          '        depth.set(edge.to, next);',
          '      }',
          '    }',
          '  }',
          '  return depth;',
          '}',
        ],
      },
      {
        id: 'coords',
        pauseAfterMs: 3700,
        lines: [
          '',
          'export function layoutMapNodes(',
          '  nodeIds: readonly string[],',
          '  edges: readonly GraphEdge[],',
          '  colGap = 148,',
          '  rowGap = 96',
          '): PositionedNode[] {',
          '  const layers = assignLayers(nodeIds, edges);',
          '  const buckets = new Map<number, string[]>();',
          '  for (const id of nodeIds) {',
          '    const lvl = layers.get(id) ?? 0;',
          '    buckets.set(lvl, [...(buckets.get(lvl) ?? []), id]);',
          '  }',
          '  const result: PositionedNode[] = [];',
          '  for (const [layer, ids] of buckets.entries()) {',
          '    ids.forEach((id, row) => {',
          '      result.push({',
      '        id, layer, x: layer * colGap, y: row * rowGap,',
      '      });',
          '    });',
          '  }',
          '  return result;',
          '}',
        ],
      },
    ],
  },
  {
    id: 'mastery-decay',
    fileName: 'masteryRetention.ts',
    title: 'Curva de retencao e revisao espacada dos nos',
    blocks: [
      {
        id: 'model',
        pauseAfterMs: 2800,
        lines: [
          '// Modelo de estabilidade de memoria por no do mapa',
          'export interface NodeMemoryRecord {',
          '  readonly nodeId: string;',
          '  readonly stabilityDays: number;',
          '  readonly elapsedDays: number;',
          '  readonly accuracyRate: number;',
          '}',
        ],
      },
      {
        id: 'retention',
        pauseAfterMs: 3100,
        lines: [
          '',
          'export function predictRetention(record: NodeMemoryRecord): number {',
          '  const safeStability = Math.max(0.5, record.stabilityDays);',
          '  const decay = Math.exp(-record.elapsedDays / safeStability);',
          '  const blended = decay * 0.75 + record.accuracyRate * 0.25;',
          '  return Math.max(0, Math.min(1, Number(blended.toFixed(3))));',
          '}',
        ],
      },
      {
        id: 'next-interval',
        pauseAfterMs: 3300,
        lines: [
          '',
          'export function scheduleNextReviewDays(',
          '  record: NodeMemoryRecord,',
          '  answeredCorrectly: boolean',
          '): number {',
          '  if (!answeredCorrectly) {',
          '    return Math.max(1, Math.round(record.stabilityDays * 0.45));',
          '  }',
          '  const bonus = record.accuracyRate >= 0.85 ? 1.65 : 1.35;',
          '  const nextDays = Math.round(record.stabilityDays * bonus);',
          '  return Math.min(45, Math.max(2, nextDays));',
          '}',
        ],
      },
      {
        id: 'filter-due',
        pauseAfterMs: 3600,
        lines: [
          '',
          'export function listNodesDueForReview(',
          '  records: readonly NodeMemoryRecord[],',
          '  threshold = 0.68',
          '): string[] {',
          '  return records',
          '    .filter((entry) => predictRetention(entry) < threshold)',
          '    .map((entry) => entry.nodeId);',
          '}',
        ],
      },
    ],
  },
  {
    id: 'checkpoint-gate',
    fileName: 'checkpointGate.ts',
    title: 'Desbloqueio de marcos e trilhas conectadas',
    blocks: [
      {
        id: 'schema',
        pauseAfterMs: 2800,
        lines: [
          '// Regra de desbloqueio de marcos no Mapa de Estudos',
          'export interface TrailCheckpoint {',
          '  readonly id: string;',
          '  readonly requiredNodeIds: readonly string[];',
          '  readonly minimumAverage: number;',
          '}',
          '',
          'export interface CheckpointStatus {',
          '  readonly unlocked: boolean;',
          '  readonly averageScore: number;',
          '  readonly missingNodes: readonly string[];',
          '}',
        ],
      },
      {
        id: 'evaluate',
        pauseAfterMs: 3200,
        lines: [
          '',
          'export function evaluateCheckpoint(',
          '  checkpoint: TrailCheckpoint,',
          '  scores: Readonly<Record<string, number>>',
          '): CheckpointStatus {',
          '  const missingNodes: string[] = [];',
          '  let total = 0;',
          '  for (const nodeId of checkpoint.requiredNodeIds) {',
          '    const score = scores[nodeId] ?? 0;',
          '    total += score;',
          '    if (score < 0.7) missingNodes.push(nodeId);',
          '  }',
          '  const count = Math.max(1, checkpoint.requiredNodeIds.length);',
          '  const averageScore = Number((total / count).toFixed(3));',
          '  const unlocked =',
          '    missingNodes.length === 0 &&',
          '    averageScore >= checkpoint.minimumAverage;',
          '  return { unlocked, averageScore, missingNodes };',
          '}',
        ],
      },
      {
        id: 'progress',
        pauseAfterMs: 3600,
        lines: [
          '',
          'export function countUnlockedCheckpoints(',
          '  checkpoints: readonly TrailCheckpoint[],',
          '  scores: Readonly<Record<string, number>>',
          '): number {',
          '  return checkpoints.filter(',
          '    (cp) => evaluateCheckpoint(cp, scores).unlocked',
          '  ).length;',
          '}',
        ],
      },
    ],
  },
  {
    id: 'path-finder',
    fileName: 'studyPathFinder.ts',
    title: 'Caminho minimo de preparacao ate o objetivo',
    blocks: [
      {
        id: 'goal',
        pauseAfterMs: 2900,
        lines: [
          '// Busca topologica do menor caminho ate um topico alvo',
          'export interface TopicLink {',
          '  readonly id: string;',
          '  readonly dependsOn: readonly string[];',
          '  readonly mastered: boolean;',
          '}',
        ],
      },
      {
        id: 'walk',
        pauseAfterMs: 3300,
        lines: [
          '',
          'export function traceStudyPath(',
          '  targetId: string,',
          '  catalog: ReadonlyMap<string, TopicLink>',
          '): string[] {',
          '  const visited = new Set<string>();',
          '  const ordered: string[] = [];',
          '  const visit = (id: string) => {',
          '    if (visited.has(id)) return;',
          '    visited.add(id);',
          '    const entry = catalog.get(id);',
          '    if (!entry || entry.mastered) return;',
          '    for (const dep of entry.dependsOn) visit(dep);',
          '    ordered.push(id);',
          '  };',
          '  visit(targetId);',
          '  return ordered;',
          '}',
        ],
      },
      {
        id: 'remaining',
        pauseAfterMs: 3600,
        lines: [
          '',
          'export function countRemainingSteps(',
          '  targetId: string,',
          '  catalog: ReadonlyMap<string, TopicLink>',
          '): number {',
          '  return traceStudyPath(targetId, catalog).length;',
          '}',
        ],
      },
    ],
  },
] as const;

export function getDailyMapCodeSnippetIndex(date: Date = new Date()): number {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const dateKey = `${yyyy}-${mm}-${dd}`;

  let hash = 0;
  for (let i = 0; i < dateKey.length; i += 1) {
    const code = dateKey.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      hash = (hash * 17 + (code - 48)) % 10007;
    } else {
      hash = (hash + code) % 10007;
    }
  }
  return Math.abs(hash) % MAP_CODE_SNIPPETS.length;
}

export function getDailyMapCodeSnippet(date: Date = new Date()): MapCodeSnippet {
  return MAP_CODE_SNIPPETS[getDailyMapCodeSnippetIndex(date)];
}

function clampPauseMs(ms: number): number {
  return Math.min(MAX_BLOCK_PAUSE_MS, Math.max(MIN_BLOCK_PAUSE_MS, Math.round(ms)));
}

function countBlockTypingUnits(block: MapCodeBlock): number {
  let chars = 0;
  for (const line of block.lines) {
    // Count line characters plus 1 unit for newline/enter so empty lines advance smoothly
    chars += line.length + 1;
  }
  return Math.max(1, chars);
}

/**
 * Compiles a deterministic timeline proportional to snippet complexity.
 * Guarantees total cycle duration strictly between 65s and 95s (> 60s),
 * with continuous per-character typing inside each block and reflection pauses
 * (2.5s to 4.0s) strictly between logical blocks and at the end of the file.
 */
export function compileCodeSnippetTimeline(snippet: MapCodeSnippet): CompiledCodeTimeline {
  const allLines: string[] = [];
  const blockCounts = snippet.blocks.map((block) => {
    const startLineIndex = allLines.length;
    allLines.push(...block.lines);
    const endLineIndex = allLines.length - 1;
    return {
      startLineIndex,
      endLineIndex,
      charCount: countBlockTypingUnits(block),
      pauseAfterMs: clampPauseMs(block.pauseAfterMs),
    };
  });

  const totalChars = blockCounts.reduce((acc, b) => acc + b.charCount, 0);
  const totalPauseMs = blockCounts.reduce((acc, b) => acc + b.pauseAfterMs, 0);

  // Target proportional typing duration inside [65s, 95s]
  const baseCharMs = 86;
  const rawTotalMs = totalChars * baseCharMs + totalPauseMs;
  let charDurationMs = baseCharMs;

  if (rawTotalMs < MIN_SNIPPET_CYCLE_MS + 3_000) {
    const minTypingBudget = MIN_SNIPPET_CYCLE_MS + 3_000 - totalPauseMs;
    charDurationMs = Math.ceil(minTypingBudget / Math.max(1, totalChars));
  } else if (rawTotalMs > MAX_SNIPPET_CYCLE_MS - 3_000) {
    const maxTypingBudget = MAX_SNIPPET_CYCLE_MS - 3_000 - totalPauseMs;
    charDurationMs = Math.floor(maxTypingBudget / Math.max(1, totalChars));
  }

  let cursorMs = 0;
  const blocks: CompiledCodeBlockWindow[] = blockCounts.map((meta, blockIndex) => {
    const typingStartMs = cursorMs;
    const typingDurationMs = meta.charCount * charDurationMs;
    const typingEndMs = typingStartMs + typingDurationMs;
    const pauseStartMs = typingEndMs;
    const pauseEndMs = pauseStartMs + meta.pauseAfterMs;
    cursorMs = pauseEndMs;

    return {
      blockIndex,
      startLineIndex: meta.startLineIndex,
      endLineIndex: meta.endLineIndex,
      typingStartMs,
      typingEndMs,
      pauseStartMs,
      pauseEndMs,
      charCount: meta.charCount,
    };
  });

  return {
    blocks,
    allLines,
    charDurationMs,
    totalChars,
    totalDurationMs: cursorMs,
  };
}

export function evaluateCodeSnippetFrame(
  snippet: MapCodeSnippet,
  timeline: CompiledCodeTimeline,
  elapsedMs: number,
  prefersReducedMotion: boolean
): CodeScreenFrame {
  if (prefersReducedMotion || timeline.blocks.length === 0) {
    const lastLineIndex = Math.max(0, timeline.allLines.length - 1);
    const lastLine = timeline.allLines[lastLineIndex] ?? '';
    return {
      visibleLines: timeline.allLines,
      phase: 'pause',
      activeBlockIndex: Math.max(0, timeline.blocks.length - 1),
      cursorLineIndex: lastLineIndex,
      cursorColIndex: lastLine.length,
      progress: 1,
    };
  }

  const safeTotal = Math.max(1, timeline.totalDurationMs);
  const cycleMs = ((elapsedMs % safeTotal) + safeTotal) % safeTotal;

  const visibleLines: string[] = [];

  for (let bIdx = 0; bIdx < timeline.blocks.length; bIdx += 1) {
    const win = timeline.blocks[bIdx];
    const block = snippet.blocks[bIdx];

    if (cycleMs >= win.pauseEndMs) {
      visibleLines.push(...block.lines);
      continue;
    }

    if (cycleMs >= win.pauseStartMs) {
      visibleLines.push(...block.lines);
      const lastLineIndex = Math.max(0, visibleLines.length - 1);
      const lastLine = visibleLines[lastLineIndex] ?? '';
      return {
        visibleLines,
        phase: 'pause',
        activeBlockIndex: bIdx,
        cursorLineIndex: lastLineIndex,
        cursorColIndex: lastLine.length,
        progress: cycleMs / safeTotal,
      };
    }

    // Active character-by-character typing inside this block
    const blockElapsed = Math.max(0, cycleMs - win.typingStartMs);
    const blockDuration = Math.max(1, win.typingEndMs - win.typingStartMs);
    const ratio = Math.min(1, blockElapsed / blockDuration);
    let remainingUnits = Math.max(1, Math.floor(ratio * win.charCount));

    let cursorLineIndex = visibleLines.length;
    let cursorColIndex = 0;

    for (let lIdx = 0; lIdx < block.lines.length; lIdx += 1) {
      const line = block.lines[lIdx];
      const lineUnits = line.length + 1;
      if (remainingUnits >= lineUnits) {
        visibleLines.push(line);
        remainingUnits -= lineUnits;
        cursorLineIndex = visibleLines.length - 1;
        cursorColIndex = line.length;
      } else {
        const partial = line.slice(0, remainingUnits);
        visibleLines.push(partial);
        cursorLineIndex = visibleLines.length - 1;
        cursorColIndex = partial.length;
        remainingUnits = 0;
        break;
      }
    }

    if (visibleLines.length === 0) {
      visibleLines.push('');
      cursorLineIndex = 0;
      cursorColIndex = 0;
    }

    return {
      visibleLines,
      phase: 'typing',
      activeBlockIndex: bIdx,
      cursorLineIndex,
      cursorColIndex,
      progress: cycleMs / safeTotal,
    };
  }

  const finalIdx = Math.max(0, timeline.allLines.length - 1);
  return {
    visibleLines: timeline.allLines,
    phase: 'pause',
    activeBlockIndex: timeline.blocks.length - 1,
    cursorLineIndex: finalIdx,
    cursorColIndex: (timeline.allLines[finalIdx] ?? '').length,
    progress: 1,
  };
}
