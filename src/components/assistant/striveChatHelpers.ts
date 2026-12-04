import { formatRelativeTime, StriveGeneratedGraph } from '../../lib/aiOrchestrator';

export interface PendingAttachmentItem {
  id: string;
  name: string;
  mimeType: string;
  data: string;
  previewUrl?: string;
}

export interface GlobalChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  modelUsed?: string;
  generatedGraphs?: Record<string, StriveGeneratedGraph>;
}

export const GLOBAL_CHAT_STORAGE_KEY = 'memoriz_global_chat_history_v1';
export const ENEM_SECOND_DAY_START_MS = new Date('2026-11-15T13:00:00-03:00').getTime();
export const striveChatMemoryCache = new Map<string, GlobalChatMessage[]>();

export function getScopedChatStorageKey(profileId: string): string {
  return `${GLOBAL_CHAT_STORAGE_KEY}_${profileId}`;
}

export function readLegacyChatFromLocalStorage(scopedKey: string): GlobalChatMessage[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const scopedRaw = localStorage.getItem(scopedKey);
    if (scopedRaw) {
      const parsed: unknown = JSON.parse(scopedRaw);
      if (Array.isArray(parsed)) return parsed as GlobalChatMessage[];
    }
    const legacyRaw = localStorage.getItem(GLOBAL_CHAT_STORAGE_KEY);
    if (legacyRaw) {
      const parsed: unknown = JSON.parse(legacyRaw);
      if (Array.isArray(parsed)) return parsed as GlobalChatMessage[];
    }
  } catch {
    // Ignore
  }
  return null;
}

export function formatDurationMinSec(seconds?: number): string {
  const sec = Math.max(0, Math.round(Number(seconds) || 0));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

export function formatChatBubbleTimestamp(timestampMs: number): string {
  const safeTs =
    typeof timestampMs === 'number' && Number.isFinite(timestampMs) && timestampMs > 0
      ? timestampMs
      : Date.now();
  const d = new Date(safeTs);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const isSameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (isSameDay) {
    return `${formatRelativeTime(safeTs)} • ${hh}:${min}`;
  }
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm} • ${hh}:${min}`;
}
