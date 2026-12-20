// @vitest-environment happy-dom
import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { importQuestionBankFromZip } from '../zipBankImporter';

const mockSaveMediaBlobsBatch = vi.fn();
const mockDeleteDatabaseMedia = vi.fn();

vi.mock('../mediaBlobStorage', async () => {
  const actual = await vi.importActual<typeof import('../mediaBlobStorage')>('../mediaBlobStorage');
  return {
    ...actual,
    saveMediaBlobsBatch: (...args: unknown[]) => mockSaveMediaBlobsBatch(...args),
    deleteDatabaseMedia: (...args: unknown[]) => mockDeleteDatabaseMedia(...args),
  };
});

describe('zipBankImporter SVG sanitization', () => {
  beforeEach(() => {
    mockSaveMediaBlobsBatch.mockReset();
    mockSaveMediaBlobsBatch.mockResolvedValue(undefined);
    mockDeleteDatabaseMedia.mockReset();
    mockDeleteDatabaseMedia.mockResolvedValue(undefined);
  });

  it('sanitizes malicious SVG entries (<script>, onload, <foreignObject>) inside ZIP before saving media blobs', async () => {
    const capturedEntries: Array<{ path: string; blob: Blob; mimeType: string }> = [];
    mockSaveMediaBlobsBatch.mockImplementation(
      async (_dbId: string, entries: Array<{ path: string; blob: Blob; mimeType: string }>) => {
        capturedEntries.push(...entries);
      }
    );

    const zip = new JSZip();
    zip.file(
      'manifest.json',
      JSON.stringify({
        title: 'ENEM SVG Teste',
        defaults: { exam_board: 'INEP', year: 2025 },
      })
    );
    zip.file(
      'questoes/001/questao.json',
      JSON.stringify({
        numero: 1,
        materia: 'Física',
        enunciado: 'Observe o diagrama a seguir.',
        midia: ['diagrama.svg'],
        alternativas: [
          { letra: 'A', texto: '10 N', correta: true },
          { letra: 'B', texto: '20 N', correta: false },
        ],
        gabarito: 'A',
      })
    );
    zip.file(
      'questoes/001/diagrama.svg',
      `
      <svg viewBox="0 0 200 120" xmlns="http://www.w3.org/2000/svg" onload="alert('xss')">
        <script>window.__hacked = true;</script>
        <foreignObject width="100" height="40"><div>payload</div></foreignObject>
        <path d="M 10 10 L 180 90" stroke="currentColor" onclick="evil()" />
        <circle cx="90" cy="50" r="12" fill="currentColor" />
      </svg>
      `
    );

    const zipBytes = await zip.generateAsync({ type: 'uint8array' });
    const file = new File([zipBytes], 'enem_svg_teste.zip', { type: 'application/zip' });

    const imported = await importQuestionBankFromZip(file);

    expect(imported.questions).toHaveLength(1);
    expect(mockSaveMediaBlobsBatch).toHaveBeenCalledTimes(1);
    expect(capturedEntries).toHaveLength(1);
    expect(capturedEntries[0].path).toBe('questoes/001/diagrama.svg');
    expect(capturedEntries[0].mimeType).toBe('image/svg+xml');

    const savedSvgText = await capturedEntries[0].blob.text();
    expect(savedSvgText).toContain('<path');
    expect(savedSvgText).toContain('<circle');
    expect(savedSvgText.toLowerCase()).not.toContain('<script');
    expect(savedSvgText.toLowerCase()).not.toContain('onload');
    expect(savedSvgText.toLowerCase()).not.toContain('onclick');
    expect(savedSvgText.toLowerCase()).not.toContain('<foreignobject');
  });
});
