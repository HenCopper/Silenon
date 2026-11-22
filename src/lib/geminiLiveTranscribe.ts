import { getAIKeys } from './aiOrchestrator';

export const GEMINI_LIVE_TRANSCRIBE_MODEL = 'models/gemini-3.5-transcribe-live';

const LIVE_WS_CONSTRAINED_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained';
const LIVE_WS_DIRECT_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

export interface LiveTokenResult {
  token?: string;
  hasClientByokKey?: boolean;
  error?: string;
}

export async function requestGeminiLiveEphemeralToken(): Promise<LiveTokenResult> {
  const { geminiApiKey } = getAIKeys();
  const cleanKey = (geminiApiKey || '').trim();

  const response = await fetch('/api/gemini/live-token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cleanKey ? { 'x-gemini-api-key': cleanKey } : {}),
    },
    body: JSON.stringify(cleanKey ? { apiKey: cleanKey } : {}),
  });

  const text = await response.text().catch(() => '');
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!response.ok || !data?.token) {
    throw new Error(
      data?.error ||
        `Falha ao gerar token efêmero da Gemini Live API (HTTP ${response.status}).`
    );
  }

  return {
    token: String(data.token),
    hasClientByokKey: Boolean(data.hasClientByokKey),
  };
}

function downsampleTo16kHzPcm16(input: Float32Array, sourceRate: number): Int16Array {
  if (sourceRate === 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const clamped = Math.max(-1, Math.min(1, input[i]));
      out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
    return out;
  }

  const ratio = sourceRate / 16000;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const result = new Int16Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.min(input.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i];
      count++;
    }
    const avg = count > 0 ? accum / count : 0;
    const clamped = Math.max(-1, Math.min(1, avg));
    result[offsetResult] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }

  return result;
}

function int16ToBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return window.btoa(binary);
}

const AUDIO_WORKLET_PROCESSOR_CODE = `
class SilenonPcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs && inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const channelData = new Float32Array(input[0]);
      this.port.postMessage(channelData, [channelData.buffer]);
    }
    return true;
  }
}
registerProcessor('silenon-pcm-capture-processor', SilenonPcmCaptureProcessor);
`;

export interface GeminiLiveTranscriberCallbacks {
  onTranscriptDelta?: (text: string) => void;
  onTurnCommitted?: (text: string) => void;
  onReady?: () => void;
  onClose?: () => void;
  onError?: (friendlyOrTechnicalMsg: string) => void;
}

export class GeminiLiveTranscriber {
  private ws: WebSocket | null = null;
  private mediaStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptProcessor: ScriptProcessorNode | null = null;
  private silentGainNode: GainNode | null = null;
  private workletBlobUrl: string | null = null;
  private isClosed = false;
  private isSetupComplete = false;
  private currentTurnBuffer = '';
  private callbacks: GeminiLiveTranscriberCallbacks;

  constructor(callbacks: GeminiLiveTranscriberCallbacks) {
    this.callbacks = callbacks;
  }

  public async start(): Promise<void> {
    if (typeof window === 'undefined') {
      throw new Error('Ambiente sem suporte a captura de áudio.');
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new Error('Captura de microfone indisponível neste navegador.');
    }

    this.isClosed = false;
    this.isSetupComplete = false;
    this.currentTurnBuffer = '';

    // 1. Solicita acesso real ao microfone do dispositivo
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    if (this.isClosed) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.mediaStream = stream;

    // 2. Obtém token efêmero no servidor (ou fallback BYOK direta)
    const { geminiApiKey } = getAIKeys();
    const cleanByok = (geminiApiKey || '').trim();

    let wsUrl: string;
    try {
      const tokenRes = await requestGeminiLiveEphemeralToken();
      wsUrl = `${LIVE_WS_CONSTRAINED_URL}?access_token=${encodeURIComponent(tokenRes.token || '')}`;
    } catch (tokenErr) {
      if (!cleanByok) {
        this.stop();
        throw tokenErr;
      }
      wsUrl = `${LIVE_WS_DIRECT_URL}?key=${encodeURIComponent(cleanByok)}`;
    }

    if (this.isClosed) return;

    // 3. Abre WebSocket bidirecional com Gemini Live API (models/gemini-3.5-transcribe-live)
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      let settled = false;

      const connectTimeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          this.stop();
          reject(new Error('Tempo limite ao conectar com Gemini Live API para transcrição.'));
        }
      }, 15000);

      ws.onopen = () => {
        if (this.isClosed) {
          window.clearTimeout(connectTimeout);
          ws.close();
          return;
        }
        const setupPayload = {
          setup: {
            model: GEMINI_LIVE_TRANSCRIBE_MODEL,
            generationConfig: {
              responseModalities: ['TEXT'],
            },
            inputAudioTranscription: {
              languageCodes: ['pt-BR'],
            },
          },
        };
        ws.send(JSON.stringify(setupPayload));
      };

      ws.onmessage = async (event) => {
        if (this.isClosed) return;
        try {
          const rawStr =
            event.data instanceof Blob
              ? await event.data.text()
              : typeof event.data === 'string'
              ? event.data
              : '';
          if (!rawStr) return;

          const msg = JSON.parse(rawStr);

          if (msg.setupComplete && !this.isSetupComplete) {
            this.isSetupComplete = true;
            window.clearTimeout(connectTimeout);
            if (!settled) {
              settled = true;
              this.startPcmCaptureLoop(stream).catch((audioErr) => {
                this.callbacks.onError?.(
                  audioErr?.message || 'Erro ao inicializar captura PCM de áudio.'
                );
                this.stop();
              });
              this.callbacks.onReady?.();
              resolve();
            }
            return;
          }

          if (msg.error) {
            const errMessage = msg.error?.message || JSON.stringify(msg.error);
            if (!settled) {
              settled = true;
              window.clearTimeout(connectTimeout);
              this.stop();
              reject(new Error(errMessage));
            } else {
              this.callbacks.onError?.(errMessage);
            }
            return;
          }

          const serverContent = msg.serverContent;
          if (!serverContent) return;

          const transcriptionText =
            typeof serverContent?.inputTranscription?.text === 'string'
              ? serverContent.inputTranscription.text
              : typeof serverContent?.interimInputTranscription?.text === 'string'
              ? serverContent.interimInputTranscription.text
              : '';

          if (transcriptionText) {
            this.handleIncomingTranscriptChunk(transcriptionText);
          }

          if (serverContent.turnComplete || serverContent.generationComplete) {
            const committed = this.currentTurnBuffer.trim();
            if (committed) {
              this.currentTurnBuffer = '';
              this.callbacks.onTurnCommitted?.(committed);
            }
          }
        } catch {
          // Ignore non-JSON control frames
        }
      };

      ws.onerror = () => {
        window.clearTimeout(connectTimeout);
        const msg = 'Falha na conexão WebSocket com Gemini Live API.';
        if (!settled) {
          settled = true;
          this.stop();
          reject(new Error(msg));
        } else if (!this.isClosed) {
          this.callbacks.onError?.(msg);
          this.stop();
        }
      };

      ws.onclose = (ev) => {
        window.clearTimeout(connectTimeout);
        if (!settled) {
          settled = true;
          const reason = ev?.reason || `Conexão Live API encerrada (código ${ev?.code || 1000}).`;
          this.stop();
          reject(new Error(reason));
        } else if (!this.isClosed) {
          if (this.currentTurnBuffer.trim()) {
            this.callbacks.onTurnCommitted?.(this.currentTurnBuffer.trim());
            this.currentTurnBuffer = '';
          }
          this.stop();
          this.callbacks.onClose?.();
        }
      };
    });
  }

  private handleIncomingTranscriptChunk(chunk: string): void {
    const clean = chunk.replace(/\s+/g, ' ');
    if (!clean.trim()) return;

    const currentTrim = this.currentTurnBuffer.trim();
    const chunkTrim = clean.trim();

    if (!currentTrim) {
      this.currentTurnBuffer = chunkTrim;
    } else if (chunkTrim.toLowerCase().startsWith(currentTrim.toLowerCase())) {
      this.currentTurnBuffer = chunkTrim;
    } else if (!currentTrim.toLowerCase().endsWith(chunkTrim.toLowerCase())) {
      this.currentTurnBuffer = `${currentTrim} ${chunkTrim}`.replace(/\s+/g, ' ').trim();
    }

    this.callbacks.onTranscriptDelta?.(this.currentTurnBuffer);
  }

  private async startPcmCaptureLoop(stream: MediaStream): Promise<void> {
    if (this.isClosed) return;

    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const audioCtx = new AudioCtx({ sampleRate: 16000 });
    this.audioContext = audioCtx;
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }

    const source = audioCtx.createMediaStreamSource(stream);
    this.sourceNode = source;

    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;
    this.silentGainNode = silentGain;

    const emitPcmFrame = (floatSamples: Float32Array) => {
      if (
        this.isClosed ||
        !this.isSetupComplete ||
        !this.ws ||
        this.ws.readyState !== WebSocket.OPEN
      ) {
        return;
      }
      const pcm16 = downsampleTo16kHzPcm16(floatSamples, audioCtx.sampleRate);
      if (pcm16.length === 0) return;
      const base64Audio = int16ToBase64(pcm16);
      this.ws.send(
        JSON.stringify({
          realtimeInput: {
            audio: {
              mimeType: 'audio/pcm;rate=16000',
              data: base64Audio,
            },
          },
        })
      );
    };

    if (audioCtx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        const blob = new Blob([AUDIO_WORKLET_PROCESSOR_CODE], {
          type: 'application/javascript',
        });
        const blobUrl = URL.createObjectURL(blob);
        this.workletBlobUrl = blobUrl;
        await audioCtx.audioWorklet.addModule(blobUrl);

        if (this.isClosed) return;

        const workletNode = new AudioWorkletNode(audioCtx, 'silenon-pcm-capture-processor');
        this.workletNode = workletNode;
        workletNode.port.onmessage = (e: MessageEvent<Float32Array>) => {
          if (e.data instanceof Float32Array) {
            emitPcmFrame(e.data);
          }
        };
        source.connect(workletNode);
        workletNode.connect(silentGain);
        silentGain.connect(audioCtx.destination);
        return;
      } catch {
        // Fallback to ScriptProcessorNode below
      }
    }

    const processor = audioCtx.createScriptProcessor(4096, 1, 1);
    this.scriptProcessor = processor;
    processor.onaudioprocess = (event: AudioProcessingEvent) => {
      const channel = event.inputBuffer.getChannelData(0);
      emitPcmFrame(channel);
    };
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(audioCtx.destination);
  }

  public stop(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.isSetupComplete = false;

    if (this.currentTurnBuffer.trim()) {
      const pending = this.currentTurnBuffer.trim();
      this.currentTurnBuffer = '';
      try {
        this.callbacks.onTurnCommitted?.(pending);
      } catch {
        // Ignore
      }
    }

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // Ignore
      }
      this.workletNode = null;
    }

    if (this.scriptProcessor) {
      try {
        this.scriptProcessor.onaudioprocess = null;
        this.scriptProcessor.disconnect();
      } catch {
        // Ignore
      }
      this.scriptProcessor = null;
    }

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore
      }
      this.sourceNode = null;
    }

    if (this.silentGainNode) {
      try {
        this.silentGainNode.disconnect();
      } catch {
        // Ignore
      }
      this.silentGainNode = null;
    }

    if (this.audioContext) {
      try {
        void this.audioContext.close();
      } catch {
        // Ignore
      }
      this.audioContext = null;
    }

    if (this.workletBlobUrl) {
      try {
        URL.revokeObjectURL(this.workletBlobUrl);
      } catch {
        // Ignore
      }
      this.workletBlobUrl = null;
    }

    if (this.mediaStream) {
      try {
        this.mediaStream.getTracks().forEach((track) => track.stop());
      } catch {
        // Ignore
      }
      this.mediaStream = null;
    }

    if (this.ws) {
      try {
        if (
          this.ws.readyState === WebSocket.OPEN ||
          this.ws.readyState === WebSocket.CONNECTING
        ) {
          this.ws.close(1000, 'client_stop');
        }
      } catch {
        // Ignore
      }
      this.ws = null;
    }
  }
}
