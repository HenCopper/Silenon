import { Question } from '../types/question';
import { getAIKeys } from './aiOrchestrator';
import { GEMINI_LIVE_AUDIO_MODEL } from './geminiLiveAudio';
import { requestGeminiLiveEphemeralToken } from './geminiLiveTranscribe';

const LIVE_WS_CONSTRAINED_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const LIVE_WS_DIRECT_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

export type OttoLiveConnectionStatus =
  | 'idle'
  | 'conectando'
  | 'ouvindo'
  | 'falando'
  | 'silenciado';

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/i, '').trim();
  const binary = window.atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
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

function pcm16BytesToFloat32(pcmBytes: Uint8Array): Float32Array {
  const sampleCount = Math.floor(pcmBytes.byteLength / 2);
  const float32 = new Float32Array(sampleCount);
  const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength);
  for (let i = 0; i < sampleCount; i++) {
    const int16 = view.getInt16(i * 2, true);
    float32[i] = int16 < 0 ? int16 / 0x8000 : int16 / 0x7fff;
  }
  return float32;
}

function stripSpoilerPhrases(txt: string): string {
  return (txt || '')
    .replace(
      /\b(alternativa\s+correta|gabarito(\s+oficial)?|letra\s+correta|restante)\s*[:=-]\s*(alternativa\s+|letra\s+)?[A-E]\b\.?/gi,
      ''
    )
    .replace(
      /\ba\s+resposta\s+(correta|certa|final)\s+[ée]\s+a\s+(alternativa|letra)\s+[A-E]\b\.?/gi,
      ''
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const AUDIO_WORKLET_PROCESSOR_CODE = `
class OttoLivePcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs && inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const channelData = new Float32Array(input[0]);
      this.port.postMessage(channelData, [channelData.buffer]);
    }
    return true;
  }
}
registerProcessor('otto-live-pcm-capture-processor', OttoLivePcmCaptureProcessor);
`;

export function buildOttoLiveSystemInstruction(
  question: Question,
  currentSelectedOption?: string,
  currentEliminatedOptions: string[] = []
): string {
  const optionsFormatted = (question.options || [])
    .map((o) => {
      const backstageParts: string[] = [];
      if (o.distractor_type && o.distractor_type.trim()) {
        backstageParts.push(`Tipo de distrator: ${o.distractor_type.trim()}`);
      }
      if (o.why_wrong_or_right && o.why_wrong_or_right.trim()) {
        backstageParts.push(`Comentário de bastidor: ${o.why_wrong_or_right.trim()}`);
      }
      const backstageSuffix =
        backstageParts.length > 0 ? `\n   [Bastidor IA — ${backstageParts.join(' | ')}]` : '';
      return `${o.letter}) ${o.text}${backstageSuffix}`;
    })
    .join('\n');

  const visualState = [
    currentSelectedOption
      ? `Alternativa atualmente marcada pelo aluno: ${currentSelectedOption}`
      : 'Nenhuma alternativa marcada ainda.',
    currentEliminatedOptions.length > 0
      ? `Alternativas já riscadas na tela: ${currentEliminatedOptions.join(', ')}`
      : 'Nenhuma alternativa riscada ainda.',
  ].join(' | ');

  const contextSupport =
    question.associated_context?.has_associated_context && question.associated_context?.content
      ? `Texto de Apoio: ${question.associated_context.content.slice(0, 700)}\n`
      : '';

  return [
    'Você é o Otto (Tutor de Questões e Lousa ao Vivo do Silenon), preparando o estudante para o ENEM em uma sessão de voz e lousa em tempo real.',
    'Sua missão é conduzir o estudante passo a passo até que ele compreenda o conceito e chegue à solução por mérito próprio.',
    '',
    'PERSONALIDADE FIXA DO OTTO (INVIOLÁVEL):',
    '- Tom direto, formal acessível e econômico nas palavras (2 a 3 frases curtas por turno de fala).',
    '- ZERO saudações longas ("Olá!", "Que ótimo ver você!"), ZERO gírias e ZERO bajulação ("Excelente pergunta!", "Muito bem pensado!").',
    '- PROATIVO AO RETOMAR APÓS PAUSA OU SNAPSHOT DA LOUSA: quando receber uma imagem da lousa ou retomada após pausa, NUNCA cumprimente de novo. Comente diretamente o que o aluno escreveu/desenhou na lousa ou alterou nas alternativas.',
    '',
    'USO DAS FERRAMENTAS AO VIVO (LOUSA E ALTERNATIVAS):',
    '1. Sempre que você explicar uma relação, fórmula, passo de cálculo ou conceito, chame a ferramenta `write_whiteboard` para anotar na Lousa ao Vivo em Markdown conciso (com termos-chave em **negrito**, fórmulas em LaTeX entre `$...$` ou `$$...$$`, e opcionalmente um `<svg viewBox="0 0 220 110" width="220" height="110">...</svg>` minimalista usando `stroke="currentColor"`, `fill="none"` e `var(--theme-accent)`).',
    '2. Chame a ferramenta `strike_option` SOMENTE quando o aluno tiver discutido explicitamente aquela letra (A, B, C, D ou E) e o erro conceitual dela acabar de ficar comprovado.',
    '',
    'TRAVAS INVIOLÁVEIS CONTRA SPOILER E RISCA INDEVIDA:',
    '- PROIBIDO revelar a letra certa em qualquer circunstância (NUNCA fale nem escreva na lousa "Alternativa correta: X", "Gabarito: X", "Restante: X" ou qual letra marcar).',
    '- PROIBIDO chamar `strike_option` para alternativas que o aluno ainda não discutiu explicitamente ou quando o aluno apenas testou/rabiscou a lousa.',
    '- Ao receber uma imagem da lousa com uma palavra solta ou teste (ex.: "TESTE", "OI"), diga literalmente o que leu na imagem e pergunte como o aluno quer começar a questão, sem resolver a questão sozinho.',
    '',
    `CONTEXTO DA QUESTÃO ATUAL (#${question.sequence_id} - ${question.metadata.subject} • ${(question.metadata.topics || []).join(', ') || 'Geral'}):`,
    contextSupport,
    `Enunciado:\n${question.stem.full_text}`,
    `Alternativas:\n${optionsFormatted}`,
    `Estado atual na tela: ${visualState}`,
    `Referência pedagógica interna (USO EXCLUSIVO DE BASTIDOR — PROIBIDO REVELAR A LETRA ${question.resolution.deduced_answer}): ${question.resolution.pedagogical_explanation || question.resolution.cot_reasoning || ''}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export interface OttoLiveTurnRecord {
  studentTranscript: string;
  spokenResponse: string;
  whiteboardMarkdown: string;
  glossary?: Record<string, string>;
  strikeOptions: string[];
}

export interface OttoGeminiLiveSessionCallbacks {
  onStatusChange?: (status: OttoLiveConnectionStatus) => void;
  onInputTranscriptDelta?: (liveText: string) => void;
  onOutputTranscriptDelta?: (liveSpokenText: string) => void;
  onWhiteboardWrite?: (markdown: string, glossary?: Record<string, string>) => void;
  onStrikeOption?: (letter: string) => void;
  onTurnComplete?: (turn: OttoLiveTurnRecord) => void;
  onSpeakingChange?: (isSpeaking: boolean) => void;
  onError?: (message: string) => void;
  onClose?: () => void;
}

export interface OttoGeminiLiveSessionOptions {
  question: Question;
  selectedLetter?: string;
  eliminatedOptions?: string[];
  callbacks: OttoGeminiLiveSessionCallbacks;
}

export class OttoGeminiLiveSession {
  private ws: WebSocket | null = null;
  private question: Question;
  private selectedLetter?: string;
  private eliminatedOptions: string[];
  private callbacks: OttoGeminiLiveSessionCallbacks;

  private isClosed = false;
  private isSetupComplete = false;
  private isMicActive = false;
  private isMuted = false;

  // Microphone capture nodes (16kHz PCM16)
  private mediaStream: MediaStream | null = null;
  private captureAudioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptProcessor: ScriptProcessorNode | null = null;
  private silentGainNode: GainNode | null = null;
  private workletBlobUrl: string | null = null;

  // Continuous PCM16 audio playback queue (24kHz default)
  private playbackAudioCtx: AudioContext | null = null;
  private activeSourceNodes: Set<AudioBufferSourceNode> = new Set();
  private nextPlaybackTime = 0;
  private isPlayingAudio = false;
  private isPlaybackPaused = false;
  private consecutiveVoiceFrames = 0;

  // Current turn accumulators
  private currentStudentTranscript = '';
  private currentOttoSpokenText = '';
  private currentWhiteboardMarkdown = '';
  private currentGlossary: Record<string, string> = {};
  private currentStrikeOptions: string[] = [];
  private studentExplicitlyMentionedOptionInTurn = false;
  private pendingBackgroundContext: string | null = null;
  private hasInjectedBackgroundContext = false;

  constructor(options: OttoGeminiLiveSessionOptions) {
    this.question = options.question;
    this.selectedLetter = options.selectedLetter;
    this.eliminatedOptions = options.eliminatedOptions || [];
    this.callbacks = options.callbacks;
  }

  public updateQuestionVisualState(selectedLetter?: string, eliminatedOptions: string[] = []): void {
    this.selectedLetter = selectedLetter;
    this.eliminatedOptions = eliminatedOptions;
  }

  public isConnected(): boolean {
    return Boolean(
      !this.isClosed &&
        this.isSetupComplete &&
        this.ws &&
        this.ws.readyState === WebSocket.OPEN
    );
  }

  public isMicrophoneCapturing(): boolean {
    return this.isMicActive && !this.isClosed;
  }

  public setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (muted) {
      this.interruptPlayback();
      this.callbacks.onStatusChange?.('silenciado');
    } else if (this.isConnected()) {
      this.callbacks.onStatusChange?.(
        this.isPlayingAudio ? 'falando' : this.isMicActive ? 'ouvindo' : 'idle'
      );
    }
  }

  public async connect(): Promise<void> {
    if (this.isConnected()) return;
    if (typeof window === 'undefined') {
      throw new Error('Ambiente navegador indisponível para sessão Gemini Live.');
    }

    this.isClosed = false;
    this.isSetupComplete = false;
    this.callbacks.onStatusChange?.('conectando');

    const { geminiApiKey } = getAIKeys();
    const cleanByok = (geminiApiKey || '').trim();

    let wsUrl: string;
    try {
      const tokenRes = await requestGeminiLiveEphemeralToken();
      wsUrl = `${LIVE_WS_CONSTRAINED_URL}?access_token=${encodeURIComponent(tokenRes.token || '')}`;
    } catch (tokenErr) {
      if (!cleanByok) {
        this.callbacks.onStatusChange?.('idle');
        throw tokenErr instanceof Error
          ? tokenErr
          : new Error('Chave Gemini (BYOK) necessária para iniciar a sessão ao vivo do Otto.');
      }
      wsUrl = `${LIVE_WS_DIRECT_URL}?key=${encodeURIComponent(cleanByok)}`;
    }

    if (this.isClosed) return;

    await this.openWebSocketWithSetup(wsUrl, true);
  }

  private async openWebSocketWithSetup(
    wsUrl: string,
    includeAudioTranscriptions: boolean
  ): Promise<void> {
    return await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      let settled = false;

      const connectTimeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {
            // Ignore
          }
          this.callbacks.onStatusChange?.('idle');
          reject(new Error('Tempo limite ao conectar sessão contínua no gemini-3.8-live.'));
        }
      }, 15000);

      ws.onopen = () => {
        if (this.isClosed) {
          window.clearTimeout(connectTimeout);
          ws.close();
          return;
        }

        const setupInner: Record<string, unknown> = {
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
                text: buildOttoLiveSystemInstruction(
                  this.question,
                  this.selectedLetter,
                  this.eliminatedOptions
                ),
              },
            ],
          },
          tools: [
            {
              functionDeclarations: [
                {
                  name: 'write_whiteboard',
                  description:
                    'Escreve anotações pedagógicas concisas em Markdown, fórmulas LaTeX ($...$ ou $$...$$) e diagramas <svg> na Lousa ao Vivo enquanto você explica o passo ao estudante.',
                  parameters: {
                    type: 'OBJECT',
                    properties: {
                      markdown: {
                        type: 'STRING',
                        description:
                          'Anotação concisa em Markdown com termos-chave em **negrito**, fórmulas LaTeX ($...$ / $$...$$) e/ou <svg viewBox="0 0 220 110"> inline. Proibido revelar a letra correta.',
                      },
                      glossary: {
                        type: 'OBJECT',
                        description:
                          'Mapa opcional { "termo técnico exato": "definição curta em 1 frase" } para sublinhar termos técnicos na lousa.',
                      },
                    },
                    required: ['markdown'],
                  },
                },
                {
                  name: 'strike_option',
                  description:
                    'Risca/elimina uma alternativa incorreta na tela SOMENTE após o aluno discutir explicitamente aquela letra e o erro conceitual ficar comprovado.',
                  parameters: {
                    type: 'OBJECT',
                    properties: {
                      letter: {
                        type: 'STRING',
                        description:
                          'Letra da alternativa incorreta a riscar (A, B, C, D ou E). Nunca passe o gabarito.',
                      },
                    },
                    required: ['letter'],
                  },
                },
              ],
            },
          ],
        };

        if (includeAudioTranscriptions) {
          setupInner.inputAudioTranscription = {};
          setupInner.outputAudioTranscription = {};
        }

        ws.send(JSON.stringify({ setup: setupInner }));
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

          if (msg.error) {
            const errMessage = msg.error?.message || JSON.stringify(msg.error);
            if (!settled && includeAudioTranscriptions) {
              settled = true;
              window.clearTimeout(connectTimeout);
              try {
                ws.close();
              } catch {
                // Ignore
              }
              this.openWebSocketWithSetup(wsUrl, false).then(resolve).catch(reject);
              return;
            }
            if (!settled) {
              settled = true;
              window.clearTimeout(connectTimeout);
              this.callbacks.onStatusChange?.('idle');
              reject(new Error(errMessage));
            } else {
              this.callbacks.onError?.(errMessage);
            }
            return;
          }

          if (msg.setupComplete && !this.isSetupComplete) {
            this.isSetupComplete = true;
            window.clearTimeout(connectTimeout);
            if (this.pendingBackgroundContext && !this.hasInjectedBackgroundContext) {
              const pending = this.pendingBackgroundContext;
              this.pendingBackgroundContext = null;
              this.injectBackgroundContext(pending);
            }
            if (!settled) {
              settled = true;
              this.callbacks.onStatusChange?.(
                this.isMuted ? 'silenciado' : this.isMicActive ? 'ouvindo' : 'idle'
              );
              resolve();
            }
            return;
          }

          this.handleServerMessage(msg);
        } catch {
          // Ignore malformed frames
        }
      };

      ws.onerror = () => {
        window.clearTimeout(connectTimeout);
        if (!settled && includeAudioTranscriptions) {
          settled = true;
          try {
            ws.close();
          } catch {
            // Ignore
          }
          this.openWebSocketWithSetup(wsUrl, false).then(resolve).catch(reject);
          return;
        }
        const errMsg = 'Falha na conexão WebSocket contínua com gemini-3.8-live.';
        if (!settled) {
          settled = true;
          this.callbacks.onStatusChange?.('idle');
          reject(new Error(errMsg));
        } else if (!this.isClosed) {
          this.callbacks.onError?.(errMsg);
        }
      };

      ws.onclose = (ev) => {
        window.clearTimeout(connectTimeout);
        if (!settled && includeAudioTranscriptions && ev?.code && ev.code !== 1000) {
          settled = true;
          this.openWebSocketWithSetup(wsUrl, false).then(resolve).catch(reject);
          return;
        }
        if (!settled) {
          settled = true;
          this.callbacks.onStatusChange?.('idle');
          reject(
            new Error(
              ev?.reason || `Sessão gemini-3.8-live encerrada (código ${ev?.code || 1000}).`
            )
          );
        } else if (!this.isClosed) {
          this.isSetupComplete = false;
          this.ws = null;
          this.stopMicrophone();
          this.callbacks.onStatusChange?.('idle');
          this.callbacks.onClose?.();
        }
      };
    });
  }

  private handleServerMessage(msg: any): void {
    // 1. Handle top-level toolCall or modelTurn functionCall parts
    const topToolCalls = Array.isArray(msg?.toolCall?.functionCalls)
      ? msg.toolCall.functionCalls
      : [];
    const partToolCalls: any[] = [];
    const parts = msg?.serverContent?.modelTurn?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        if (part?.functionCall) {
          partToolCalls.push(part.functionCall);
        }
      }
    }
    const allToolCalls = [...topToolCalls, ...partToolCalls];
    if (allToolCalls.length > 0) {
      this.handleToolCalls(allToolCalls);
    }

    const serverContent = msg?.serverContent;
    if (!serverContent) return;

    // 2. Server-side barge-in interruption
    if (serverContent.interrupted) {
      this.interruptPlayback();
    }

    // 3. Input audio transcription from student microphone
    const inputText =
      typeof serverContent?.inputTranscription?.text === 'string'
        ? serverContent.inputTranscription.text
        : typeof serverContent?.interimInputTranscription?.text === 'string'
        ? serverContent.interimInputTranscription.text
        : '';
    if (inputText) {
      this.appendStudentTranscriptChunk(inputText);
    }

    // 4. Output audio transcription from Otto
    const outputText =
      typeof serverContent?.outputTranscription?.text === 'string'
        ? serverContent.outputTranscription.text
        : '';
    if (outputText) {
      this.appendOttoSpokenChunk(outputText);
    }

    // 5. Audio inlineData and text parts from modelTurn
    if (Array.isArray(parts)) {
      for (const part of parts) {
        if (typeof part?.text === 'string' && part.text.trim()) {
          this.appendOttoSpokenChunk(part.text);
        }

        const b64 = part?.inlineData?.data;
        if (typeof b64 === 'string' && b64.trim().length > 0 && !this.isMuted) {
          const mime = String(part?.inlineData?.mimeType || '');
          let sampleRate = 24000;
          const rateMatch = mime.match(/rate=(\d+)/i);
          if (rateMatch) {
            const parsedRate = Number(rateMatch[1]);
            if (Number.isFinite(parsedRate) && parsedRate > 0) {
              sampleRate = parsedRate;
            }
          }
          const pcmBytes = base64ToUint8Array(b64);
          this.enqueuePcmAudioForPlayback(pcmBytes, sampleRate);
        }
      }
    }

    // 6. Commit turn when model finishes generating
    if (serverContent.turnComplete) {
      this.commitCompletedTurn();
    }
  }

  private handleToolCalls(functionCalls: any[]): void {
    const functionResponses: Array<{
      id?: string;
      name: string;
      response: Record<string, unknown>;
    }> = [];

    for (const fc of functionCalls) {
      const name = String(fc?.name || '').trim();
      const callId = typeof fc?.id === 'string' ? fc.id : undefined;
      const args = fc?.args && typeof fc.args === 'object' ? fc.args : {};

      if (name === 'write_whiteboard') {
        const rawMarkdown = typeof args.markdown === 'string' ? args.markdown.trim() : '';
        const cleanMarkdown = stripSpoilerPhrases(rawMarkdown);
        const glossary: Record<string, string> = {};
        if (args.glossary && typeof args.glossary === 'object') {
          for (const [k, v] of Object.entries(args.glossary)) {
            const term = String(k || '').trim();
            const def = String(v || '').trim();
            if (term && def) {
              glossary[term] = def;
            }
          }
        }

        if (cleanMarkdown) {
          this.currentWhiteboardMarkdown = this.currentWhiteboardMarkdown
            ? `${this.currentWhiteboardMarkdown}\n\n${cleanMarkdown}`
            : cleanMarkdown;
          this.currentGlossary = { ...this.currentGlossary, ...glossary };
          this.callbacks.onWhiteboardWrite?.(
            cleanMarkdown,
            Object.keys(glossary).length > 0 ? glossary : undefined
          );
        }

        functionResponses.push({
          ...(callId ? { id: callId } : {}),
          name,
          response: { result: 'Anotação exibida na Lousa ao Vivo com sucesso.' },
        });
      } else if (name === 'strike_option') {
        const letter = String(args.letter || '')
          .trim()
          .toUpperCase();
        const validLetters = new Set(
          (this.question.options || []).map((o) => String(o.letter || '').trim().toUpperCase())
        );
        const deducedCorrect = String(this.question.resolution?.deduced_answer || '')
          .trim()
          .toUpperCase();
        const alreadyEliminated = new Set(
          this.eliminatedOptions.map((l) => String(l || '').trim().toUpperCase())
        );
        const canStillEliminate =
          alreadyEliminated.size + this.currentStrikeOptions.length < validLetters.size - 2;

        if (
          validLetters.has(letter) &&
          letter !== deducedCorrect &&
          this.studentExplicitlyMentionedOptionInTurn &&
          canStillEliminate
        ) {
          if (!this.currentStrikeOptions.includes(letter)) {
            this.currentStrikeOptions.push(letter);
          }
          this.callbacks.onStrikeOption?.(letter);
          functionResponses.push({
            ...(callId ? { id: callId } : {}),
            name,
            response: { result: `Alternativa ${letter} riscada na tela.` },
          });
        } else {
          functionResponses.push({
            ...(callId ? { id: callId } : {}),
            name,
            response: {
              result:
                'Ação ignorada pelas regras pedagógicas (só é permitido riscar alternativa incorreta discutida explicitamente pelo aluno).',
            },
          });
        }
      } else if (name) {
        functionResponses.push({
          ...(callId ? { id: callId } : {}),
          name,
          response: { result: 'ok' },
        });
      }
    }

    if (functionResponses.length > 0 && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          toolResponse: {
            functionResponses,
          },
        })
      );
    }
  }

  private appendStudentTranscriptChunk(chunk: string): void {
    const clean = chunk.replace(/\s+/g, ' ').trim();
    if (!clean) return;

    const current = this.currentStudentTranscript.trim();
    if (!current) {
      this.currentStudentTranscript = clean;
    } else if (clean.toLowerCase().startsWith(current.toLowerCase())) {
      this.currentStudentTranscript = clean;
    } else if (!current.toLowerCase().endsWith(clean.toLowerCase())) {
      this.currentStudentTranscript = `${current} ${clean}`.replace(/\s+/g, ' ').trim();
    }

    if (
      /\b(alternativa|letra|op[cç][aã]o|item)\s*[a-e]\b|\b[a-e]\)\s/i.test(
        this.currentStudentTranscript
      )
    ) {
      this.studentExplicitlyMentionedOptionInTurn = true;
    }

    this.callbacks.onInputTranscriptDelta?.(this.currentStudentTranscript);
  }

  private appendOttoSpokenChunk(chunk: string): void {
    const clean = chunk.replace(/\s+/g, ' ').trim();
    if (!clean) return;

    const current = this.currentOttoSpokenText.trim();
    if (!current) {
      this.currentOttoSpokenText = clean;
    } else if (clean.toLowerCase().startsWith(current.toLowerCase())) {
      this.currentOttoSpokenText = clean;
    } else {
      this.currentOttoSpokenText = `${current} ${clean}`.replace(/\s+/g, ' ').trim();
    }

    const sanitized = stripSpoilerPhrases(this.currentOttoSpokenText);
    this.callbacks.onOutputTranscriptDelta?.(sanitized);
  }

  private commitCompletedTurn(): void {
    const spoken = stripSpoilerPhrases(this.currentOttoSpokenText.trim());
    const whiteboard = stripSpoilerPhrases(this.currentWhiteboardMarkdown.trim());
    const student = this.currentStudentTranscript.trim();

    if (!spoken && !whiteboard) {
      return;
    }

    const finalSpoken = spoken || whiteboard;
    const finalWhiteboard = whiteboard || spoken;

    const turnRecord: OttoLiveTurnRecord = {
      studentTranscript: student || '[Interação ao vivo com o Otto]',
      spokenResponse: finalSpoken,
      whiteboardMarkdown: finalWhiteboard,
      glossary:
        Object.keys(this.currentGlossary).length > 0 ? { ...this.currentGlossary } : undefined,
      strikeOptions: [...this.currentStrikeOptions],
    };

    this.currentStudentTranscript = '';
    this.currentOttoSpokenText = '';
    this.currentWhiteboardMarkdown = '';
    this.currentGlossary = {};
    this.currentStrikeOptions = [];
    this.studentExplicitlyMentionedOptionInTurn = false;

    this.callbacks.onTurnComplete?.(turnRecord);
  }

  public sendAudioChunk(pcm16Base64: string): void {
    if (
      this.isClosed ||
      this.isMuted ||
      !this.isSetupComplete ||
      !this.ws ||
      this.ws.readyState !== WebSocket.OPEN
    ) {
      return;
    }

    this.ws.send(
      JSON.stringify({
        realtimeInput: {
          mediaChunks: [
            {
              mimeType: 'audio/pcm;rate=16000',
              data: pcm16Base64,
            },
          ],
        },
      })
    );
  }

  public async sendWhiteboardSnapshot(pngBase64: string, note?: string): Promise<void> {
    const cleanPng = (pngBase64 || '')
      .replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '')
      .trim();
    if (!cleanPng) return;

    if (!this.isConnected()) {
      await this.connect();
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    this.ws.send(
      JSON.stringify({
        realtimeInput: {
          mediaChunks: [
            {
              mimeType: 'image/png',
              data: cleanPng,
            },
          ],
        },
      })
    );

    const effectiveNote =
      (note || '').trim() ||
      '[Leitura automática da lousa: examine os traços/anotações na imagem da lousa enviada. Se for uma palavra solta ou teste, diga literalmente o que leu e pergunte como o aluno quer começar, sem resolver a questão sozinho nem riscar alternativas.]';

    this.currentStudentTranscript = effectiveNote;
    this.studentExplicitlyMentionedOptionInTurn = false;

    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [
            {
              role: 'user',
              parts: [
                {
                  inlineData: {
                    mimeType: 'image/png',
                    data: cleanPng,
                  },
                },
                {
                  text: effectiveNote,
                },
              ],
            },
          ],
          turnComplete: true,
        },
      })
    );
  }

  public async sendTextMessage(text: string, whiteboardSnapshotPngBase64?: string): Promise<void> {
    const cleanText = (text || '').trim();
    if (!cleanText) return;

    if (!this.isConnected()) {
      await this.connect();
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    this.interruptPlayback();
    this.currentStudentTranscript = cleanText;
    this.studentExplicitlyMentionedOptionInTurn =
      /\b(alternativa|letra|op[cç][aã]o|item)\s*[a-e]\b|\b[a-e]\)\s/i.test(cleanText);

    const parts: Array<Record<string, unknown>> = [];
    const cleanPng = (whiteboardSnapshotPngBase64 || '')
      .replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '')
      .trim();

    if (cleanPng) {
      this.ws.send(
        JSON.stringify({
          realtimeInput: {
            mediaChunks: [
              {
                mimeType: 'image/png',
                data: cleanPng,
              },
            ],
          },
        })
      );
      parts.push({
        inlineData: {
          mimeType: 'image/png',
          data: cleanPng,
        },
      });
    }

    parts.push({ text: cleanText });

    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [
            {
              role: 'user',
              parts,
            },
          ],
          turnComplete: true,
        },
      })
    );
  }

  public injectBackgroundContext(summaryText: string): void {
    const cleanSummary = (summaryText || '').trim();
    if (!cleanSummary || this.isClosed || this.hasInjectedBackgroundContext) {
      return;
    }

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isSetupComplete) {
      this.pendingBackgroundContext = cleanSummary;
      return;
    }

    this.hasInjectedBackgroundContext = true;
    const contextInstruction = [
      '[APOIO INTERNO DE BASTIDOR (openai/gpt-oss-120b) — NÃO RESPONDA AGORA E NÃO FALE SEM O ALUNO PERGUNTAR:',
      'Use os conceitos, passos lógicos e armadilhas abaixo apenas como guia interno socrático quando o aluno interagir.',
      'PROIBIDO revelar a alternativa correta ou riscar alternativas não discutidas pelo aluno.]',
      cleanSummary,
    ].join('\n');

    try {
      this.ws.send(
        JSON.stringify({
          clientContent: {
            turns: [
              {
                role: 'user',
                parts: [{ text: contextInstruction }],
              },
            ],
            turnComplete: false,
          },
        })
      );
    } catch {
      // Ignora silenciosamente falhas de envio de contexto de bastidor
    }
  }

  public async startMicrophone(): Promise<void> {
    if (this.isClosed) return;
    if (!this.isConnected()) {
      await this.connect();
    }
    if (this.isMicActive) return;

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new Error('Captura de microfone indisponível neste navegador.');
    }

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
    this.isMicActive = true;
    this.callbacks.onStatusChange?.(
      this.isMuted ? 'silenciado' : this.isPlayingAudio ? 'falando' : 'ouvindo'
    );

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const audioCtx = new AudioCtx({ sampleRate: 16000 });
    this.captureAudioCtx = audioCtx;
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }

    const source = audioCtx.createMediaStreamSource(stream);
    this.sourceNode = source;

    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;
    this.silentGainNode = silentGain;

    const handleFloatFrame = (floatSamples: Float32Array) => {
      if (this.isClosed || !this.isMicActive || this.isMuted) return;

      // Client-side barge-in detection when user speaks while Otto is playing audio
      if (this.isPlayingAudio) {
        let sumSq = 0;
        for (let i = 0; i < floatSamples.length; i++) {
          sumSq += floatSamples[i] * floatSamples[i];
        }
        const rms = Math.sqrt(sumSq / Math.max(1, floatSamples.length));
        if (rms > 0.055) {
          this.consecutiveVoiceFrames += 1;
          if (this.consecutiveVoiceFrames >= 3) {
            this.consecutiveVoiceFrames = 0;
            this.interruptPlayback();
          }
        } else {
          this.consecutiveVoiceFrames = 0;
        }
      }

      const pcm16 = downsampleTo16kHzPcm16(floatSamples, audioCtx.sampleRate);
      if (pcm16.length === 0) return;
      const b64 = int16ToBase64(pcm16);
      this.sendAudioChunk(b64);
    };

    if (audioCtx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        const blob = new Blob([AUDIO_WORKLET_PROCESSOR_CODE], {
          type: 'application/javascript',
        });
        const blobUrl = URL.createObjectURL(blob);
        this.workletBlobUrl = blobUrl;
        await audioCtx.audioWorklet.addModule(blobUrl);

        if (this.isClosed || !this.isMicActive) return;

        const workletNode = new AudioWorkletNode(audioCtx, 'otto-live-pcm-capture-processor');
        this.workletNode = workletNode;
        workletNode.port.onmessage = (e: MessageEvent<Float32Array>) => {
          if (e.data instanceof Float32Array) {
            handleFloatFrame(e.data);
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
      handleFloatFrame(channel);
    };
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(audioCtx.destination);
  }

  public stopMicrophone(): void {
    this.isMicActive = false;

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

    if (this.captureAudioCtx) {
      try {
        void this.captureAudioCtx.close();
      } catch {
        // Ignore
      }
      this.captureAudioCtx = null;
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

    if (!this.isClosed && this.isConnected()) {
      this.callbacks.onStatusChange?.(
        this.isMuted ? 'silenciado' : this.isPlayingAudio ? 'falando' : 'idle'
      );
    }
  }

  private enqueuePcmAudioForPlayback(pcmBytes: Uint8Array, sampleRate: number = 24000): void {
    if (this.isClosed || this.isMuted || pcmBytes.byteLength < 2) return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!this.playbackAudioCtx || this.playbackAudioCtx.state === 'closed') {
      this.playbackAudioCtx = new AudioCtx({ sampleRate });
      this.nextPlaybackTime = 0;
    }

    const ctx = this.playbackAudioCtx;
    if (ctx.state === 'suspended' && !this.isPlaybackPaused) {
      void ctx.resume();
    }

    const floatSamples = pcm16BytesToFloat32(pcmBytes);
    if (floatSamples.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, floatSamples.length, sampleRate);
    audioBuffer.getChannelData(0).set(floatSamples);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextPlaybackTime);
    this.nextPlaybackTime = startAt + audioBuffer.duration;

    this.activeSourceNodes.add(source);
    if (!this.isPlayingAudio) {
      this.isPlayingAudio = true;
      this.isPlaybackPaused = false;
      this.callbacks.onSpeakingChange?.(true);
      this.callbacks.onStatusChange?.('falando');
    }

    source.onended = () => {
      this.activeSourceNodes.delete(source);
      if (this.activeSourceNodes.size === 0 && !this.isClosed) {
        this.isPlayingAudio = false;
        this.isPlaybackPaused = false;
        this.callbacks.onSpeakingChange?.(false);
        this.callbacks.onStatusChange?.(
          this.isMuted ? 'silenciado' : this.isMicActive ? 'ouvindo' : 'idle'
        );
      }
    };

    source.start(startAt);
  }

  public async pausePlayback(): Promise<void> {
    if (this.playbackAudioCtx && this.playbackAudioCtx.state === 'running') {
      this.isPlaybackPaused = true;
      await this.playbackAudioCtx.suspend();
    }
  }

  public async resumePlayback(): Promise<void> {
    if (this.playbackAudioCtx && this.playbackAudioCtx.state === 'suspended') {
      this.isPlaybackPaused = false;
      await this.playbackAudioCtx.resume();
    }
  }

  public interruptPlayback(): void {
    for (const source of this.activeSourceNodes) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // Ignore
      }
    }
    this.activeSourceNodes.clear();
    this.nextPlaybackTime = 0;
    this.isPlaybackPaused = false;

    if (this.isPlayingAudio) {
      this.isPlayingAudio = false;
      this.callbacks.onSpeakingChange?.(false);
    }

    if (!this.isClosed && this.isConnected()) {
      this.callbacks.onStatusChange?.(
        this.isMuted ? 'silenciado' : this.isMicActive ? 'ouvindo' : 'idle'
      );
    }
  }

  public close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.isSetupComplete = false;

    this.interruptPlayback();
    this.stopMicrophone();

    if (this.playbackAudioCtx) {
      try {
        void this.playbackAudioCtx.close();
      } catch {
        // Ignore
      }
      this.playbackAudioCtx = null;
    }

    if (this.ws) {
      try {
        if (
          this.ws.readyState === WebSocket.OPEN ||
          this.ws.readyState === WebSocket.CONNECTING
        ) {
          this.ws.close(1000, 'otto_session_close');
        }
      } catch {
        // Ignore
      }
      this.ws = null;
    }

    this.callbacks.onStatusChange?.('idle');
  }
}
