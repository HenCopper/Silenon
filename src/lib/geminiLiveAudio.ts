import { GoogleGenAI, LiveServerMessage, Modality, Session } from '@google/genai';
import { recordUniversalLog } from './aiTelemetry';
import { resolveGeminiLiveApiKeys } from './geminiLiveTranscribe';
import {
  base64ToUint8Array,
  DEFAULT_LIVE_OUTPUT_SAMPLE_RATE,
  parseSampleRateFromMimeType,
  pcm16MonoBytesToWavBase64,
} from './audioPcmUtils';

export const GEMINI_LIVE_AUDIO_MODEL = 'gemini-3.8-live';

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
    let detectedSampleRate = DEFAULT_LIVE_OUTPUT_SAMPLE_RATE;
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
                  detectedSampleRate = parseSampleRateFromMimeType(
                    part?.inlineData?.mimeType,
                    detectedSampleRate
                  );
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
