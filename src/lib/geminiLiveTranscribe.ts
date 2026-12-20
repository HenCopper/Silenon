import { GoogleGenAI, LiveServerMessage, Modality, Session } from '@google/genai';
import { getAIKeys, recordUniversalLog } from './aiTelemetry';
import { QUAT_LIVE_TRANSCRIBE_MODEL } from './ai/aiTypesAndModels';
import { downsampleTo16kHzPcm16, int16ToBase64 } from './audioPcmUtils';

export const GEMINI_LIVE_TRANSCRIBE_MODEL = QUAT_LIVE_TRANSCRIBE_MODEL;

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
    body: JSON.stringify({}),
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

export async function resolveGeminiLiveApiKeys(): Promise<{
  primaryKey: string;
  fallbackKey: string;
}> {
  const { geminiApiKey } = getAIKeys();
  const cleanByok = (geminiApiKey || '').trim();

  try {
    const tokenRes = await requestGeminiLiveEphemeralToken();
    const token = String(tokenRes.token || '').trim();
    if (token) {
      return {
        primaryKey: token,
        fallbackKey: cleanByok && cleanByok !== token ? cleanByok : '',
      };
    }
  } catch (tokenErr) {
    if (cleanByok) {
      recordUniversalLog({
        category: 'ai-flow',
        level: 'warn',
        source: 'gemini-live-token',
        model: GEMINI_LIVE_TRANSCRIBE_MODEL,
        message: 'Token efêmero indisponível; usando chave BYOK direta no SDK Live.',
        error: tokenErr instanceof Error ? tokenErr.message : String(tokenErr),
      });
      return { primaryKey: cleanByok, fallbackKey: '' };
    }
    throw tokenErr instanceof Error
      ? tokenErr
      : new Error('Chave Gemini (BYOK) ausente para conectar na Gemini Live API.');
  }

  if (cleanByok) {
    return { primaryKey: cleanByok, fallbackKey: '' };
  }
  throw new Error('Chave Gemini (BYOK) ausente para conectar na Gemini Live API.');
}

function connectWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
  onLateResolve?: (value: T) => void
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      reject(new Error(message));
    }, timeoutMs);

    promise
      .then((value) => {
        window.clearTimeout(timer);
        if (timedOut) {
          onLateResolve?.(value);
          return;
        }
        resolve(value);
      })
      .catch((err) => {
        window.clearTimeout(timer);
        if (!timedOut) {
          reject(err);
        }
      });
  });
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
  private session: Session | null = null;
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

    // 1. Valida e obtém token efêmero / BYOK antes de acionar o prompt de permissão do microfone
    const creds = await resolveGeminiLiveApiKeys();
    if (this.isClosed) return;

    // 2. Solicita acesso real ao microfone do dispositivo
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

    // 3. Conecta via SDK oficial @google/genai (ai.live.connect)
    const keysToTry = creds.fallbackKey
      ? [creds.primaryKey, creds.fallbackKey]
      : [creds.primaryKey];

    let connectedSession: Session | null = null;
    let lastError: unknown = null;

    for (let i = 0; i < keysToTry.length; i++) {
      if (this.isClosed) return;
      const activeKey = keysToTry[i];
      try {
        connectedSession = await this.openLiveSession(activeKey);
        break;
      } catch (err) {
        lastError = err;
        recordUniversalLog({
          category: 'ai-flow',
          level: i < keysToTry.length - 1 ? 'warn' : 'error',
          source: 'gemini-live-transcribe',
          model: GEMINI_LIVE_TRANSCRIBE_MODEL,
          message:
            i < keysToTry.length - 1
              ? 'Handshake Live Transcribe falhou com token efêmero; tentando BYOK direta.'
              : 'Falha ao conectar GeminiLiveTranscriber via @google/genai.',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (!connectedSession) {
      this.stop();
      throw lastError instanceof Error
        ? lastError
        : new Error('Falha ao conectar com Gemini Live API para transcrição.');
    }

    if (this.isClosed) {
      try {
        connectedSession.close();
      } catch {
        // Ignore
      }
      return;
    }

    this.session = connectedSession;
    this.isSetupComplete = true;

    try {
      await this.startPcmCaptureLoop(stream);
    } catch (audioErr: unknown) {
      if (!this.isClosed) {
        const msg =
          audioErr instanceof Error && audioErr.message
            ? audioErr.message
            : 'Erro ao inicializar captura PCM de áudio.';
        this.callbacks.onError?.(msg);
        this.stop();
      }
      throw audioErr;
    }

    if (this.isClosed) return;
    this.callbacks.onReady?.();
  }

  private async openLiveSession(activeTokenOrKey: string): Promise<Session> {
    const ai = new GoogleGenAI({
      apiKey: activeTokenOrKey,
      httpOptions: { apiVersion: 'v1beta' },
    });

    let activeSessionRef: Session | null = null;
    let isConnectedAttempt = false;

    const sessionPromise = ai.live.connect({
      model: GEMINI_LIVE_TRANSCRIBE_MODEL,
      config: {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: {},
      },
      callbacks: {
        onopen: () => {
          recordUniversalLog({
            category: 'ai-flow',
            level: 'info',
            source: 'gemini-live-transcribe',
            model: GEMINI_LIVE_TRANSCRIBE_MODEL,
            message: 'Sessão Live Transcribe aberta via @google/genai.',
          });
        },
        onmessage: (message: LiveServerMessage) => {
          if (this.isClosed) return;
          this.handleLiveServerMessage(message);
        },
        onerror: (event: ErrorEvent) => {
          const errMessage = event?.message || 'WebSocket error';
          recordUniversalLog({
            category: 'ai-flow',
            level: 'error',
            source: 'gemini-live-transcribe',
            model: GEMINI_LIVE_TRANSCRIBE_MODEL,
            message: `Live Transcribe onerror: ${errMessage}`,
            error: `message=${errMessage}`,
          });
          if (isConnectedAttempt && !this.isClosed && this.session === activeSessionRef) {
            this.callbacks.onError?.(errMessage);
            this.stop();
          }
        },
        onclose: (event: CloseEvent) => {
          const code = typeof event?.code === 'number' ? event.code : 1000;
          const reason = event?.reason || '';
          const isNormal = code === 1000 && this.isClosed;
          recordUniversalLog({
            category: 'ai-flow',
            level: isNormal ? 'info' : 'warn',
            source: 'gemini-live-transcribe',
            model: GEMINI_LIVE_TRANSCRIBE_MODEL,
            message: `Live Transcribe onclose (code=${code}, reason=${reason || 'none'})`,
            error: !isNormal ? `code=${code} | reason=${reason || 'none'}` : undefined,
          });
          if (isConnectedAttempt && !this.isClosed && this.session === activeSessionRef) {
            if (this.currentTurnBuffer.trim()) {
              this.callbacks.onTurnCommitted?.(this.currentTurnBuffer.trim());
              this.currentTurnBuffer = '';
            }
            this.stop();
            this.callbacks.onClose?.();
          }
        },
      },
    });

    const session = await connectWithTimeout(
      sessionPromise,
      15000,
      'Tempo limite ao conectar com Gemini Live API para transcrição.',
      (lateSession) => {
        try {
          lateSession.close();
        } catch {
          // Ignore late close errors
        }
      }
    );
    activeSessionRef = session;
    isConnectedAttempt = true;
    return session;
  }

  private handleLiveServerMessage(msg: LiveServerMessage): void {
    const serverContent = msg?.serverContent as any;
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
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const audioCtx = new AudioCtx({ sampleRate: 16000 });
    this.audioContext = audioCtx;

    const isAborted = () =>
      this.isClosed || this.audioContext !== audioCtx || audioCtx.state === 'closed';

    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }

    if (isAborted()) return;

    const source = audioCtx.createMediaStreamSource(stream);
    this.sourceNode = source;

    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;
    this.silentGainNode = silentGain;

    const emitPcmFrame = (floatSamples: Float32Array) => {
      if (this.isClosed || !this.isSetupComplete || !this.session) {
        return;
      }
      const pcm16 = downsampleTo16kHzPcm16(floatSamples, audioCtx.sampleRate);
      if (pcm16.length === 0) return;
      const base64Audio = int16ToBase64(pcm16);
      try {
        this.session.sendRealtimeInput({
          audio: {
            mimeType: 'audio/pcm;rate=16000',
            data: base64Audio,
          },
        });
      } catch {
        // Ignore send errors on closing session
      }
    };

    if (audioCtx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        const blob = new Blob([AUDIO_WORKLET_PROCESSOR_CODE], {
          type: 'application/javascript',
        });
        const blobUrl = URL.createObjectURL(blob);
        this.workletBlobUrl = blobUrl;
        await audioCtx.audioWorklet.addModule(blobUrl);

        if (isAborted()) return;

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
        if (this.workletBlobUrl) {
          try {
            URL.revokeObjectURL(this.workletBlobUrl);
          } catch {
            // Ignore
          }
          this.workletBlobUrl = null;
        }
        if (isAborted()) return;
        // Fallback to ScriptProcessorNode below
      }
    }

    if (isAborted()) return;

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

    if (this.session) {
      try {
        this.session.close();
      } catch {
        // Ignore
      }
      this.session = null;
    }
  }
}
