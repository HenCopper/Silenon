import React from 'react';
import {
  Activity,
  CheckCircle2,
  Loader2,
  ScanSearch,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { CURATED_LOADING_TIPS } from '../../data/loadingTips';
import { formatRelativeTime, LearningDiagnosisResult } from '../../lib/aiOrchestrator';

interface StriveDiagnosisTabProps {
  isGeneratingDiagnosis: boolean;
  liveStatusWithModel: string | null;
  loadingTipIdx: number;
  diagnosis: LearningDiagnosisResult | null;
  onGoToImprove: () => void;
}

export const StriveDiagnosisTab: React.FC<StriveDiagnosisTabProps> = ({
  isGeneratingDiagnosis,
  liveStatusWithModel,
  loadingTipIdx,
  diagnosis,
  onGoToImprove,
}) => {
  return (
    <div className="flex-1 overflow-y-auto" style={{ scrollbarGutter: 'stable' }}>
      <div className="max-w-4xl mx-auto w-full px-4 py-4 sm:py-6 space-y-4">
        {isGeneratingDiagnosis ? (
          <div className="py-12 text-center space-y-4">
            <Loader2 className="w-8 h-8 animate-spin text-accent mx-auto" />
            <p className="text-sm font-semibold text-primary">
              Cruzando suas interações com a matriz do 2º Dia do ENEM...
            </p>
            {liveStatusWithModel && (
              <p className="text-xs font-mono text-accent">{liveStatusWithModel}</p>
            )}
            {CURATED_LOADING_TIPS[loadingTipIdx] && (
              <div className="max-w-md mx-auto p-3.5 rounded-2xl bg-surface border border-border text-xs text-secondary leading-relaxed shadow-2xs">
                <span className="font-semibold text-accent block mb-1">Dica rápida ENEM</span>
                {CURATED_LOADING_TIPS[loadingTipIdx].text}
              </div>
            )}
          </div>
        ) : diagnosis ? (
          <div className="space-y-4">
            <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-border space-y-2 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-w-0 text-[11px] text-muted">
                <span className="font-semibold text-accent uppercase tracking-wider min-w-0">
                  Síntese do Desempenho
                </span>
                <span className="shrink-0">Atualizado {formatRelativeTime(diagnosis.generatedAt)}</span>
              </div>
              <p className="text-xs sm:text-sm text-primary leading-relaxed font-medium">
                {diagnosis.summary}
              </p>
            </div>

            {/* Lista 1: Lista de Prioridades (Dia 2 ENEM) */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-primary">
                <Activity className="w-4 h-4 text-accent" />
                <h3>Lista de Prioridades (Dia 2 ENEM)</h3>
              </div>

              <div className="space-y-2.5">
                {diagnosis.priorityList.map((item, idx) => (
                  <div
                    key={idx}
                    className="p-4 rounded-xl bg-surface border border-border space-y-2 shadow-2xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs sm:text-sm font-bold text-primary">
                        {idx + 1}. {item.topic}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-accent-subtle text-accent border border-border text-[10px] font-semibold">
                        {item.subject}
                      </span>
                    </div>
                    <p className="text-xs text-secondary leading-relaxed">{item.reason}</p>
                    <div className="pt-1 text-[11px] font-medium text-accent flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Ação recomendada: {item.action}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Lista 2: Lista de Reforço */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-primary">
                <ShieldCheck className="w-4 h-4 text-success" />
                <h3>Lista de Reforço</h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {diagnosis.reinforcementList.map((item, idx) => (
                  <div
                    key={idx}
                    className="p-3.5 rounded-xl bg-surface border border-border space-y-1.5 shadow-2xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                      <span className="text-xs font-bold text-primary min-w-0 break-words">{item.topic}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded-lg bg-surface-subtle border border-border text-muted shrink-0">
                        {item.subject}
                      </span>
                    </div>
                    <p className="text-[11px] text-secondary leading-relaxed">{item.tip}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="py-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-accent-subtle border border-border text-accent flex items-center justify-center mx-auto">
              <TrendingUp className="w-6 h-6" />
            </div>
            <div className="space-y-2 max-w-md mx-auto">
              <h3 className="text-sm font-bold text-primary">Nenhum diagnóstico gerado ainda</h3>
              <p className="text-xs text-muted leading-relaxed">
                Acesse a aba <strong>“Melhore meu Aprendizado”</strong> para cruzar suas interações
                no Otto com os assuntos mais recorrentes de Matemática e Ciências da Natureza.
              </p>
              <button
                type="button"
                onClick={onGoToImprove}
                className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl theme-btn-accent text-xs font-semibold cursor-pointer"
              >
                <TrendingUp className="w-3.5 h-3.5" />
                <span>Ir para Melhore meu Aprendizado</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

interface StriveImproveTabProps {
  tokenProgressPercent: number;
  canHighlightLearningImprovement: boolean;
  unanalyzedCount: number;
  isGeneratingDiagnosis: boolean;
  onRunImproveAnalysis: () => void;
}

export const StriveImproveTab: React.FC<StriveImproveTabProps> = ({
  tokenProgressPercent,
  canHighlightLearningImprovement,
  unanalyzedCount,
  isGeneratingDiagnosis,
  onRunImproveAnalysis,
}) => {
  return (
    <div className="flex-1 overflow-y-auto" style={{ scrollbarGutter: 'stable' }}>
      <div className="max-w-4xl mx-auto w-full px-4 py-4 sm:py-6 space-y-4">
        <div className="p-5 sm:p-6 rounded-2xl bg-surface border border-border space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm sm:text-base font-bold text-primary">
                <TrendingUp className="w-4 h-4 text-accent" />
                <span>Melhore meu Aprendizado</span>
                <span className="text-xs font-mono text-muted">
                  ({tokenProgressPercent}% concluído)
                </span>
              </div>
              {canHighlightLearningImprovement ? (
                <p className="text-xs font-semibold text-accent">
                  Você pode ajudar a melhorar o aplicativo por aqui. As respostas ficam melhores e
                  você analisa o seu desempenho
                </p>
              ) : (
                <p className="text-xs text-secondary leading-relaxed">
                  {unanalyzedCount > 0
                    ? `${unanalyzedCount} ${
                        unanalyzedCount === 1
                          ? 'questão com raciocínio pronto'
                          : 'questões com raciocínios prontos'
                      } no Otto para cruzamento com o 2º Dia do ENEM.`
                    : 'Pratique questões com o Otto para alimentar e desbloquear seu diagnóstico de prioridades.'}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={onRunImproveAnalysis}
              disabled={isGeneratingDiagnosis}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer shrink-0 ${
                canHighlightLearningImprovement
                  ? 'theme-btn-accent shadow-xs'
                  : 'bg-accent-subtle text-accent border border-accent-subtle-border hover:opacity-90'
              } disabled:opacity-50`}
            >
              {isGeneratingDiagnosis ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Analisando...</span>
                </>
              ) : (
                <>
                  <ScanSearch className="w-4 h-4" />
                  <span>Analisar Interações do Otto</span>
                </>
              )}
            </button>
          </div>

          {/* Progress Bar based on getAccumulatedTokens() (goal: 2000 tokens) */}
          <div className="space-y-1.5">
            <div className="w-full h-2.5 rounded-full bg-surface-subtle border border-border overflow-hidden">
              <div
                className="h-full bg-accent transition-all duration-300"
                style={{ width: `${tokenProgressPercent}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-muted">
              <span>Progresso de raciocínios coletados pelo Otto</span>
              <span className="font-mono font-semibold text-primary">{tokenProgressPercent}%</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
