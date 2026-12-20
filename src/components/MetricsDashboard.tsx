import React, { useState, useMemo } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { UserStatistics, SRSItem, Question, UserAnswerRecord } from '../types/question';
import {
  BarChart3,
  Flame,
  Medal,
  ClipboardCheck,
  TrendingUp,
} from 'lucide-react';
import { getMasteryPercentage } from '../lib/srsEngine';
import { LocalStorageManager } from '../lib/storage';
import { deduplicateQuestions } from '../lib/duplicateEngine';
import { DraggablePillSwitcher, PillSwitcherItem } from './DraggablePillSwitcher';

interface MetricsDashboardProps {
  stats: UserStatistics;
  questions: Question[];
  srsItems: Record<number, SRSItem>;
  answers: Record<number, UserAnswerRecord[]>;
}

type SubjectSortMode = 'lowest' | 'highest' | 'most_practiced';
type MasteryTierId = 'mestre' | 'especialista' | 'praticante' | 'aprendiz' | 'novato';

interface MasteryTierSummary {
  id: MasteryTierId;
  label: string;
  rangeLabel: string;
  count: number;
  pct: number;
  segmentBgClass: string;
  dotBgClass: string;
  countTextClass: string;
}

interface SubjectMetricRow {
  subject: string;
  totalInBank: number;
  answered: number;
  correct: number;
  accuracy: number;
}

const WATERMARK_WRAPPER =
  'absolute right-0 bottom-[22%] translate-x-[14%] w-[44%] h-[44%] flex items-center justify-center pointer-events-none select-none z-0 text-accent opacity-[0.16]';
const WATERMARK_ICON = 'w-[88%] h-[88%] stroke-[1.5]';

export const MetricsDashboard: React.FC<MetricsDashboardProps> = ({
  stats,
  questions,
  srsItems,
  answers,
}) => {
  const [hoveredMasteryId, setHoveredMasteryId] = useState<MasteryTierId | null>(null);
  const [subjectSort, setSubjectSort] = useState<SubjectSortMode>('lowest');
  const prefersReducedMotion = Boolean(useReducedMotion());

  const uniqueQuestions = useMemo(() => deduplicateQuestions(questions), [questions]);

  const totalAnswered = stats?.total_answered || 0;
  const totalCorrect = stats?.total_correct || 0;
  const streakDays =
    typeof stats?.streak_days === 'number' && stats.streak_days >= 0 ? stats.streak_days : 0;
  const accuracy =
    totalAnswered > 0 ? Math.round((totalCorrect / totalAnswered) * 100) : 0;

  const totalXP = stats?.xp_points || 0;
  const currentLevel = Math.floor(totalXP / 100) + 1;
  const levelTitle =
    currentLevel >= 10
      ? 'Especialista'
      : currentLevel >= 5
      ? 'Avançado'
      : 'Iniciante';

  const simuladosCount = useMemo(
    () => LocalStorageManager.getSimulados().length,
    [stats]
  );

  const { masteryTiers, evaluatedCount } = useMemo(() => {
    let novato = 0;
    let aprendiz = 0;
    let praticante = 0;
    let especialista = 0;
    let mestre = 0;

    for (const q of uniqueQuestions) {
      const srs = srsItems[q.sequence_id];
      const pct = getMasteryPercentage(srs);
      if (pct === 0) novato++;
      else if (pct < 35) aprendiz++;
      else if (pct < 70) praticante++;
      else if (pct < 95) especialista++;
      else mestre++;
    }

    const total = Math.max(1, uniqueQuestions.length);
    const toPct = (count: number) => Math.round((count / total) * 100);

    const tiers: MasteryTierSummary[] = [
      {
        id: 'mestre',
        label: 'Mestre',
        rangeLabel: '> 95%',
        count: mestre,
        pct: toPct(mestre),
        segmentBgClass: 'bg-accent',
        dotBgClass: 'bg-accent',
        countTextClass: 'text-accent',
      },
      {
        id: 'especialista',
        label: 'Especialista',
        rangeLabel: '70%-94%',
        count: especialista,
        pct: toPct(especialista),
        segmentBgClass: 'bg-success',
        dotBgClass: 'bg-success',
        countTextClass: 'text-success',
      },
      {
        id: 'praticante',
        label: 'Praticante',
        rangeLabel: '35%-69%',
        count: praticante,
        pct: toPct(praticante),
        segmentBgClass: 'bg-accent/55',
        dotBgClass: 'bg-accent/60',
        countTextClass: 'text-primary',
      },
      {
        id: 'aprendiz',
        label: 'Aprendiz',
        rangeLabel: '1%-34%',
        count: aprendiz,
        pct: toPct(aprendiz),
        segmentBgClass: 'bg-warning',
        dotBgClass: 'bg-warning',
        countTextClass: 'text-warning',
      },
      {
        id: 'novato',
        label: 'Novato',
        rangeLabel: 'Não vista',
        count: novato,
        pct: toPct(novato),
        segmentBgClass: 'bg-border',
        dotBgClass: 'bg-muted/50',
        countTextClass: 'text-muted',
      },
    ];

    return {
      masteryTiers: tiers,
      evaluatedCount: uniqueQuestions.length - novato,
    };
  }, [uniqueQuestions, srsItems]);

  const subjectRows = useMemo<SubjectMetricRow[]>(() => {
    const grouped = new Map<string, Question[]>();
    for (const q of uniqueQuestions) {
      const subject = q.metadata.subject || 'Sem disciplina';
      const list = grouped.get(subject);
      if (list) {
        list.push(q);
      } else {
        grouped.set(subject, [q]);
      }
    }

    const rows: SubjectMetricRow[] = [];
    for (const [subject, subjectQuestions] of grouped.entries()) {
      let answered = 0;
      let correct = 0;
      for (const q of subjectQuestions) {
        const hist = answers[q.sequence_id];
        if (hist && hist.length > 0) {
          answered++;
          if (hist[hist.length - 1].is_correct) correct++;
        }
      }
      const rowAccuracy = answered > 0 ? Math.round((correct / answered) * 100) : 0;
      rows.push({
        subject,
        totalInBank: subjectQuestions.length,
        answered,
        correct,
        accuracy: rowAccuracy,
      });
    }

    rows.sort((a, b) => {
      if (subjectSort === 'lowest') {
        if (a.answered === 0 && b.answered > 0) return 1;
        if (b.answered === 0 && a.answered > 0) return -1;
        if (a.accuracy !== b.accuracy) return a.accuracy - b.accuracy;
        return b.answered - a.answered || a.subject.localeCompare(b.subject, 'pt-BR', { sensitivity: 'base' });
      }
      if (subjectSort === 'highest') {
        if (a.answered === 0 && b.answered > 0) return 1;
        if (b.answered === 0 && a.answered > 0) return -1;
        if (a.accuracy !== b.accuracy) return b.accuracy - a.accuracy;
        return b.answered - a.answered || a.subject.localeCompare(b.subject, 'pt-BR', { sensitivity: 'base' });
      }
      if (a.answered !== b.answered) return b.answered - a.answered;
      return b.accuracy - a.accuracy || a.subject.localeCompare(b.subject, 'pt-BR', { sensitivity: 'base' });
    });

    return rows;
  }, [uniqueQuestions, answers, subjectSort]);

  const totalQuestionsCount = Math.max(1, uniqueQuestions.length);

  return (
    <div className="max-w-4xl mx-auto space-y-5 py-2">
      {/* Top Headline */}
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-primary theme-text-primary flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-accent" aria-hidden="true" />
          <span>Sua Evolução</span>
        </h2>
      </div>

      {/* 4 Core Summary Cards com marca d'agua refinada na metade inferior-direita */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4 w-full">
        {/* 1. Taxa de Acerto */}
        <div className="relative overflow-hidden aspect-square flex flex-col justify-between theme-card rounded-card p-4 sm:p-5 shadow-xs">
          <div className={WATERMARK_WRAPPER} aria-hidden="true">
            <TrendingUp className={WATERMARK_ICON} />
          </div>
          <div className="relative z-10">
            <span className="text-xs sm:text-sm font-semibold text-secondary theme-text-secondary">
              Taxa de Acerto
            </span>
          </div>
          <div className="relative z-10">
            <div className="text-2xl sm:text-3xl md:text-2xl lg:text-3xl xl:text-4xl font-extrabold text-primary theme-text-primary tracking-tight tabular-nums">
              {accuracy}%
            </div>
            <div className="text-[11px] sm:text-xs text-muted theme-text-muted mt-0.5 sm:mt-1 font-medium truncate tabular-nums">
              {totalCorrect} acertos de {totalAnswered}
            </div>
          </div>
        </div>

        {/* 2. Ofensiva Atual */}
        <div className="relative overflow-hidden aspect-square flex flex-col justify-between theme-card rounded-card p-4 sm:p-5 shadow-xs">
          <div className={WATERMARK_WRAPPER} aria-hidden="true">
            <Flame className={WATERMARK_ICON} />
          </div>
          <div className="relative z-10">
            <span className="text-xs sm:text-sm font-semibold text-secondary theme-text-secondary">
              Ofensiva Atual
            </span>
          </div>
          <div className="relative z-10">
            <div className="text-2xl sm:text-3xl md:text-2xl lg:text-3xl xl:text-4xl font-extrabold text-primary theme-text-primary tracking-tight tabular-nums">
              {streakDays === 1 ? '1 dia' : `${streakDays} dias`}
            </div>
            <div className="text-[11px] sm:text-xs text-muted theme-text-muted mt-0.5 sm:mt-1 font-medium truncate">
              {streakDays > 0 ? 'Dias seguidos de estudo' : 'Resolva hoje para iniciar'}
            </div>
          </div>
        </div>

        {/* 3. XP Acumulado */}
        <div className="relative overflow-hidden aspect-square flex flex-col justify-between theme-card rounded-card p-4 sm:p-5 shadow-xs">
          <div className={WATERMARK_WRAPPER} aria-hidden="true">
            <Medal className={WATERMARK_ICON} />
          </div>
          <div className="relative z-10">
            <span className="text-xs sm:text-sm font-semibold text-secondary theme-text-secondary">
              XP Acumulado
            </span>
          </div>
          <div className="relative z-10">
            <div className="text-2xl sm:text-3xl md:text-2xl lg:text-3xl xl:text-4xl font-extrabold xp-badge-text tracking-tight tabular-nums">
              {totalXP} XP
            </div>
            <div className="text-[11px] sm:text-xs text-muted theme-text-muted mt-0.5 sm:mt-1 font-medium truncate tabular-nums">
              Nível {currentLevel} ({levelTitle})
            </div>
          </div>
        </div>

        {/* 4. Simulados Feitos */}
        <div className="relative overflow-hidden aspect-square flex flex-col justify-between theme-card rounded-card p-4 sm:p-5 shadow-xs">
          <div className={WATERMARK_WRAPPER} aria-hidden="true">
            <ClipboardCheck className={WATERMARK_ICON} />
          </div>
          <div className="relative z-10">
            <span className="text-xs sm:text-sm font-semibold text-secondary theme-text-secondary">
              Simulados Feitos
            </span>
          </div>
          <div className="relative z-10">
            <div className="text-2xl sm:text-3xl md:text-2xl lg:text-3xl xl:text-4xl font-extrabold text-accent tracking-tight tabular-nums">
              {simuladosCount}
            </div>
            <div className="text-[11px] sm:text-xs text-muted theme-text-muted mt-0.5 sm:mt-1 font-medium truncate">
              Testes sob pressão
            </div>
          </div>
        </div>
      </div>

      {/* Content Mastery Distribution — Barra Espectral Segmentada + Lista Estruturada */}
      <div className="theme-card rounded-card p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold text-sm text-primary theme-text-primary">
            Nível de Domínio e Retenção do Conteúdo
          </h3>
          <span className="text-xs text-muted theme-text-muted font-medium tabular-nums">
            {evaluatedCount} de {uniqueQuestions.length} avaliadas
          </span>
        </div>

        {/* Single Horizontal Segmented Spectral Bar */}
        <div
          className="h-3 w-full rounded-pill bg-surface-subtle overflow-hidden flex items-stretch"
          role="img"
          aria-label={`Distribuição de domínio: ${masteryTiers
            .map((t) => `${t.label} ${t.count} (${t.pct}%)`)
            .join(', ')}`}
        >
          {masteryTiers.map((tier, idx) => {
            if (tier.count === 0) return null;
            const widthPct = (tier.count / totalQuestionsCount) * 100;
            const isDimmed =
              hoveredMasteryId !== null && hoveredMasteryId !== tier.id;
            const isHighlighted = hoveredMasteryId === tier.id;
            const hasPrevVisible = masteryTiers
              .slice(0, idx)
              .some((prev) => prev.count > 0);

            return (
              <div
                key={tier.id}
                onMouseEnter={() => setHoveredMasteryId(tier.id)}
                onMouseLeave={() => setHoveredMasteryId(null)}
                style={{
                  width: `${widthPct}%`,
                  borderLeft: hasPrevVisible
                    ? '1px solid var(--theme-surface)'
                    : undefined,
                }}
                className={`h-full transition-opacity duration-150 ${tier.segmentBgClass} ${
                  isDimmed ? 'opacity-30' : isHighlighted ? 'opacity-100' : 'opacity-95'
                }`}
                title={`${tier.label} (${tier.rangeLabel}): ${tier.count} questões (${tier.pct}%)`}
              />
            );
          })}
        </div>

        {/* Structured 5-Level Mastery List */}
        <div className="divide-y divide-border/45">
          {masteryTiers.map((tier) => {
            const isHovered = hoveredMasteryId === tier.id;
            return (
              <div
                key={tier.id}
                onMouseEnter={() => setHoveredMasteryId(tier.id)}
                onMouseLeave={() => setHoveredMasteryId(null)}
                className={`py-2.5 px-2 -mx-2 rounded-control flex items-center justify-between gap-3 text-xs transition-colors ${
                  isHovered ? 'bg-surface-subtle/80' : ''
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    aria-hidden="true"
                    className={`w-2.5 h-2.5 rounded-pill shrink-0 ${tier.dotBgClass}`}
                  />
                  <span className="font-medium text-primary theme-text-primary truncate">
                    {tier.label}
                  </span>
                  <span className="px-1.5 py-0.5 text-[11px] rounded-control bg-surface-subtle text-muted border border-border/60 shrink-0 tabular-nums">
                    {tier.rangeLabel}
                  </span>
                </div>

                <div className="flex items-center gap-3 shrink-0 tabular-nums">
                  <span className={`font-semibold ${tier.countTextClass}`}>
                    {tier.count}{' '}
                    <span className="font-normal text-muted">
                      {tier.count === 1 ? 'questão' : 'questões'}
                    </span>
                  </span>
                  <span className="w-9 text-right text-muted font-medium">
                    {tier.pct}%
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Subject Performance Matrix */}
      <div className="theme-card rounded-card p-5 space-y-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <h3 className="font-semibold text-sm text-primary theme-text-primary">
            Aproveitamento por Disciplina
          </h3>

          <DraggablePillSwitcher<SubjectSortMode>
            items={
              [
                {
                  id: 'lowest',
                  label: 'Menor aproveitamento',
                  renderContent: () => <span>Menor aproveitamento</span>,
                },
                {
                  id: 'highest',
                  label: 'Maior aproveitamento',
                  renderContent: () => <span>Maior aproveitamento</span>,
                },
                {
                  id: 'most_practiced',
                  label: 'Mais praticadas',
                  renderContent: () => <span>Mais praticadas</span>,
                },
              ] satisfies PillSwitcherItem<SubjectSortMode>[]
            }
            activeId={subjectSort}
            onSelect={(nextSort) => setSubjectSort(nextSort)}
            dragThreshold={4}
            role="group"
            ariaLabel="Ordenar disciplinas"
            containerClassName="relative inline-flex items-center gap-0.5 p-0.5 rounded-control bg-surface-subtle border border-border/60 select-none touch-none self-start sm:self-auto max-w-full overflow-x-auto"
            indicatorClassName="absolute rounded-control bg-surface shadow-2xs border border-border/60 pointer-events-none"
            buttonClassName={(isActive) =>
              `relative z-10 px-2.5 py-1 text-[11px] rounded-control transition-colors cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'text-primary font-semibold'
                  : 'text-secondary hover:text-primary font-medium'
              }`
            }
          />
        </div>

        <div className="divide-y divide-border/45">
          {subjectRows.map((row) => {
            const hasAttempts = row.answered > 0;
            const semanticTextClass = !hasAttempts
              ? 'text-muted'
              : row.accuracy >= 70
              ? 'text-success'
              : row.accuracy >= 45
              ? 'text-warning'
              : 'text-danger';
            const semanticBarClass = !hasAttempts
              ? 'bg-border'
              : row.accuracy >= 70
              ? 'bg-success'
              : row.accuracy >= 45
              ? 'bg-warning'
              : 'bg-danger';

            return (
              <motion.div
                key={row.subject}
                layout={prefersReducedMotion ? false : 'position'}
                transition={
                  prefersReducedMotion
                    ? { duration: 0 }
                    : { type: 'spring', stiffness: 420, damping: 34, mass: 0.85 }
                }
                className="py-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0 flex items-baseline gap-2">
                    <span
                      className="font-medium text-primary theme-text-primary min-w-0 truncate"
                      title={row.subject}
                    >
                      {row.subject}
                    </span>
                    <span className="text-[11px] text-muted shrink-0 tabular-nums hidden sm:inline">
                      {row.totalInBank} no banco
                    </span>
                  </div>

                  <div className="flex items-center gap-3 shrink-0 tabular-nums">
                    <span className={`font-bold ${semanticTextClass}`}>
                      {hasAttempts ? `${row.accuracy}%` : '-'}
                    </span>
                    <span className="text-[11px] text-muted w-14 text-right">
                      {row.correct}/{row.answered}
                    </span>
                  </div>
                </div>

                {/* Precision Bar with 70% Target Vertical Marker */}
                <div className="relative h-2 w-full rounded-pill bg-surface-subtle">
                  <div className="h-full w-full rounded-pill overflow-hidden">
                    <div
                      className={`h-full rounded-pill transition-all duration-300 ${semanticBarClass}`}
                      style={{ width: `${hasAttempts ? row.accuracy : 0}%` }}
                    />
                  </div>
                  <span
                    aria-hidden="true"
                    title="Meta de 70%"
                    className="absolute top-[-2px] bottom-[-2px] left-[70%] w-px bg-primary/35 pointer-events-none"
                  />
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
