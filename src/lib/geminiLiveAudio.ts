import { getAIKeys } from './aiOrchestrator';
import { requestGeminiLiveEphemeralToken } from './geminiLiveTranscribe';

export const GEMINI_LIVE_AUDIO_MODEL = 'models/gemini-3.8-live';

const LIVE_WS_CONSTRAINED_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained';
const LIVE_WS_DIRECT_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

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

export async function synthesizeSpeechViaGeminiLive(
  textToSpeak: string
): Promise<LiveAudioSynthesisResult> {
  const cleanText = String(textToSpeak || '').trim();
  if (!cleanText) {
    throw new Error('Texto vazio para síntese de voz via Gemini Live API.');
  }

  const { geminiApiKey } = getAIKeys();
  const cleanByok = (geminiApiKey || '').trim();

  let wsUrl: string;
  try {
    const tokenRes = await requestGeminiLiveEphemeralToken();
    wsUrl = `${LIVE_WS_CONSTRAINED_URL}?access_token=${encodeURIComponent(tokenRes.token || '')}`;
  } catch (tokenErr) {
    if (!cleanByok) {
      throw tokenErr instanceof Error
        ? tokenErr
        : new Error('Chave Gemini (BYOK) ausente para síntese de voz.');
    }
    wsUrl = `${LIVE_WS_DIRECT_URL}?key=${encodeURIComponent(cleanByok)}`;
  }

  return await new Promise<LiveAudioSynthesisResult>((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pcmChunks: Uint8Array[] = [];
    let detectedSampleRate = 24000;
    let promptSent = false;
    let finished = false;

    const cleanupTimeout = window.setTimeout(() => {
      if (!finished) {
        finished = true;
        try {
          ws.close();
        } catch {
          // Ignore
        }
        if (pcmChunks.length > 0) {
          const wavBase64 = pcm16MonoBytesToWavBase64(pcmChunks, detectedSampleRate);
          if (wavBase64) {
            resolve({
              audioBase64: wavBase64,
              mimeType: 'audio/wav',
              modelUsed: 'gemini-3.8-live',
              upstreamModelUsed: 'gemini-3.8-live',
            });
            return;
          }
        }
        reject(new Error('Tempo limite na síntese de áudio via Gemini Live API.'));
      }
    }, 30000);

    const finishWithError = (errMsg: string) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(cleanupTimeout);
      try {
        ws.close();
      } catch {
        // Ignore
      }
      reject(new Error(errMsg));
    };

    const finishWithAudio = () => {
      if (finished) return;
      finished = true;
      window.clearTimeout(cleanupTimeout);
      try {
        ws.close(1000, 'turn_complete');
      } catch {
        // Ignore
      }

      const wavBase64 = pcm16MonoBytesToWavBase64(pcmChunks, detectedSampleRate);
      if (!wavBase64) {
        reject(new Error('Gemini Live API fechou sem áudio válido retornado.'));
        return;
      }

      resolve({
        audioBase64: wavBase64,
        mimeType: 'audio/wav',
        modelUsed: 'gemini-3.8-live',
        upstreamModelUsed: 'gemini-3.8-live',
      });
    };

    ws.onopen = () => {
      const setupPayload = {
        setup: {
          model: GEMINI_LIVE_AUDIO_MODEL,
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: 'Zephyr',
                },
              },
            },
          },
          systemInstruction: {
            parts: [
              {
                text: 'Você é um leitor neural de alta qualidade em português brasileiro. Leia em voz alta, de forma natural, clara e fiel, exatamente o texto enviado pelo usuário, sem acrescentar comentários ou perguntas extras.',
              },
            ],
          },
        },
      };
      ws.send(JSON.stringify(setupPayload));
    };

    ws.onmessage = async (event) => {
      if (finished) return;
      try {
        const rawStr =
          event.data instanceof Blob
            ? await event.data.text()
            : typeof event.data === 'string'
            ? event.data
            : '';
        if (!rawStr) return;

        const msg = JSON.parse(rawStr);

        if (msg.error) {
          finishWithError(
            `Gemini Live API erro: ${msg.error?.message || JSON.stringify(msg.error)}`
          );
          return;
        }

        if (msg.setupComplete && !promptSent) {
          promptSent = true;
          ws.send(
            JSON.stringify({
              clientContent: {
                turns: [
                  {
                    role: 'user',
                    parts: [{ text: cleanText }],
                  },
                ],
                turnComplete: true,
              },
            })
          );
          return;
        }

        const serverContent = msg.serverContent;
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
      } catch {
        // Ignore malformed control frames
      }
    };

    ws.onerror = () => {
      finishWithError('Falha na conexão WebSocket para síntese de voz via Gemini Live API.');
    };

    ws.onclose = (ev) => {
      if (finished) return;
      if (pcmChunks.length > 0) {
        finishWithAudio();
      } else {
        finishWithError(
          ev?.reason || `Gemini Live API fechou sem áudio (código ${ev?.code || 1000}).`
        );
      }
    };
  });
}
