import { describe, expect, it } from 'vitest';
import {
  base64ToUint8Array,
  DEFAULT_LIVE_OUTPUT_SAMPLE_RATE,
  downsampleTo16kHzPcm16,
  int16ToBase64,
  parseSampleRateFromMimeType,
  pcm16BytesToFloat32,
  pcm16MonoBytesToWavBase64,
  uint8ArrayToBase64,
} from '../audioPcmUtils';

describe('audioPcmUtils', () => {
  it('round-trips base64 bytes and strips data URI prefixes cleanly', () => {
    const original = new Uint8Array([0, 1, 127, 128, 255, 42, 99]);
    const encoded = uint8ArrayToBase64(original);
    expect(encoded.length).toBeGreaterThan(0);

    const decoded = base64ToUint8Array(encoded);
    expect(Array.from(decoded)).toEqual(Array.from(original));

    const fromDataUri = base64ToUint8Array(`data:audio/pcm;rate=24000;base64,${encoded}`);
    expect(Array.from(fromDataUri)).toEqual(Array.from(original));
    expect(base64ToUint8Array('')).toHaveLength(0);
    expect(uint8ArrayToBase64(new Uint8Array(0))).toBe('');
  });

  it('encodes Int16Array samples to base64 and decodes PCM16 bytes to Float32', () => {
    const samples = new Int16Array([-32768, -16384, 0, 16384, 32767]);
    const b64 = int16ToBase64(samples);
    const bytes = base64ToUint8Array(b64);
    const float32 = pcm16BytesToFloat32(bytes);

    expect(float32).toHaveLength(5);
    expect(float32[0]).toBeCloseTo(-1.0, 4);
    expect(float32[1]).toBeCloseTo(-0.5, 4);
    expect(float32[2]).toBe(0);
    expect(float32[3]).toBeCloseTo(0.5, 3);
    expect(float32[4]).toBeCloseTo(1.0, 4);
  });

  it('clamps and converts 16kHz passthrough and downsamples 48kHz to 16kHz', () => {
    const passthrough = downsampleTo16kHzPcm16(new Float32Array([-1.5, -1, 0, 1, 1.5]), 16000);
    expect(Array.from(passthrough)).toEqual([-32768, -32768, 0, 32767, 32767]);

    // 48kHz -> 16kHz (ratio 3:1): 6 samples become 2 averaged samples
    const input48k = new Float32Array([0.5, 0.5, 0.5, -0.5, -0.5, -0.5]);
    const downsampled = downsampleTo16kHzPcm16(input48k, 48000, 16000);
    expect(downsampled).toHaveLength(2);
    expect(downsampled[0]).toBe(Math.round(0.5 * 0x7fff));
    expect(downsampled[1]).toBe(Math.round(-0.5 * 0x8000));
    expect(downsampleTo16kHzPcm16(new Float32Array(0), 48000)).toHaveLength(0);
  });

  it('parses sample rates from MIME types with safe fallback', () => {
    expect(parseSampleRateFromMimeType('audio/pcm;rate=24000')).toBe(24000);
    expect(parseSampleRateFromMimeType('audio/pcm; RATE=16000')).toBe(16000);
    expect(parseSampleRateFromMimeType('audio/pcm')).toBe(DEFAULT_LIVE_OUTPUT_SAMPLE_RATE);
    expect(parseSampleRateFromMimeType(undefined, 22050)).toBe(22050);
  });

  it('builds a valid RIFF/WAVE header wrapping concatenated PCM16 chunks', () => {
    const chunkA = new Uint8Array([0x01, 0x02, 0x03, 0x04]);
    const chunkB = new Uint8Array([0x05, 0x06]);
    const wavB64 = pcm16MonoBytesToWavBase64([chunkA, chunkB], 24000);
    const wavBytes = base64ToUint8Array(wavB64);

    expect(wavBytes.byteLength).toBe(44 + 6);
    const ascii = (start: number, len: number) =>
      String.fromCharCode(...wavBytes.subarray(start, start + len));
    const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);

    expect(ascii(0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + 6);
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(12, 4)).toBe('fmt ');
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(24000); // sample rate
    expect(view.getUint16(34, true)).toBe(16); // bits per sample
    expect(ascii(36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(6);
    expect(Array.from(wavBytes.subarray(44))).toEqual([1, 2, 3, 4, 5, 6]);
    expect(pcm16MonoBytesToWavBase64([], 24000)).toBe('');
  });
});
