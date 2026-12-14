import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { DebugMonitorSnapshot } from '../../lib/debugMonitor';
import { LiveSwitch } from '../ui/LiveSwitch';

export interface DebugHealthTabProps {
  monitorSnap: DebugMonitorSnapshot;
  monitorFpsInBackground: boolean;
  onToggleBackgroundFps: (nextValue: boolean) => void;
}

export const DebugHealthTab: React.FC<DebugHealthTabProps> = ({
  monitorSnap,
  monitorFpsInBackground,
  onToggleBackgroundFps,
}) => {
  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl bg-surface border border-border">
          <div className="text-[11px] text-muted">FPS em Tempo Real</div>
          <div className="text-lg font-mono font-bold text-primary mt-0.5">
            {monitorSnap.fps} fps
          </div>
          <div className="text-[10px] font-mono text-secondary">
            frame médio {monitorSnap.avgFrameMs} ms
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-surface border border-border">
          <div className="text-[11px] text-muted">Quadros Perdidos</div>
          <div className="text-lg font-mono font-bold text-primary mt-0.5">
            {monitorSnap.droppedFrames}
          </div>
          <div className="text-[10px] font-mono text-secondary">
            frames &gt; 50ms
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-surface border border-border">
          <div className="text-[11px] text-muted">Travamentos (LongTasks)</div>
          <div className="text-lg font-mono font-bold text-primary mt-0.5">
            {monitorSnap.longTaskCount}
          </div>
          <div className="text-[10px] font-mono text-secondary">
            total {monitorSnap.totalFreezeMs} ms
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-surface border border-border">
          <div className="text-[11px] text-muted">Ocorrências Capturadas</div>
          <div className="text-lg font-mono font-bold text-accent mt-0.5">
            {monitorSnap.healthIssues.length}
          </div>
          <div className="text-[10px] font-mono text-secondary">
            JS · Storage · IDB · SW · ZIP
          </div>
        </div>
      </div>

      <div className="p-3.5 rounded-xl bg-surface border border-border flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-primary">
          Monitorar FPS em segundo plano (sessão atual)
        </span>
        <LiveSwitch
          id="toggle-background-fps-monitor"
          checked={monitorFpsInBackground}
          onChange={onToggleBackgroundFps}
          title="Manter monitoramento de FPS ativo após fechar o Modo Desenvolvedor nesta sessão"
        />
      </div>

      <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5">
        <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
          <span className="text-xs font-bold text-primary flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-accent" />
            Erros de Execução, Congelamentos, Cache/IDB/ZIP e Service Worker
          </span>
          <span className="text-[11px] font-mono text-muted">
            {monitorSnap.healthIssues.length} registros
          </span>
        </div>

        {monitorSnap.healthIssues.length === 0 ? (
          <p className="text-xs text-muted py-4 text-center">
            Nenhuma falha de execução, armazenamento ou travamento severo detectado nesta sessão.
          </p>
        ) : (
          <div className="space-y-2">
            {monitorSnap.healthIssues.map((issue) => {
              const activeOpsLabel =
                Array.isArray(issue.activeOperations) && issue.activeOperations.length > 0
                  ? issue.activeOperations.join(' | ')
                  : 'Nenhuma assíncrona ativa';
              const lastInteractionLabel =
                issue.lastInteraction || 'Nenhuma interação registrada';

              return (
                <div
                  key={issue.id}
                  className="p-3 rounded-xl bg-surface-subtle border border-border space-y-2 font-mono text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-lg bg-danger-bg text-danger border border-danger-border text-[10px] font-bold uppercase">
                      {issue.category}
                    </span>
                    <span className="text-[10px] text-muted">{issue.isoTime}</span>
                  </div>
                  <div className="text-primary font-semibold break-words">
                    {issue.message}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                    <div className="p-2 rounded-lg bg-surface border border-border">
                      <span className="text-[10px] font-bold text-accent uppercase block">
                        Operações ativas
                      </span>
                      <span className="text-primary break-words">{activeOpsLabel}</span>
                    </div>
                    <div className="p-2 rounded-lg bg-surface border border-border">
                      <span className="text-[10px] font-bold text-accent uppercase block">
                        Última ação / clique
                      </span>
                      <span className="text-primary break-words">
                        {lastInteractionLabel}
                      </span>
                    </div>
                  </div>

                  {(issue.viewContext || issue.attribution) && (
                    <div className="flex flex-wrap items-center gap-2 text-[10px] text-secondary">
                      {issue.viewContext && (
                        <span className="px-2 py-0.5 rounded-md bg-surface border border-border">
                          Contexto: {issue.viewContext}
                        </span>
                      )}
                      {issue.attribution && (
                        <span className="px-2 py-0.5 rounded-md bg-surface border border-border">
                          Atribuição: {issue.attribution}
                        </span>
                      )}
                    </div>
                  )}

                  {issue.detail && (
                    <pre className="text-[10px] text-secondary whitespace-pre-wrap break-words bg-surface p-2 rounded-lg border border-border max-h-40 overflow-y-auto">
                      {issue.detail}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
};
