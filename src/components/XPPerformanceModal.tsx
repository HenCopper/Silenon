import React, { useMemo } from 'react';
import { X, Flame, Award, Target, CheckCircle2, XCircle, TrendingUp, BookOpen } from 'lucide-react';
import { UserStatistics } from '../types/question';

interface XPPerformanceModalProps {
  isOpen: boolean;
  onClose: () => void;
  stats: UserStatistics;
  onUpdateGoal: (newGoal: number) => void;
}

export const XPPerformanceModal: React.FC<XPPerformanceModalProps> = ({
  isOpen,
  onClose,
  stats,
  onUpdateGoal,
}) => {
  const effectiveGoal = stats.daily_goal_xp > 0 ? stats.daily_goal_xp : 50;
  const currentTodayXP = stats.today_xp || 0;
  const goalPercent = Math.min(100, Math.round((currentTodayXP / effectiveGoal) * 100));
  
  const accuracyRate = stats.total_answered > 0 
    ? Math.round((stats.total_correct / stats.total_answered) * 100) 
    : 0;

  const goalOptions = [20, 50, 100, 150];

  const sortedSubjects = useMemo(() => {
    const entries = Object.entries(stats.subject_stats || {}) as [
      string,
      { total: number; correct: number },
    ][];
    return entries.sort((a, b) => {
      if (b[1].total !== a[1].total) return b[1].total - a[1].total;
      return a[0].localeCompare(b[0], 'pt-BR');
    });
  }, [stats.subject_stats]);

  // Close on Escape key
  React.useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center p-4 theme-backdrop-vignette"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div 
        role="dialog"
        aria-modal="true"
        aria-labelledby="xp-modal-title"
        className="theme-modal theme-modal-enter relative w-full max-w-lg rounded-modal shadow-xl overflow-hidden flex flex-col max-h-[90dvh]"
      >
        {/* Header */}
        <div className="relative z-10 flex items-center justify-between gap-2 px-5 py-4 bg-surface shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-control bg-accent-subtle text-accent flex items-center justify-center shrink-0">
              <Award className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id="xp-modal-title" className="text-base font-bold text-primary theme-text-primary leading-tight">
                Painel de Desempenho e Metas
              </h2>
              <p className="text-xs text-muted">Acompanhe seu progresso e ritmo de estudos</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer shrink-0"
            aria-label="Fechar painel"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
          <div
            aria-hidden="true"
            className="absolute top-full inset-x-0 h-6 pointer-events-none"
            style={{
              background:
                'linear-gradient(to bottom, var(--theme-surface) 0%, transparent 100%)',
            }}
          />
        </div>

        {/* Scrollable Content */}
        <div className="px-5 py-5 space-y-5 overflow-y-auto">
          {/* Daily Goal Card */}
          <div className="p-4 rounded-card border border-border theme-card bg-surface-subtle space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-secondary theme-text-secondary">
                <Target className="w-4 h-4 text-accent" aria-hidden="true" />
                <span>Meta Diária de XP</span>
              </div>
              <span className="text-xs font-semibold px-2.5 py-0.5 rounded-pill bg-accent-subtle text-accent inline-flex items-center gap-1">
                {goalPercent >= 100
                  ? `Meta concluída · ${currentTodayXP}/${effectiveGoal} XP`
                  : `${currentTodayXP} / ${effectiveGoal} XP`}
              </span>
            </div>

            {/* Progress Bar */}
            <div
              role="progressbar"
              aria-valuenow={goalPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Progresso da meta diária de XP"
              className="relative w-full h-3 rounded-pill bg-border overflow-hidden"
            >
              <div 
                className="h-full bg-accent rounded-pill transition-all duration-500 ease-out"
                style={{ width: `${goalPercent}%` }}
              />
            </div>

            {/* Goal Preset Selector */}
            <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-muted">Ajustar meta:</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {goalOptions.map((goal) => (
                  <button
                    key={goal}
                    type="button"
                    aria-pressed={effectiveGoal === goal}
                    onClick={() => onUpdateGoal(goal)}
                    className={`min-h-[36px] px-2.5 py-1 text-xs font-semibold rounded-control border transition-all cursor-pointer ${
                      effectiveGoal === goal
                        ? 'bg-accent text-accent-contrast border-accent shadow-xs'
                        : 'bg-surface text-secondary border-border hover:bg-surface-hover'
                    }`}
                  >
                    {goal} XP
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Quick Metrics Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {/* Streak */}
            <div className="p-3 rounded-card border border-border bg-surface flex flex-col items-center justify-center text-center">
              <div className="flex items-center gap-1 text-warning mb-1">
                <Flame className="w-4 h-4 fill-warning text-warning" aria-hidden="true" />
                <span className="text-lg font-bold font-mono">{stats.streak_days}d</span>
              </div>
              <span className="text-[11px] text-muted">Ofensiva</span>
            </div>

            {/* Total XP */}
            <div className="p-3 rounded-card border border-border bg-surface flex flex-col items-center justify-center text-center">
              <div className="flex items-center gap-1 text-accent mb-1">
                <Award className="w-4 h-4" aria-hidden="true" />
                <span className="text-lg font-bold font-mono">{stats.xp_points}</span>
              </div>
              <span className="text-[11px] text-muted">XP Total</span>
            </div>

            {/* Accuracy Rate */}
            <div className="p-3 rounded-card border border-border bg-surface flex flex-col items-center justify-center text-center">
              <div className="flex items-center gap-1 text-success mb-1">
                <TrendingUp className="w-4 h-4" aria-hidden="true" />
                <span className="text-lg font-bold font-mono">{accuracyRate}%</span>
              </div>
              <span className="text-[11px] text-muted">Aproveitamento</span>
            </div>

            {/* Total Answered */}
            <div className="p-3 rounded-card border border-border bg-surface flex flex-col items-center justify-center text-center">
              <div className="flex items-center gap-1 text-secondary theme-text-secondary mb-1">
                <CheckCircle2 className="w-4 h-4 text-secondary" aria-hidden="true" />
                <span className="text-lg font-bold font-mono">{stats.total_answered}</span>
              </div>
              <span className="text-[11px] text-muted">Respondidas</span>
            </div>
          </div>

          {/* Total Breakdown: Right vs Wrong */}
          <div className="p-3.5 rounded-card border border-border bg-surface space-y-2">
            <div className="flex items-center justify-between text-xs text-secondary theme-text-secondary">
              <span className="flex items-center gap-1.5 text-success font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                {stats.total_correct} Acertos
              </span>
              <span className="flex items-center gap-1.5 text-danger font-medium">
                <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                {stats.total_wrong} Erros
              </span>
            </div>
            <div className="w-full h-2 rounded-pill bg-danger/20 overflow-hidden flex">
              <div 
                className="h-full bg-success transition-all duration-300"
                style={{ width: `${stats.total_answered > 0 ? (stats.total_correct / stats.total_answered) * 100 : 0}%` }}
              />
            </div>
          </div>

          {/* Subject Breakdown */}
          {sortedSubjects.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-secondary theme-text-secondary">
                <BookOpen className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                <span>Rendimento por Disciplina</span>
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {sortedSubjects.map(([subj, subStat]) => {
                  const rate = subStat.total > 0 ? Math.round((subStat.correct / subStat.total) * 100) : 0;
                  return (
                    <div key={subj} className="p-2.5 rounded-control border border-border bg-surface text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-primary theme-text-primary truncate min-w-0 flex-1">
                          {subj}
                        </span>
                        <span className="font-mono text-muted text-[11px] shrink-0">
                          {subStat.correct}/{subStat.total} ({rate}%)
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-pill bg-border overflow-hidden">
                        <div 
                          className="h-full bg-accent rounded-pill"
                          style={{ width: `${rate}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="relative z-10 p-3 bg-surface flex justify-end shrink-0">
          <div
            aria-hidden="true"
            className="absolute bottom-full inset-x-0 h-6 pointer-events-none"
            style={{
              background:
                'linear-gradient(to top, var(--theme-surface) 0%, transparent 100%)',
            }}
          />
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] px-4 py-1.5 bg-accent text-accent-contrast rounded-control text-xs font-semibold hover:bg-accent-hover transition-colors cursor-pointer"
          >
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
};
