import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { ProtagonistAction, ProtagonistAvatar } from './characters/ProtagonistAvatar';
import {
  NormalizedPoint2D,
  Np370e4kOutline3D,
  projectLaptopKeyboardTargets,
} from './Np370e4kOutline3D';
import {
  compileCodeSnippetTimeline,
  evaluateCodeSnippetFrame,
  getDailyMapCodeSnippet,
} from '../data/mapCodeSnippets';

export interface MapPreviewViewProps {
  isActive?: boolean;
  onBackToPractice: () => void;
}

const FRAME_UPDATE_INTERVAL_MS = 45;
const LAPTOP_AZIMUTH_DEG = 38;
const LAPTOP_ELEVATION_DEG = 20;
const LAPTOP_LID_ANGLE_DEG = 106;

// Exact stage ratios matching the aspect-[1200/1240] container, w-[46%] laptop (right-0 bottom-0),
// and w-[74%] Otto (left-[2%] bottom-[0.2%]) with 0..120 x 0..166 SVG viewBox.
const STAGE_ASPECT_HEIGHT = 1240 / 1200;
const LAPTOP_WIDTH_RATIO = 0.46;
const LAPTOP_LEFT_RATIO = 1 - LAPTOP_WIDTH_RATIO;
const OTTO_WIDTH_RATIO = 0.74;
const OTTO_LEFT_RATIO = 0.02;
const OTTO_BOTTOM_OFFSET_RATIO = 0.002;
const OTTO_VIEWBOX_W = 120;
const OTTO_VIEWBOX_H = 166;

function mapLaptopPointToOttoViewBox(
  point: NormalizedPoint2D,
  laptopViewBoxWidth: number,
  laptopViewBoxHeight: number
): { x: number; y: number } {
  const laptopHeightRatio = LAPTOP_WIDTH_RATIO * (laptopViewBoxHeight / laptopViewBoxWidth);
  const laptopTopRatio = STAGE_ASPECT_HEIGHT - laptopHeightRatio;

  const ottoHeightRatio = OTTO_WIDTH_RATIO * (OTTO_VIEWBOX_H / OTTO_VIEWBOX_W);
  const ottoBottomRatio = STAGE_ASPECT_HEIGHT * (1 - OTTO_BOTTOM_OFFSET_RATIO);
  const ottoTopRatio = ottoBottomRatio - ottoHeightRatio;

  const stageX = LAPTOP_LEFT_RATIO + point.x * LAPTOP_WIDTH_RATIO;
  const stageY = laptopTopRatio + point.y * laptopHeightRatio;

  return {
    x: Number((((stageX - OTTO_LEFT_RATIO) / OTTO_WIDTH_RATIO) * OTTO_VIEWBOX_W).toFixed(2)),
    y: Number((((stageY - ottoTopRatio) / ottoHeightRatio) * OTTO_VIEWBOX_H).toFixed(2)),
  };
}

export const MapPreviewView: React.FC<MapPreviewViewProps> = ({
  isActive = true,
  onBackToPractice,
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const activeSnippet = useMemo(() => getDailyMapCodeSnippet(), []);
  const timeline = useMemo(() => compileCodeSnippetTimeline(activeSnippet), [activeSnippet]);
  const [elapsedMs, setElapsedMs] = useState<number>(
    prefersReducedMotion ? timeline.totalDurationMs : 0
  );

  useEffect(() => {
    if (prefersReducedMotion) {
      setElapsedMs(timeline.totalDurationMs);
      return;
    }
    if (!isActive) {
      return;
    }

    setElapsedMs(0);
    let cancelled = false;
    let rafId: number | null = null;
    let startTimestamp: number | null = null;
    let lastCommitTimestamp = -FRAME_UPDATE_INTERVAL_MS;

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const tick = (now: number) => {
      if (cancelled || document.visibilityState === 'hidden') {
        rafId = null;
        return;
      }
      if (startTimestamp === null) {
        startTimestamp = now;
      }
      const nextElapsed = now - startTimestamp;
      if (nextElapsed - lastCommitTimestamp >= FRAME_UPDATE_INTERVAL_MS) {
        lastCommitTimestamp = nextElapsed;
        setElapsedMs(nextElapsed);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (cancelled || rafId !== null || document.visibilityState === 'hidden') return;
      rafId = window.requestAnimationFrame(tick);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopLoop();
      } else {
        startLoop();
      }
    };

    startLoop();
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      stopLoop();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [activeSnippet.id, timeline.totalDurationMs, prefersReducedMotion, isActive]);

  const screenFrame = useMemo(
    () => evaluateCodeSnippetFrame(activeSnippet, timeline, elapsedMs, prefersReducedMotion),
    [activeSnippet, timeline, elapsedMs, prefersReducedMotion]
  );

  const isTyping = !prefersReducedMotion && screenFrame.phase === 'typing';
  const ottoAction: ProtagonistAction = isTyping ? 'working' : 'thinking';
  const ottoArmsMode: 'typing' | 'resting' = isTyping ? 'typing' : 'resting';
  const ottoHipBendDeg = isTyping ? 4 : 0;

  const typingHandTargets = useMemo(() => {
    const projected = projectLaptopKeyboardTargets(
      LAPTOP_AZIMUTH_DEG,
      LAPTOP_ELEVATION_DEG,
      LAPTOP_LID_ANGLE_DEG,
      true
    );
    return {
      left: mapLaptopPointToOttoViewBox(
        projected.left,
        projected.viewBoxWidth,
        projected.viewBoxHeight
      ),
      right: mapLaptopPointToOttoViewBox(
        projected.right,
        projected.viewBoxWidth,
        projected.viewBoxHeight
      ),
    };
  }, []);

  return (
    <section
      aria-labelledby="map-preview-heading"
      className="w-full max-w-2xl mx-auto pt-6 sm:pt-10 pb-28 sm:pb-32 px-2 sm:px-4"
    >
      <div className="theme-card rounded-card p-5 sm:p-8 shadow-xs flex flex-col items-center text-center space-y-6">
        {/* Grounded 3D Round Table + Laptop + Otto Stage sharing the same y = 0 floor plane */}
        <div className="relative w-full max-w-[290px] sm:max-w-[360px] aspect-[1200/1240] mx-auto select-none">
          {/* Shared floor baseline aligned with Otto's feet and the tripod table legs */}
          <div
            className="absolute z-0 inset-x-2 bottom-[1.4%] h-1.5 rounded-pill bg-surface-subtle/80 border border-border/60 pointer-events-none"
            aria-hidden="true"
          />

          {/* Samsung NP370E4K on the 3D turned tripod round table with live Study Map code */}
          <div className="absolute right-0 bottom-0 w-[46%] z-10">
            <Np370e4kOutline3D
              lines={screenFrame.visibleLines}
              fileName={activeSnippet.fileName}
              showCursor={!prefersReducedMotion}
              isTyping={isTyping}
              cursorLineIndex={screenFrame.cursorLineIndex}
              cursorColIndex={screenFrame.cursorColIndex}
              prefersReducedMotion={prefersReducedMotion}
              showTable={true}
              azimuthDeg={LAPTOP_AZIMUTH_DEG}
              elevationDeg={LAPTOP_ELEVATION_DEG}
              lidAngleDeg={LAPTOP_LID_ANGLE_DEG}
              ariaLabel={`Notebook sobre mesa redonda exibindo o codigo do dia: ${activeSnippet.title}`}
            />
          </div>

          {/* Otto standing beside the 500 mm table: torso clear of tabletop left edge, hands reaching onto keyboard */}
          <div
            data-otto-map-coder="true"
            data-otto-action={ottoAction}
            data-otto-arms={ottoArmsMode}
            className="absolute left-[2%] bottom-[0.2%] w-[74%] z-20 pointer-events-none"
            aria-hidden="true"
          >
            <ProtagonistAvatar
              variant="full"
              action={ottoAction}
              armsMode={ottoArmsMode}
              hipBendDeg={ottoHipBendDeg}
              typingHandTargets={typingHandTargets}
              className="w-full h-auto block"
            />
          </div>
        </div>

        {/* Natural Copy */}
        <div className="space-y-2 max-w-md">
          <h2
            id="map-preview-heading"
            className="text-lg sm:text-xl font-bold text-primary theme-text-primary tracking-tight"
          >
            Estamos montando novidades por aqui
          </h2>
          <p className="text-xs sm:text-sm text-secondary theme-text-secondary leading-relaxed">
            O Mapa de Estudos está sendo preparado para organizar sua trilha e os próximos passos em apenas um lugar. Enquanto terminamos os ajustes, você pode continuar avançando normalmente na Prática.
          </p>
        </div>

        {/* Back to Practice Action */}
        <button
          type="button"
          onClick={onBackToPractice}
          className="min-h-[36px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-control theme-btn-accent text-xs sm:text-sm font-semibold shadow-xs transition-opacity hover:opacity-95 cursor-pointer"
        >
          <ArrowLeft aria-hidden="true" className="w-4 h-4 shrink-0" />
          <span>Voltar para a Prática</span>
        </button>
      </div>
    </section>
  );
};
