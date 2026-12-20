// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  applyDeterministicSvgPatches,
  normalizeGraphShortTitle,
  sanitizeGeneratedSvg,
  sanitizeSvgMarkup,
} from '../striveSvgPipeline';

describe('striveSvgPipeline SVG sanitization', () => {
  it('strips <script>, <foreignObject>, <iframe>, <style>, and animation tags', () => {
    const maliciousSvg = `
      <svg viewBox="0 0 600 360" xmlns="http://www.w3.org/2000/svg">
        <script>alert('xss')</script>
        <foreignObject width="100" height="100"><div>evil</div></foreignObject>
        <iframe src="https://evil.example"></iframe>
        <style>path { fill: url(https://evil.example/a); }</style>
        <animate attributeName="x" from="0" to="100" dur="1s" />
        <set attributeName="fill" to="red" />
        <path d="M 10 10 L 100 100" stroke="currentColor" />
      </svg>
    `;

    const sanitized = sanitizeSvgMarkup(maliciousSvg);
    expect(sanitized).toContain('<path');
    expect(sanitized.toLowerCase()).not.toContain('<script');
    expect(sanitized.toLowerCase()).not.toContain('alert(');
    expect(sanitized.toLowerCase()).not.toContain('<foreignobject');
    expect(sanitized.toLowerCase()).not.toContain('<iframe');
    expect(sanitized.toLowerCase()).not.toContain('<style');
    expect(sanitized.toLowerCase()).not.toContain('<animate');
    expect(sanitized.toLowerCase()).not.toContain('<set');
  });

  it('strips inline event handler attributes (on*) on root and nested elements', () => {
    const svgWithHandlers = `
      <svg viewBox="0 0 600 360" xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
        <g onclick="stealCookies()">
          <circle cx="50" cy="50" r="20" onmouseover="evil()" onerror="boom()" fill="var(--theme-accent)" />
        </g>
      </svg>
    `;

    const sanitized = sanitizeGeneratedSvg(svgWithHandlers);
    expect(sanitized).not.toBeNull();
    const out = sanitized!;
    expect(out.toLowerCase()).not.toContain('onload');
    expect(out.toLowerCase()).not.toContain('onclick');
    expect(out.toLowerCase()).not.toContain('onmouseover');
    expect(out.toLowerCase()).not.toContain('onerror');
    expect(out).toContain('<circle');
    expect(out).toContain('var(--theme-accent)');
  });

  it('blocks javascript:, vbscript:, external href/xlink:href, and unsafe CSS urls while allowing safe #fragment refs', () => {
    const svgWithUrls = `
      <svg viewBox="0 0 600 360" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
        <defs>
          <g id="arrow_marker"><path d="M 0 0 L 10 5 L 0 10 Z" /></g>
        </defs>
        <use href="#arrow_marker" x="10" y="10" />
        <use href="https://evil.example/sprite.svg#x" x="20" y="20" />
        <use xlink:href="javascript:alert(1)" x="30" y="30" />
        <rect x="10" y="10" width="40" height="40" style="fill: url(javascript:alert(2))" />
        <circle cx="80" cy="80" r="15" fill="url(https://evil.example/p.svg#grad)" />
        <line x1="0" y1="0" x2="100" y2="100" href="javascript:alert(3)" stroke="var(--theme-accent)" />
      </svg>
    `;

    const sanitized = sanitizeGeneratedSvg(svgWithUrls);
    expect(sanitized).not.toBeNull();
    const out = sanitized!;
    expect(out.toLowerCase()).not.toContain('javascript:');
    expect(out.toLowerCase()).not.toContain('evil.example');
    expect(out).toContain('#arrow_marker');
    expect(out).toContain('<line');
  });

  it('normalizes literal colors to currentColor, removes full-canvas opaque rects, and guarantees viewBox/xmlns/class', () => {
    const rawFromModel = `Aqui está o gráfico:
      <svg>
        <rect width="100%" height="100%" fill="#ffffff" />
        <path d="M 10 20 L 200 180" stroke="#112233" fill="none" />
        <circle cx="120" cy="90" r="6" fill="var(--theme-accent)" />
        <text x="50" y="50" fill="black">Eixo X</text>
      </svg>
    `;

    const sanitized = sanitizeGeneratedSvg(rawFromModel);
    expect(sanitized).not.toBeNull();
    const out = sanitized!;
    expect(out).not.toContain('<rect');
    expect(out).not.toContain('#112233');
    expect(out).not.toContain('fill="black"');
    expect(out).toContain('stroke="currentColor"');
    expect(out).toContain('fill="var(--theme-accent)"');
    expect(out).toContain('viewBox="0 0 600 360"');
    expect(out).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(out).toContain('class="w-full h-auto max-h-[65vh]"');
  });

  it('preserves full-canvas transparent frame rects with fill="none" and stroke="currentColor"', () => {
    const svgWithFrame = `
      <svg viewBox="0 0 600 360" xmlns="http://www.w3.org/2000/svg">
        <rect width="100%" height="100%" fill="none" stroke="currentColor" />
        <line x1="60" y1="300" x2="540" y2="300" stroke="currentColor" />
      </svg>
    `;

    const sanitized = sanitizeGeneratedSvg(svgWithFrame);
    expect(sanitized).not.toBeNull();
    const out = sanitized!;
    expect(out).toContain('<rect');
    expect(out).toContain('fill="none"');
    expect(out).toContain('stroke="currentColor"');
  });

  it('re-sanitizes patched SVG in applyDeterministicSvgPatches to block injected tags and event handlers', () => {
    const originalSvg = `<svg viewBox="0 0 600 360" xmlns="http://www.w3.org/2000/svg"><text x="100" y="100" fill="currentColor">Curva</text></svg>`;
    const { svg, appliedCount } = applyDeterministicSvgPatches(originalSvg, [
      {
        find: '<text x="100" y="100" fill="currentColor">Curva</text>',
        replace:
          '<text x="120" y="100" onclick="alert(1)" fill="currentColor">Curva Corrigida</text><script>evil()</script><foreignObject width="10" height="10"><div>x</div></foreignObject>',
      },
    ]);

    expect(appliedCount).toBe(1);
    expect(svg).toContain('Curva Corrigida');
    expect(svg).toContain('x="120"');
    expect(svg.toLowerCase()).not.toContain('onclick');
    expect(svg.toLowerCase()).not.toContain('<script');
    expect(svg.toLowerCase()).not.toContain('<foreignobject');
  });

  it('returns null for non-SVG input and normalizes graph short titles', () => {
    expect(sanitizeGeneratedSvg('not an svg at all')).toBeNull();
    expect(sanitizeSvgMarkup('')).toBe('');
    expect(normalizeGraphShortTitle('  "Função Quadrática"  ')).toBe('Função Quadrática');
    expect(normalizeGraphShortTitle('')).toBe('Gráfico ilustrativo');
  });
});
