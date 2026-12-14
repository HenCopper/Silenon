// @vitest-environment happy-dom
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { describe, expect, it, vi } from 'vitest';
import {
  compileCodeSnippetTimeline,
  evaluateCodeSnippetFrame,
  getDailyMapCodeSnippet,
  getDailyMapCodeSnippetIndex,
  MAP_CODE_SNIPPETS,
  MAX_BLOCK_PAUSE_MS,
  MAX_SNIPPET_CYCLE_MS,
  MIN_BLOCK_PAUSE_MS,
  MIN_SNIPPET_CYCLE_MS,
} from '../../data/mapCodeSnippets';
import { MapPreviewView } from '../../components/MapPreviewView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('mapCodeSnippets', () => {
  it('contains 5 to 7 Study Map TypeScript snippets', () => {
    expect(MAP_CODE_SNIPPETS.length).toBeGreaterThanOrEqual(5);
    expect(MAP_CODE_SNIPPETS.length).toBeLessThanOrEqual(7);
  });

  it('keeps every code snippet line within the comfortable 68-character virtual screen width', () => {
    for (const snippet of MAP_CODE_SNIPPETS) {
      for (const block of snippet.blocks) {
        for (const line of block.lines) {
          expect(line.length).toBeLessThanOrEqual(68);
        }
      }
    }
  });

  it('selects snippets deterministically by local YYYY-MM-DD date without randomness', () => {
    const randomSpy = vi.spyOn(Math, 'random');
    const dateA = new Date(2026, 4, 12, 8, 15, 0);
    const dateASameDayLate = new Date(2026, 4, 12, 23, 59, 0);

    const idxA1 = getDailyMapCodeSnippetIndex(dateA);
    const idxA2 = getDailyMapCodeSnippetIndex(dateASameDayLate);
    expect(idxA1).toBe(idxA2);
    expect(getDailyMapCodeSnippet(dateA).id).toBe(getDailyMapCodeSnippet(dateASameDayLate).id);

    const seen = new Set<number>();
    for (let day = 1; day <= 30; day += 1) {
      seen.add(getDailyMapCodeSnippetIndex(new Date(2026, 4, day, 12, 0, 0)));
    }
    expect(seen.size).toBeGreaterThanOrEqual(3);
    expect(randomSpy).not.toHaveBeenCalled();
    randomSpy.mockRestore();
  });

  it('compiles every snippet to a cycle duration strictly between 65s and 95s (> 60s)', () => {
    for (const snippet of MAP_CODE_SNIPPETS) {
      expect(snippet.blocks.length).toBeGreaterThanOrEqual(2);
      const timeline = compileCodeSnippetTimeline(snippet);

      expect(timeline.totalDurationMs).toBeGreaterThan(60_000);
      expect(timeline.totalDurationMs).toBeGreaterThanOrEqual(MIN_SNIPPET_CYCLE_MS);
      expect(timeline.totalDurationMs).toBeLessThanOrEqual(MAX_SNIPPET_CYCLE_MS);

      for (const win of timeline.blocks) {
        const pauseDuration = win.pauseEndMs - win.pauseStartMs;
        expect(pauseDuration).toBeGreaterThanOrEqual(MIN_BLOCK_PAUSE_MS);
        expect(pauseDuration).toBeLessThanOrEqual(MAX_BLOCK_PAUSE_MS);
        expect(win.typingEndMs).toBeGreaterThan(win.typingStartMs);
      }
    }
  });

  it('transitions cleanly between typing inside blocks and pausing between blocks', () => {
    const snippet = MAP_CODE_SNIPPETS[0];
    const timeline = compileCodeSnippetTimeline(snippet);
    const firstBlock = timeline.blocks[0];

    const midTyping = evaluateCodeSnippetFrame(
      snippet,
      timeline,
      firstBlock.typingStartMs + Math.floor((firstBlock.typingEndMs - firstBlock.typingStartMs) / 2),
      false
    );
    expect(midTyping.phase).toBe('typing');
    expect(midTyping.activeBlockIndex).toBe(0);
    expect(midTyping.visibleLines.length).toBeGreaterThan(0);

    const midPause = evaluateCodeSnippetFrame(
      snippet,
      timeline,
      firstBlock.pauseStartMs + 500,
      false
    );
    expect(midPause.phase).toBe('pause');
    expect(midPause.activeBlockIndex).toBe(0);
    expect(midPause.visibleLines.length).toBe(snippet.blocks[0].lines.length);

    const reducedFrame = evaluateCodeSnippetFrame(snippet, timeline, 0, true);
    expect(reducedFrame.phase).toBe('pause');
    expect(reducedFrame.visibleLines).toEqual(timeline.allLines);
  });
});

describe('MapPreviewView', () => {
  it('renders the 3D NP370E4K laptop outline, Otto avatar, heading, and back button', async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const container = document.createElement('div');
    document.body.appendChild(container);
    const onBackToPractice = vi.fn();
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MotionConfig,
            { reducedMotion: 'always' },
            React.createElement(MapPreviewView, { onBackToPractice })
          )
        );
      });

      const laptopSvg = container.querySelector('svg[data-np370-outline="true"]');
      expect(laptopSvg).not.toBeNull();
      expect(laptopSvg?.getAttribute('data-has-table')).toBe('true');
      expect(laptopSvg?.querySelector('g[data-layer="table"]')).not.toBeNull();
      expect(laptopSvg?.querySelector('g[data-layer="screen-code"]')).not.toBeNull();

      const ottoWrapper = container.querySelector('[data-otto-map-coder="true"]');
      expect(ottoWrapper).not.toBeNull();
      expect(ottoWrapper?.getAttribute('data-otto-action')).toBe('thinking');
      expect(ottoWrapper?.getAttribute('data-otto-arms')).toBe('resting');
      expect(ottoWrapper?.querySelector('svg[data-avatar-variant="full"]')).not.toBeNull();

      const heading = container.querySelector('#map-preview-heading');
      expect(heading?.textContent).toContain('Estamos montando novidades por aqui');

      const backButton = container.querySelector('button');
      expect(backButton?.textContent).toContain('Voltar para a Prática');

      await act(async () => {
        backButton?.click();
      });
      expect(onBackToPractice).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      window.matchMedia = originalMatchMedia;
    }
  });
});
