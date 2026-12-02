import { GoogleGenAI, LiveServerMessage, Modality, Session } from '@google/genai';
import { recordUniversalLog } from './aiTelemetry';
import { resolveGeminiLiveApiKeys } from './geminiLiveTranscribe';

export const GEMINI_LIVE_AUDIO_MODEL = 'gemini-3.8-live';

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/i, '').trim();
  const binary = window.atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return window.btoa(binary);
}

function pcm16MonoBytesToWavBase64(chunks: Uint8Array[], sampleRate: number = 24000): string {
  const totalPcmBytes = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  if (totalPcmBytes === 0) return '';

  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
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
  view.setUint32(24, sampleRate, true);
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

export interface LiveAudioSynthesisResult {
  audioBase64: string;
  mimeType: string;
  modelUsed: string;
  upstreamModelUsed: string;
}

async function runSpeechSynthesisAttempt(
  activeTokenOrKey: string,
  cleanText: string
): Promise<LiveAudioSynthesisResult> {
  const ai = new GoogleGenAI({
    apiKey: activeTokenOrKey,
    httpOptions: { apiVersion: 'v1beta' },
  });

  return await new Promise<LiveAudioSynthesisResult>((resolve, reject) => {
    let session: Session | null = null;
    const pcmChunks: Uint8Array[] = [];
    let detectedSampleRate = 24000;
    let finished = false;

    const closeSessionSafely = () => {
      if (!session) return;
      try {
        session.close();
      } catch {
        // Ignore
      }
      session = null;
    };

    const cleanupTimeout = window.setTimeout(() => {
      if (finished) return;
      finished = true;
      closeSessionSafely();
      if (pcmChunks.length > 0) {
        const wavBase64 = pcm16MonoBytesToWavBase64(pcmChunks, detectedSampleRate);
        if (wavBase64) {
          resolve({
            audioBase64: wavBase64,
            mimeType: 'audio/wav',
            modelUsed: GEMINI_LIVE_AUDIO_MODEL,
            upstreamModelUsed: GEMINI_LIVE_AUDIO_MODEL,
          });
          return;
        }
      }
      reject(new Error('Tempo limite na síntese de áudio via Gemini Live API.'));
    }, 30000);

    const finishWithError = (errMsg: string) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(cleanupTimeout);
      closeSessionSafely();
      reject(new Error(errMsg));
    };

    const finishWithAudio = () => {
      if (finished) return;
      finished = true;
      window.clearTimeout(cleanupTimeout);
      closeSessionSafely();

      const wavBase64 = pcm16MonoBytesToWavBase64(pcmChunks, detectedSampleRate);
      if (!wavBase64) {
        reject(new Error('Gemini Live API fechou sem áudio válido retornado.'));
        return;
      }

      resolve({
        audioBase64: wavBase64,
        mimeType: 'audio/wav',
        modelUsed: GEMINI_LIVE_AUDIO_MODEL,
        upstreamModelUsed: GEMINI_LIVE_AUDIO_MODEL,
      });
    };

    ai.live
      .connect({
        model: GEMINI_LIVE_AUDIO_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: 'Zephyr',
              },
            },
          },
          systemInstruction:
            'Você é um leitor neural de alta qualidade em português brasileiro. Leia em voz alta, de forma natural, clara e fiel, exatamente o texto enviado pelo usuário, sem acrescentar comentários ou perguntas extras.',
        },
        callbacks: {
          onopen: () => {
            recordUniversalLog({
              category: 'ai-flow',
              level: 'info',
              source: 'gemini-live-audio',
              model: GEMINI_LIVE_AUDIO_MODEL,
              message: 'Sessão Live Audio (TTS) aberta via @google/genai.',
            });
          },
          onmessage: (msg: LiveServerMessage) => {
            if (finished) return;
            const serverContent = msg?.serverContent;
            if (!serverContent) return;

            const parts = serverContent?.modelTurn?.parts;
            if (Array.isArray(parts)) {
              for (const part of parts) {
                const b64 = part?.inlineData?.data;
                if (typeof b64 === 'string' && b64.trim().length > 0) {
                  const mime = String(part?.inlineData?.mimeType || '');
                  const rateMatch = mime.match(/rate=(\d+)/i);
                  if (rateMatch) {
                    const parsedRate = Number(rateMatch[1]);
                    if (Number.isFinite(parsedRate) && parsedRate > 0) {
                      detectedSampleRate = parsedRate;
                    }
                  }
                  pcmChunks.push(base64ToUint8Array(b64));
                }
              }
            }

            if (serverContent.turnComplete) {
              finishWithAudio();
            }
          },
          onerror: (event: ErrorEvent) => {
            const errMessage = event?.message || 'WebSocket error';
            recordUniversalLog({
              category: 'ai-flow',
              level: 'error',
              source: 'gemini-live-audio',
              model: GEMINI_LIVE_AUDIO_MODEL,
              message: `Live Audio onerror: ${errMessage}`,
              error: `message=${errMessage}`,
            });
            finishWithError(`Falha na conexão Live API para síntese de voz: ${errMessage}`);
          },
          onclose: (event: CloseEvent) => {
            const code = typeof event?.code === 'number' ? event.code : 1000;
            const reason = event?.reason || '';
            if (!finished) {
              recordUniversalLog({
                category: 'ai-flow',
                level: pcmChunks.length > 0 ? 'info' : 'error',
                source: 'gemini-live-audio',
                model: GEMINI_LIVE_AUDIO_MODEL,
                message: `Live Audio onclose (code=${code}, reason=${reason || 'none'})`,
                error:
                  pcmChunks.length === 0
                    ? `code=${code} | reason=${reason || 'none'}`
                    : undefined,
              });
              if (pcmChunks.length > 0) {
                finishWithAudio();
              } else {
                finishWithError(
                  reason || `Gemini Live API fechou sem áudio (código ${code}).`
                );
              }
            }
          },
        },
      })
      .then((connectedSession) => {
        if (finished) {
          try {
            connectedSession.close();
          } catch {
            // Ignore
          }
          return;
        }
        session = connectedSession;
        session.sendClientContent({
          turns: [
            {
              role: 'user',
              parts: [{ text: cleanText }],
            },
          ],
          turnComplete: true,
        });
      })
      .catch((connectErr: unknown) => {
        const msg = connectErr instanceof Error ? connectErr.message : String(connectErr);
        recordUniversalLog({
          category: 'ai-flow',
          level: 'error',
          source: 'gemini-live-audio',
          model: GEMINI_LIVE_AUDIO_MODEL,
          message: `Live Audio connect failed: ${msg}`,
          error: msg,
        });
        finishWithError(msg);
      });
  });
}

export async function synthesizeSpeechViaGeminiLive(
  textToSpeak: string
): Promise<LiveAudioSynthesisResult> {
  const cleanText = String(textToSpeak || '').trim();
  if (!cleanText) {
    throw new Error('Texto vazio para síntese de voz via Gemini Live API.');
  }

  const creds = await resolveGeminiLiveApiKeys();
  const keysToTry = creds.fallbackKey
    ? [creds.primaryKey, creds.fallbackKey]
    : [creds.primaryKey];

  let lastError: unknown = null;
  for (let i = 0; i < keysToTry.length; i++) {
    try {
      return await runSpeechSynthesisAttempt(keysToTry[i], cleanText);
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Falha na síntese de voz via Gemini Live API.');
}
