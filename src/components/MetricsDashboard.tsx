import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { UserStatistics, SRSItem, Question, UserAnswerRecord } from '../types/question';
import { 
  BarChart3, 
  Flame, 
  Medal, 
  ClipboardCheck, 
  TrendingUp, 
  RotateCcw,
  AlertTriangle,
  X
} from 'lucide-react';
import { getMasteryPercentage } from '../lib/srsEngine';
import { LocalStorageManager } from '../lib/storage';
import { deduplicateQuestions } from '../lib/duplicateEngine';

interface MetricsDashboardProps {
  stats: UserStatistics;
  questions: Question[];
  srsItems: Record<number, SRSItem>;
  answers: Record<number, UserAnswerRecord[]>;
  onResetProgress: () => void;
}

const WATERMARK_WRAPPER = "absolute right-0 bottom-0 w-1/2 h-1/2 flex items-center justify-center pointer-events-none select-none z-0 text-accent opacity-20";
const WATERMARK_ICON = "w-[90%] h-[90%] stroke-[1.5]";

export const MetricsDashboard: React.FC<MetricsDashboardProps> = ({
  stats,
  questions,
  srsItems,
  answers,
  onResetProgress,
}) => {
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const uniqueQuestions = useMemo(() => deduplicateQuestions(questions), [questions]);

  const totalAnswered = stats?.total_answered || 0;
  const totalCorrect = stats?.total_correct || 0;
  const accuracy = totalAnswered > 0 
    ? Math.round((totalCorrect / totalAnswered) * 100) 
    : 0;

  const totalXP = stats?.xp_points || 0;
  const currentLevel = Math.floor(totalXP / 100) + 1;
  const levelTitle = currentLevel >= 10 ? 'Especialista' : currentLevel >= 5 ? 'Avançado' : 'Iniciante';
  
  const simuladosCount = LocalStorageManager.getSimulados().length;

  let novatoCount = 0;
  let aprendizCount = 0;
  let praticanteCount = 0;
  let especialistaCount = 0;
  let mestreCount = 0;

  for (const q of uniqueQuestions) {
    const srs = srsItems[q.sequence_id];
    const pct = getMasteryPercentage(srs);
    if (pct === 0) novatoCount++;
    else if (pct < 35) aprendizCount++;
    else if (pct < 70) praticanteCount++;
    else if (pct < 95) especialistaCount++;
    else mestreCount++;
  }

  const subjectList = Array.from(new Set(uniqueQuestions.map(q => q.metadata.subject))) as string[];
  subjectList.sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));

  const totalQuestionsCount = Math.max(1, uniqueQuestions.length);

  return (
    <div className="max-w-4xl mx-auto space-y-5 py-2">
      {/* Top Headline */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-primary theme-text-primary flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-accent" />
            <span>Sua Evolução</span>
          </h2>
        </div>

        <button
          id="zerar-progresso-btn"
          onClick={() => setShowResetConfirm(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-danger hover:bg-danger-bg rounded-lg border border-danger-border transition-colors self-start sm:self-center font-medium cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Zerar Progresso</span>
        </button>
      </div>

      {/* In-app Confirmation Modal for Resetting Progress (Mounted directly on body to avoid carousel transform containment) */}
      {showResetConfirm && typeof document !== 'undefined' && createPortal(
        <div
          id="reset-progress-modal"
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4 theme-backdrop-vignette"
          onClick={() => setShowResetConfirm(false)}
        >
          <div
            className="w-full max-w-md theme-card border border-border rounded-2xl p-6 shadow-2xl space-y-4 theme-modal-enter"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-danger-bg text-danger flex items-center justify-center shrink-0 border border-danger-border">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-primary theme-text-primary">
                  Zerar todo o progresso e histórico?
                </h3>
                <p className="text-xs text-secondary theme-text-secondary leading-relaxed">
                  Esta ação apagará todas as suas estatísticas, histórico de respostas e anotações do caderno de erros. Seus bancos de questões instalados continuarão intactos.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-border">
              <button
                type="button"
                id="cancel-reset-progress-btn"
                onClick={() => setShowResetConfirm(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-secondary theme-text-secondary hover:bg-surface-hover rounded-lg transition-colors cursor-pointer"
              >
                Cancelar
              </button>

              <button
                type="button"
                id="confirm-reset-progress-btn"
                onClick={() => {
                  onResetProgress();
                  setShowResetConfirm(false);
                }}
                className="px-4 py-1.5 text-xs font-medium text-danger-contrast bg-danger hover:opacity-90 rounded-lg transition-colors shadow-xs cursor-pointer flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Sim, Zerar Tudo</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 4 Core Summary Cards com centralização matemática no 4º quadrante e preenchimento de 90% */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4 w-full">
        {/* 1. Taxa de Acerto */}
        <div className="relative overflow-hidden aspect-square flex flex-col justify-between theme-card border border-border rounded-2xl p-4 sm:p-5 shadow-xs">
          <div className={WATERMARK_WRAPPER}>
            <TrendingUp className={WATERMARK_ICON} />
          </div>
          <div className="relative z-10">
            <span className="text-xs sm:text-sm font-semibold text-secondary theme-text-secondary">
              Taxa de Acerto
            </span>
          </div>
          <div className="relative z-10">
            <div className="text-2xl sm:text-3xl md:text-2xl lg:text-3xl xl:text-4xl font-extrabold text-primary theme-text-primary tracking-tight">
              {accuracy}%
            </div>
            <div className="text-[11px] sm:text-xs text-muted theme-text-muted mt-0.5 sm:mt-1 font-medium truncate">
              {totalCorrect} acertos de {totalAnswered}
            </div>
          </div>
        </div>

        {/* 2. Ofensiva Atual */}
        <div className="relative overflow-hidden aspect-square flex flex-col justify-between theme-card border border-border rounded-2xl p-4 sm:p-5 shadow-xs">
          <div className={WATERMARK_WRAPPER}>
            <Flame className={WATERMARK_ICON} />
          </div>
          <div className="relative z-10">
            <span className="text-xs sm:text-sm font-semibold text-secondary theme-text-secondary">
              Ofensiva Atual
            </span>
          </div>
          <div className="relative z-10">
            <div className="text-2xl sm:text-3xl md:text-2xl lg:text-3xl xl:text-4xl font-extrabold text-primary theme-text-primary tracking-tight">
              {(stats?.streak_days ?? 1) === 1 ? '1 dia' : `${stats?.streak_days ?? 1} dias`}
            </div>
            <div className="text-[11px] sm:text-xs text-muted theme-text-muted mt-0.5 sm:mt-1 font-medium truncate">
              Recorde: {(stats?.streak_days ?? 1) === 1 ? '1 dia' : `${stats?.streak_days ?? 1} dias`}
            </div>
          </div>
        </div>

        {/* 3. XP Acumulado */}
        <div className="relative overflow-hidden aspect-square flex flex-col justify-between theme-card border border-border rounded-2xl p-4 sm:p-5 shadow-xs">
          <div className={WATERMARK_WRAPPER}>
            <Medal className={WATERMARK_ICON} />
          </div>
          <div className="relative z-10">
            <span className="text-xs sm:text-sm font-semibold text-secondary theme-text-secondary">
              XP Acumulado
            </span>
          </div>
          <div className="relative z-10">
            <div className="text-2xl sm:text-3xl md:text-2xl lg:text-3xl xl:text-4xl font-extrabold xp-badge-text tracking-tight">
              {totalXP} XP
            </div>
            <div className="text-[11px] sm:text-xs text-muted theme-text-muted mt-0.5 sm:mt-1 font-medium truncate">
              Nível {currentLevel} ({levelTitle})
            </div>
          </div>
        </div>

        {/* 4. Simulados Feitos */}
        <div className="relative overflow-hidden aspect-square flex flex-col justify-between theme-card border border-border rounded-2xl p-4 sm:p-5 shadow-xs">
          <div className={WATERMARK_WRAPPER}>
            <ClipboardCheck className={WATERMARK_ICON} />
          </div>
          <div className="relative z-10">
            <span className="text-xs sm:text-sm font-semibold text-secondary theme-text-secondary">
              Simulados Feitos
            </span>
          </div>
          <div className="relative z-10">
            <div className="text-2xl sm:text-3xl md:text-2xl lg:text-3xl xl:text-4xl font-extrabold text-accent tracking-tight">
              {simuladosCount}
            </div>
            <div className="text-[11px] sm:text-xs text-muted theme-text-muted mt-0.5 sm:mt-1 font-medium truncate">
              Testes sob pressão
            </div>
          </div>
        </div>
      </div>

      {/* Content Mastery Distribution */}
      <div className="theme-card border border-border rounded-2xl p-5 space-y-4 shadow-xs">
        <h3 className="font-semibold text-sm text-primary theme-text-primary">
          Nível de Domínio e Retenção do Conteúdo
        </h3>

        <div className="space-y-2.5">
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-secondary theme-text-secondary">Mestre (&gt; 95% retenção)</span>
              <span className="font-semibold text-accent">{mestreCount} questões</span>
            </div>
            <div className="h-1.5 bg-surface-subtle border border-border rounded-full overflow-hidden">
              <div className="h-full bg-accent rounded-full" style={{ width: `${(mestreCount / totalQuestionsCount) * 100}%` }} />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-secondary theme-text-secondary">Especialista (70% - 94%)</span>
              <span className="font-semibold text-success">{especialistaCount} questões</span>
            </div>
            <div className="h-1.5 bg-surface-subtle border border-border rounded-full overflow-hidden">
              <div className="h-full bg-success rounded-full" style={{ width: `${(especialistaCount / totalQuestionsCount) * 100}%` }} />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-secondary theme-text-secondary">Praticante (35% - 69%)</span>
              <span className="font-semibold text-accent">{praticanteCount} questões</span>
            </div>
            <div className="h-1.5 bg-surface-subtle border border-border rounded-full overflow-hidden">
              <div className="h-full bg-accent rounded-full" style={{ width: `${(praticanteCount / totalQuestionsCount) * 100}%` }} />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-secondary theme-text-secondary">Aprendiz (1% - 34%)</span>
              <span className="font-semibold text-warning">{aprendizCount} questões</span>
            </div>
            <div className="h-1.5 bg-surface-subtle border border-border rounded-full overflow-hidden">
              <div className="h-full bg-warning rounded-full" style={{ width: `${(aprendizCount / totalQuestionsCount) * 100}%` }} />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-secondary theme-text-secondary">Não Estudado (0%)</span>
              <span className="font-semibold text-muted">{novatoCount} questões</span>
            </div>
            <div className="h-1.5 bg-surface-subtle border border-border rounded-full overflow-hidden">
              <div className="h-full bg-muted rounded-full" style={{ width: `${(novatoCount / totalQuestionsCount) * 100}%` }} />
            </div>
          </div>
        </div>
      </div>

      {/* Subject Breakdown Table */}
      <div className="theme-card border border-border rounded-2xl p-5 space-y-3 shadow-xs">
        <h3 className="font-semibold text-sm text-primary theme-text-primary">
          Aproveitamento por Disciplina
        </h3>

        <div className="divide-y divide-border">
          {subjectList.map((subject) => {
            const subjectQuestions = questions.filter(q => q.metadata.subject === subject);
            let answered = 0;
            let correct = 0;
            for (const q of subjectQuestions) {
              const hist = answers[q.sequence_id];
              if (hist && hist.length > 0) {
                answered++;
                if (hist[hist.length - 1].is_correct) correct++;
              }
            }

            const pct = answered > 0 ? Math.round((correct / answered) * 100) : 0;

            return (
              <div key={subject} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <div className="font-medium text-primary theme-text-primary">{subject}</div>
                  <div className="text-[11px] text-muted">
                    {subjectQuestions.length} questões no banco • {answered} resolvidas
                  </div>
                </div>

                <div className="text-right">
                  <div className="font-mono font-semibold text-primary theme-text-primary">
                    {pct}% acerto
                  </div>
                  <div className="text-[11px] text-muted">
                    {correct}/{answered} itens
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
