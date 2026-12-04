import { base64ToUint8Array } from '../../lib/audioPcmUtils';
import type { ThinkingCacheEntry } from '../../lib/aiOrchestrator';

export function base64AudioToBlobUrl(base64: string, mimeType: string): string {
  const bytes = base64ToUint8Array(base64);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType || 'audio/wav' });
  return URL.createObjectURL(blob);
}

export function formatThinkingEntryForLiveContext(entry: ThinkingCacheEntry): string {
  const lines: string[] = [];
  if (entry.tags && entry.tags.length > 0) {
    lines.push(`Tags conceituais: ${entry.tags.join(', ')}`);
  }
  if (entry.coreConcept) {
    lines.push(`Conceito central: ${entry.coreConcept}`);
  }
  if (entry.stepHints && entry.stepHints.length > 0) {
    lines.push(
      `Passos lógicos socráticos:\n${entry.stepHints.map((s, idx) => `${idx + 1}) ${s}`).join('\n')}`
    );
  }
  if (entry.commonTraps && entry.commonTraps.length > 0) {
    lines.push(
      `Armadilhas comuns nos distratores:\n${entry.commonTraps.map((t) => `- ${t}`).join('\n')}`
    );
  }
  return lines.join('\n');
}
