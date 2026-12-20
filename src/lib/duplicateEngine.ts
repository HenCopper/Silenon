import { Question } from '../types/question';

/**
 * Normalizes text content for hashing:
 * - Trims whitespace and collapses multiple whitespace/newlines to single space
 * - Lowercases for case-insensitive matching
 * - Strips trailing punctuation differences if any
 */
export function normalizeContentString(str: string): string {
  if (!str) return '';
  return str
    .toLowerCase()
    .replace(/\r\n/g, ' ')
    .replace(/[\n\r\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeFnv1a64Hex(input: string): string {
  let hi = 0xcbf29ce4;
  let lo = 0x84222325;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    lo ^= ch & 0xff;
    hi ^= (ch >>> 8) & 0xff;
    // Multiply 64-bit state by FNV prime 0x00000100000001B3 using 32-bit math
    const loMul = Math.imul(lo, 0x01b3);
    const hiMul = (Math.imul(hi, 0x01b3) + Math.imul(lo, 0x0100) + ((lo >>> 0) * 0x01b3 >= 0x100000000 ? Math.floor(((lo >>> 0) * 0x01b3) / 0x100000000) : 0)) | 0;
    lo = loMul | 0;
    hi = hiMul | 0;
  }
  return `${(hi >>> 0).toString(16).padStart(8, '0')}${(lo >>> 0).toString(16).padStart(8, '0')}`;
}

function normalizeMediaUrlForHash(url?: string): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim().toLowerCase();
  if (!trimmed) return '';
  // Strip transient databaseId prefix from idb://media/<dbId>/<path> so identical media across imports matches
  const idbMatch = trimmed.match(/^idb:\/\/media\/[^/]+\/(.+)$/);
  return idbMatch ? `media:${idbMatch[1]}` : trimmed;
}

/**
 * Legacy full-text content hash preserved for backward-compatible matching with previously stored records.
 */
export function getLegacyQuestionContentHash(q: Question): string {
  if (!q) return '';

  const stem = normalizeContentString(q.stem?.full_text || '');
  const context = normalizeContentString(q.associated_context?.content || '');
  const options = (q.options || [])
    .map(opt => `${(opt.letter || '').toLowerCase()}:${normalizeContentString(opt.text || '')}`)
    .sort()
    .join('||');
  const answer = (q.resolution?.deduced_answer || '').toLowerCase().trim();

  return `${context}§§§${stem}§§§${options}§§§${answer}`;
}

/**
 * Computes a compact, deterministic 64-bit content hash/fingerprint for a Question.
 * Incorporates context, stem, media signatures, options (text + media), and deduced answer.
 */
export function getQuestionContentHash(q: Question): string {
  if (!q) return '';

  const stem = normalizeContentString(q.stem?.full_text || '');
  const context = normalizeContentString(q.associated_context?.content || '');
  const mediaSig = Array.isArray(q.media)
    ? q.media
        .map((m) => normalizeMediaUrlForHash(m?.url) || normalizeContentString(m?.alt_text || ''))
        .filter(Boolean)
        .sort()
        .join('|')
    : '';

  const options = (q.options || [])
    .map((opt) => {
      const optMediaUrls: string[] = [];
      if (opt.media_url) optMediaUrls.push(normalizeMediaUrlForHash(opt.media_url));
      if (Array.isArray(opt.media)) {
        for (const m of opt.media) {
          const u = normalizeMediaUrlForHash(m?.url);
          if (u) optMediaUrls.push(u);
        }
      }
      const optMediaSig = Array.from(new Set(optMediaUrls)).sort().join(',');
      return `${(opt.letter || '').toLowerCase()}:${normalizeContentString(opt.text || '')}${optMediaSig ? `#${optMediaSig}` : ''}`;
    })
    .sort()
    .join('||');

  const answer = (q.resolution?.deduced_answer || '').toLowerCase().trim();
  const canonicalPayload = `${context}§§§${stem}§§§${mediaSig}§§§${options}§§§${answer}`;
  return `h2_${computeFnv1a64Hex(canonicalPayload)}`;
}

/**
 * Builds a fast lookup map mapping every question sequence_id to all twin/duplicate sequence_ids
 * (including itself) found in the provided question pool.
 */
export function buildTwinMap(questions: Question[]): Map<number, number[]> {
  const hashToSeqIds = new Map<string, number[]>();
  const seqIdToHash = new Map<number, string>();

  for (const q of questions) {
    const hash = getQuestionContentHash(q);
    seqIdToHash.set(q.sequence_id, hash);

    const existing = hashToSeqIds.get(hash);
    if (existing) {
      if (!existing.includes(q.sequence_id)) {
        existing.push(q.sequence_id);
      }
    } else {
      hashToSeqIds.set(hash, [q.sequence_id]);
    }
  }

  const twinMap = new Map<number, number[]>();
  for (const q of questions) {
    const hash = seqIdToHash.get(q.sequence_id);
    if (hash) {
      twinMap.set(q.sequence_id, hashToSeqIds.get(hash) || [q.sequence_id]);
    } else {
      twinMap.set(q.sequence_id, [q.sequence_id]);
    }
  }

  return twinMap;
}

/**
 * Deduplicates an array of questions, preserving only the first occurrence of each unique question.
 */
export function deduplicateQuestions(questions: Question[]): Question[] {
  const seenHashes = new Set<string>();
  const result: Question[] = [];

  for (const q of questions) {
    const hash = getQuestionContentHash(q);
    if (!seenHashes.has(hash)) {
      seenHashes.add(hash);
      result.push(q);
    }
  }

  return result;
}

/**
 * Returns the count of unique questions in a question array.
 */
export function countUniqueQuestions(questions: Question[]): number {
  const seenHashes = new Set<string>();
  for (const q of questions) {
    seenHashes.add(getQuestionContentHash(q));
  }
  return seenHashes.size;
}
