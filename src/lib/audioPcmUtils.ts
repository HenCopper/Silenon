/**
 * Shared PCM16 / Base64 / Sample-Rate audio utilities for Gemini Live voice modules.
 * Pure, isomorphic helpers compatible with both browser and Node/Vitest environments.
 */

export const DEFAULT_LIVE_INPUT_SAMPLE_RATE = 16000;
export const DEFAULT_LIVE_OUTPUT_SAMPLE_RATE = 24000;

export function base64ToUint8Array(base64: string): Uint8Array {
  const clean = (base64 || '').replace(/^data:[^,]*;base64,/i, '').trim();
  if (!clean) return new Uint8Array(0);

  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  return new Uint8Array(Buffer.from(clean, 'base64'));
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (!bytes || bytes.byteLength === 0) return '';

  if (typeof globalThis.btoa === 'function') {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
      binary += String.fromCharCode(...slice);
    }
    return globalThis.btoa(binary);
  }

  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

export function int16ToBase64(samples: Int16Array): string {
  if (!samples || samples.length === 0) return '';
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  return uint8ArrayToBase64(bytes);
}

export function downsampleTo16kHzPcm16(
  input: Float32Array,
  sourceRate: number,
  targetRate: number = DEFAULT_LIVE_INPUT_SAMPLE_RATE
): Int16Array {
  if (!input || input.length === 0) return new Int16Array(0);

  if (
    !Number.isFinite(sourceRate) ||
    sourceRate <= 0 ||
    !Number.isFinite(targetRate) ||
    targetRate <= 0 ||
    sourceRate === targetRate
  ) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const clamped = Math.max(-1, Math.min(1, input[i]));
      out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    }
    return out;
  }

  const ratio = sourceRate / targetRate;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const result = new Int16Array(newLength);

  if (Number.isInteger(ratio) && ratio >= 2) {
    // Exact integer downsampling (e.g. 48kHz -> 16kHz): box-filter averaging
    let offsetResult = 0;
    let offsetBuffer = 0;
    while (offsetResult < result.length) {
      const nextOffsetBuffer = Math.min(input.length, (offsetResult + 1) * ratio);
      let accum = 0;
      let count = 0;
      for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
        accum += input[i];
        count++;
      }
      const avg = count > 0 ? accum / count : 0;
      const clamped = Math.max(-1, Math.min(1, avg));
      result[offsetResult] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
      offsetResult++;
      offsetBuffer = nextOffsetBuffer;
    }
    return result;
  }

  // Non-integer ratios (e.g. 44.1kHz -> 16kHz): linear interpolation avoids sample-step jitter
  const lastInputIdx = input.length - 1;
  for (let i = 0; i < newLength; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.min(lastInputIdx, Math.floor(srcPos));
    const idx1 = Math.min(lastInputIdx, idx0 + 1);
    const frac = srcPos - idx0;
    const interpolated = input[idx0] * (1 - frac) + input[idx1] * frac;
    const clamped = Math.max(-1, Math.min(1, interpolated));
    result[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }

  return result;
}

export function pcm16BytesToFloat32(pcmBytes: Uint8Array): Float32Array {
  const sampleCount = Math.floor(pcmBytes.byteLength / 2);
  const float32 = new Float32Array(sampleCount);
  const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength);
  for (let i = 0; i < sampleCount; i++) {
    const int16 = view.getInt16(i * 2, true);
    float32[i] = int16 < 0 ? int16 / 0x8000 : int16 / 0x7fff;
  }
  return float32;
}

export function parseSampleRateFromMimeType(
  mimeType: string | undefined | null,
  fallbackRate: number = DEFAULT_LIVE_OUTPUT_SAMPLE_RATE
): number {
  const mime = String(mimeType || '');
  const rateMatch = mime.match(/rate=(\d+)/i);
  if (rateMatch) {
    const parsedRate = Number(rateMatch[1]);
    if (Number.isFinite(parsedRate) && parsedRate > 0) {
      return parsedRate;
    }
  }
  return fallbackRate;
}

export function pcm16MonoBytesToWavBase64(
  chunks: Uint8Array[],
  sampleRate: number = DEFAULT_LIVE_OUTPUT_SAMPLE_RATE
): string {
  const totalPcmBytes = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  if (totalPcmBytes === 0) return '';

  const safeSampleRate =
    Number.isFinite(sampleRate) && sampleRate > 0
      ? Math.round(sampleRate)
      : DEFAULT_LIVE_OUTPUT_SAMPLE_RATE;

  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (safeSampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;

  const wavBuffer = new ArrayBuffer(44 + totalPcmBytes);
  const view = new DataView(wavBuffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + totalPcmBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, safeSampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, totalPcmBytes, true);

  const outBytes = new Uint8Array(wavBuffer);
  let cursor = 44;
  for (const chunk of chunks) {
    outBytes.set(chunk, cursor);
    cursor += chunk.byteLength;
  }

  return uint8ArrayToBase64(outBytes);
}
