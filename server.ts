import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  GoogleGenAI,
  GenerateContentResponse,
  ThinkingLevel,
} from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

interface IncomingAIMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface IncomingAIAttachment {
  mimeType: string;
  data: string;
  name?: string;
}

interface GeminiAttemptLog {
  model: string;
  thinkingLevel?: string;
  status?: number;
  finishReason?: string;
  error?: string;
  durationMs: number;
}

function createByokGenAIClient(clientApiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: clientApiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractClientByokKey(req: express.Request): string {
  const headerVal = req.headers['x-gemini-api-key'];
  const fromHeader = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const fromBody = typeof req.body?.apiKey === 'string' ? req.body.apiKey : '';
  return String(fromHeader || fromBody || '').trim();
}

function normalizeGeminiModelName(requestedModel?: string): string {
  const raw = (requestedModel || '').trim();
  if (!raw) return 'gemini-3.5-flash-lite';
  if (raw === 'gemini-4-hydrogen') {
    return 'gemini-4-hydrogen';
  }
  if (raw === 'gemini-3.5-flash-lite' || raw === 'gemini-3.5-flash') {
    return 'gemini-3.5-flash-lite';
  }
  if (raw === 'gemini-3.1-flash-lite' || raw === 'gemini-2.5-flash-lite') {
    return 'gemini-3.1-flash-lite';
  }
  if (raw === 'gemini-3.6-flash') {
    return 'gemini-3.6-flash';
  }
  if (
    raw === 'gemini-3.8-flash' ||
    raw === 'gemini-flash-latest' ||
    raw === 'gemini-2.5-flash' ||
    raw === 'gemini-2.0-flash'
  ) {
    return 'gemini-3.8-flash';
  }
  return raw;
}

const PER_ATTEMPT_SDK_TIMEOUT_MS = 25000;

function getUpstreamModelCandidates(resolvedModel: string): string[] {
  return [resolvedModel];
}

function resolveThinkingLevelEnum(rawLevel?: string): ThinkingLevel | undefined {
  if (!rawLevel) return undefined;
  const upper = String(rawLevel).trim().toUpperCase();
  if (upper === 'HIGH') return ThinkingLevel.HIGH;
  if (upper === 'MEDIUM') return ThinkingLevel.MEDIUM;
  if (upper === 'LOW') return ThinkingLevel.LOW;
  if (upper === 'MINIMAL') return ThinkingLevel.MINIMAL;
  return undefined;
}

function isModelNotFoundOrUnsupportedError(err: any): boolean {
  const status = err?.status;
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 404 ||
    msg.includes('404') ||
    msg.includes('not_found') ||
    msg.includes('not found') ||
    msg.includes('is not supported') ||
    msg.includes('does not exist')
  );
}

function isThinkingRejectedError(err: any): boolean {
  const status = err?.status;
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 400 ||
    msg.includes('thinking') ||
    msg.includes('invalid_argument') ||
    msg.includes('invalid argument') ||
    msg.includes('unknown name')
  );
}

function isAttemptTimeoutError(err: any): boolean {
  return Boolean(err?.isAttemptTimeout) || String(err?.message || '').includes('SDK_ATTEMPT_TIMEOUT');
}

function callWithAttemptTimeout<T>(promise: Promise<T>, timeoutMs: number = PER_ATTEMPT_SDK_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const timeoutErr: any = new Error(
        `SDK_ATTEMPT_TIMEOUT: Tentativa excedeu ${Math.round(timeoutMs / 1000)}s (${timeoutMs}ms).`
      );
      timeoutErr.status = 504;
      timeoutErr.isAttemptTimeout = true;
      reject(timeoutErr);
    }, timeoutMs);

    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function buildGeminiContentsAndSystemInstruction(
  messages: IncomingAIMessage[],
  attachments?: IncomingAIAttachment[]
) {
  const safeMessages = Array.isArray(messages) ? messages : [];
  const systemMessages = safeMessages.filter((m) => m && m.role === 'system' && m.content);
  const chatMessages = safeMessages.filter((m) => m && m.role !== 'system' && m.content);

  let baseSystemInstruction =
    systemMessages.length > 0
      ? systemMessages.map((s) => String(s.content || '')).join('\n\n')
      : '';

  const priorMessages = chatMessages.length > 1 ? chatMessages.slice(0, -1) : [];
  if (priorMessages.length > 0) {
    const transcriptLines = priorMessages.map((m) => {
      const speakerLabel = m.role === 'assistant' ? '[STRIVE]' : '[ESTUDANTE]';
      return `${speakerLabel} ${String(m.content || '').trim()}`;
    });
    const transcriptBlock = `\n\nHISTÓRICO CRONOLÓGICO DESTA CONVERSA (USE OS HORÁRIOS ABAIXO SE O ALUNO PERGUNTAR QUANDO ENVIOU A PRIMEIRA MENSAGEM OU MENSAGENS ANTERIORES):\n${transcriptLines.join('\n\n')}`;
    baseSystemInstruction = baseSystemInstruction
      ? `${baseSystemInstruction}${transcriptBlock}`
      : transcriptBlock.trim();
  }

  const lastMessage = chatMessages.length > 0 ? chatMessages[chatMessages.length - 1] : null;
  const rawLastUserText = lastMessage ? String(lastMessage.content || '') : '';
  const cleanLastUserText = rawLastUserText
    .replace(/^\[Horário da mensagem:[^\]]*\]\s*/i, '')
    .trim();

  const parts: Array<Record<string, any>> = [];
  if (Array.isArray(attachments)) {
    for (const att of attachments) {
      if (att && typeof att.mimeType === 'string' && typeof att.data === 'string') {
        const cleanData = att.data.replace(/^data:[^;]+;base64,/i, '').trim();
        if (cleanData) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType.trim(),
              data: cleanData,
            },
          });
        }
      }
    }
  }

  parts.push({
    text: cleanLastUserText || rawLastUserText.trim() || baseSystemInstruction || 'Olá',
  });

  const contents = [
    {
      role: 'user',
      parts,
    },
  ];

  return {
    contents,
    systemInstruction: baseSystemInstruction || undefined,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  // Diagnostic report endpoint
  app.post('/api/diagnostic-report', (req, res) => {
    try {
      const targetPath = path.resolve(__dirname, 'carousel-diagnostic.json');
      fs.writeFileSync(targetPath, JSON.stringify(req.body ?? {}, null, 2));
      res.status(200).json({ status: 'ok' });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Failed to write diagnostic report' });
    }
  });

  // Isolated /report portal submission endpoint
  app.post('/api/report', async (req, res) => {
    try {
      const body = req.body ?? {};
      const reportEntry = {
        id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        receivedAt: new Date().toISOString(),
        category: String(body.category || 'general'),
        rating: typeof body.rating === 'number' ? body.rating : undefined,
        subject: String(body.subject || '').trim(),
        message: String(body.message || '').trim(),
        contactInfo: String(body.contactInfo || '').trim(),
        theme: String(body.theme || '').trim(),
        userAgent: String(body.userAgent || req.headers['user-agent'] || ''),
      };

      const reportsFilePath = path.resolve(__dirname, 'reports-log.json');
      let existing: any[] = [];
      if (fs.existsSync(reportsFilePath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(reportsFilePath, 'utf-8'));
          if (Array.isArray(parsed)) existing = parsed;
        } catch {
          existing = [];
        }
      }
      existing.unshift(reportEntry);
      fs.writeFileSync(reportsFilePath, JSON.stringify(existing.slice(0, 500), null, 2));

      const webhookUrl = (process.env.REPORT_WEBHOOK_URL || '').trim();
      if (webhookUrl) {
        try {
          await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(reportEntry),
          });
        } catch {
          // Non-blocking webhook forwarding
        }
      }

      res.status(200).json({ status: 'ok', id: reportEntry.id });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Falha ao registrar envio.' });
    }
  });

  // Server-side Gemini Generate Content endpoint (Strict BYOK)
  app.post('/api/gemini/generate', async (req, res) => {
    const clientApiKey = extractClientByokKey(req);
    if (!clientApiKey) {
      res.status(401).json({
        error: 'Chave Gemini (BYOK) ausente. Configure suas chaves Gemini e Groq no aplicativo.',
      });
      return;
    }

    const { model, messages, attachments, jsonMode, thinkingLevel } = req.body || {};
    const resolvedModel = normalizeGeminiModelName(model);
    const { contents, systemInstruction } = buildGeminiContentsAndSystemInstruction(
      messages,
      attachments
    );
    const thinkingEnum = resolveThinkingLevelEnum(thinkingLevel);
    const candidates = getUpstreamModelCandidates(resolvedModel);
    const attempts: GeminiAttemptLog[] = [];

    try {
      const ai = createByokGenAIClient(clientApiKey);
      const baseConfig: Record<string, any> = {
        ...(systemInstruction ? { systemInstruction } : {}),
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      };
      delete baseConfig.maxOutputTokens;

      const extractFinishReason = (resp: GenerateContentResponse | null): string => {
        if (!resp) return 'NO_RESPONSE';
        const candidateReason = resp.candidates?.[0]?.finishReason;
        const blockReason = (resp as any)?.promptFeedback?.blockReason;
        return String(candidateReason || blockReason || 'UNKNOWN');
      };

      const extractResponseText = (resp: GenerateContentResponse | null): string => {
        if (!resp) return '';
        try {
          const direct = (resp.text || '').trim();
          if (direct) return direct;
        } catch {
          // Ignore getter errors if candidate has no text part
        }
        const parts = resp.candidates?.[0]?.content?.parts || [];
        const nonThoughtText = parts
          .filter((p: any) => typeof p?.text === 'string' && !p?.thought)
          .map((p: any) => p.text)
          .join('')
          .trim();
        if (nonThoughtText) return nonThoughtText;

        const anyPartText = parts
          .filter((p: any) => typeof p?.text === 'string')
          .map((p: any) => p.text)
          .join('')
          .trim();
        return anyPartText;
      };

      let response: GenerateContentResponse | null = null;
      let extractedText = '';
      let actualUpstreamModel = resolvedModel;
      let lastError: any = null;

      for (const candidateModel of candidates) {
        const isGemini3FlashBoost =
          candidateModel === 'gemini-4-hydrogen' ||
          candidateModel === 'gemini-3.8-flash' ||
          candidateModel === 'gemini-3.6-flash';
        const isGemmaModel = candidateModel.toLowerCase().startsWith('gemma-');
        const thinkingSequence: Array<ThinkingLevel | undefined> =
          isGemmaModel
            ? [undefined]
            : thinkingEnum === ThinkingLevel.HIGH && isGemini3FlashBoost
            ? [ThinkingLevel.HIGH, ThinkingLevel.LOW, undefined]
            : thinkingEnum === ThinkingLevel.HIGH
            ? [ThinkingLevel.HIGH, ThinkingLevel.LOW, undefined]
            : thinkingEnum
            ? [thinkingEnum, undefined]
            : [undefined];

        let succeededOnCandidate = false;

        for (const currentThinking of thinkingSequence) {
          const tAttempt = Date.now();
          const thinkingLabel = currentThinking ? String(currentThinking) : 'NONE';
          try {
            const reqConfig: Record<string, any> = currentThinking
              ? {
                  ...baseConfig,
                  thinkingConfig: { thinkingLevel: currentThinking },
                }
              : { ...baseConfig };
            delete reqConfig.maxOutputTokens;

            let attemptContents = contents;
            if (isGemmaModel) {
              delete reqConfig.responseMimeType;
              if (reqConfig.systemInstruction) {
                const sysText = String(reqConfig.systemInstruction);
                delete reqConfig.systemInstruction;
                const firstParts = Array.isArray(contents?.[0]?.parts) ? contents[0].parts : [];
                attemptContents = [
                  {
                    role: 'user',
                    parts: [{ text: `${sysText}\n\n` }, ...firstParts],
                  },
                ];
              }
            }

            const attemptResp = await callWithAttemptTimeout(
              ai.models.generateContent({
                model: candidateModel,
                contents: attemptContents,
                config: reqConfig,
              }),
              PER_ATTEMPT_SDK_TIMEOUT_MS
            );

            const finishReason = extractFinishReason(attemptResp);
            const attemptText = extractResponseText(attemptResp);

            if (attemptText) {
              response = attemptResp;
              extractedText = attemptText;
              actualUpstreamModel = candidateModel;
              attempts.push({
                model: candidateModel,
                thinkingLevel: thinkingLabel,
                status: 200,
                finishReason,
                durationMs: Date.now() - tAttempt,
              });
              succeededOnCandidate = true;
              break;
            } else {
              attempts.push({
                model: candidateModel,
                thinkingLevel: thinkingLabel,
                status: 204,
                finishReason,
                error: `HTTP 204 | finishReason=${finishReason} (thinkingLevel=${thinkingLabel})`,
                durationMs: Date.now() - tAttempt,
              });
            }
          } catch (attemptErr: any) {
            lastError = attemptErr;
            const errStatus =
              typeof attemptErr?.status === 'number' ? attemptErr.status : 500;
            const rawErrMessage = attemptErr?.message || String(attemptErr);

            attempts.push({
              model: candidateModel,
              thinkingLevel: thinkingLabel,
              status: errStatus,
              error: rawErrMessage,
              durationMs: Date.now() - tAttempt,
            });

            // Only abort immediately on invalid/unauthorized API key (401/403)
            if (errStatus === 401 || errStatus === 403) {
              throw attemptErr;
            }

            // If model does not exist or is unsupported on this key, skip remaining thinking levels and try next candidate model
            if (isModelNotFoundOrUnsupportedError(attemptErr)) {
              break;
            }

            // Only retry without thinkingConfig on the same model if the error was an invalid thinking argument (400).
            // On timeout, 429, 502, 503, 504, break immediately so the cascade advances to the next model.
            if (currentThinking && isThinkingRejectedError(attemptErr)) {
              continue;
            }
            break;
          }
        }

        if (succeededOnCandidate) {
          break;
        }
      }

      if (!response && lastError) {
        throw lastError;
      }

      const text = extractedText || extractResponseText(response);
      if (!text) {
        const lastAttemptStatus =
          attempts.length > 0 && typeof attempts[attempts.length - 1].status === 'number'
            ? attempts[attempts.length - 1].status!
            : 502;
        const rawAttemptErrors = attempts
          .map((a) => `${a.model}[${a.thinkingLevel || 'NONE'}]: HTTP ${a.status ?? 502} ${a.error || a.finishReason || ''}`)
          .join(' ; ');
        res.status(lastAttemptStatus >= 400 ? lastAttemptStatus : 502).json({
          error: rawAttemptErrors || `HTTP 502 | Gemini [${resolvedModel}] sem conteúdo retornado.`,
          rawStatus: lastAttemptStatus >= 400 ? lastAttemptStatus : 502,
          debugMeta: {
            requestedModel: model,
            resolvedModel,
            actualUpstreamModel,
            attempts,
          },
        });
        return;
      }

      res.status(200).json({
        text,
        modelUsed: actualUpstreamModel || resolvedModel,
        upstreamModelUsed: actualUpstreamModel,
        debugMeta: {
          requestedModel: model,
          resolvedModel,
          actualUpstreamModel,
          attempts,
        },
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
      const rawMessage = err?.message || String(err) || 'Erro interno na API Gemini.';
      res.status(status).json({
        error: `HTTP ${status} | ${rawMessage}`,
        rawStatus: status,
        rawError: rawMessage,
        debugMeta: {
          requestedModel: model,
          resolvedModel,
          attempts,
        },
      });
    }
  });

  // Server-side Groq Chat Completions endpoint (Strict BYOK)
  app.post('/api/groq/chat', async (req, res) => {
    const headerGroqKey = req.headers['x-groq-api-key'];
    const authHeader = req.headers['authorization'];
    const fromHeader = Array.isArray(headerGroqKey) ? headerGroqKey[0] : headerGroqKey;
    const fromAuth =
      typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7)
        : '';
    const fromBody = typeof req.body?.apiKey === 'string' ? req.body.apiKey : '';
    const clientGroqKey = String(fromHeader || fromAuth || fromBody || '').trim();

    if (!clientGroqKey) {
      res.status(401).json({
        error: 'Chave Groq (BYOK) ausente.',
      });
      return;
    }

    const { model, messages, jsonMode, temperature } = req.body || {};
    const targetModel =
      typeof model === 'string' && model.trim() ? model.trim() : 'openai/gpt-oss-120b';
    const bodyPayload: Record<string, unknown> = {
      model: targetModel,
      messages: Array.isArray(messages) ? messages : [],
      temperature: typeof temperature === 'number' ? temperature : 0.45,
    };
    if (jsonMode) {
      bodyPayload.response_format = { type: 'json_object' };
    }

    try {
      const upstreamResp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${clientGroqKey}`,
        },
        body: JSON.stringify(bodyPayload),
      });

      if (!upstreamResp.ok) {
        const errText = await upstreamResp.text().catch(() => '');
        res.status(upstreamResp.status).json({
          error: `Groq [${targetModel}] HTTP ${upstreamResp.status}: ${errText}`,
          status: upstreamResp.status,
        });
        return;
      }

      const data: any = await upstreamResp.json();
      const text: string = data?.choices?.[0]?.message?.content || '';
      if (!text) {
        res.status(502).json({
          error: `Groq [${targetModel}] retornou resposta vazia.`,
        });
        return;
      }

      res.status(200).json({
        text,
        modelUsed: data?.model || targetModel,
        status: upstreamResp.status,
      });
    } catch (err: any) {
      const status =
        typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
      res.status(status).json({
        error: err?.message || String(err) || 'Erro interno ao chamar Groq.',
      });
    }
  });

  // Ephemeral Auth Token endpoint for Gemini Live API WebSocket sessions
  app.post('/api/gemini/live-token', async (req, res) => {
    const clientApiKey = extractClientByokKey(req);
    const effectiveKey = clientApiKey || String(process.env.GEMINI_API_KEY || '').trim();
    if (!effectiveKey) {
      res.status(401).json({
        error: 'Chave Gemini (BYOK) ausente para gerar token efêmero da Live API.',
      });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey: effectiveKey,
        httpOptions: {
          apiVersion: 'v1alpha',
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      const authToken = await ai.authTokens.create({
        config: {
          uses: 1,
          httpOptions: { apiVersion: 'v1alpha' },
        },
      });
      if (!authToken?.name) {
        res.status(502).json({
          error: 'Gemini AuthTokens retornou token vazio.',
        });
        return;
      }
      res.status(200).json({
        token: authToken.name,
        hasClientByokKey: Boolean(clientApiKey),
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' && err.status >= 400 ? err.status : 502;
      res.status(status).json({
        error: err?.message || 'Erro ao gerar token efêmero para Gemini Live API.',
      });
    }
  });

  // Server-side Gemini Streaming endpoint (SSE, Strict BYOK)
  app.post('/api/gemini/stream', async (req, res) => {
    const clientApiKey = extractClientByokKey(req);
    if (!clientApiKey) {
      res.status(401).json({
        error: 'Chave Gemini (BYOK) ausente. Configure suas chaves Gemini e Groq no aplicativo.',
      });
      return;
    }

    const { model, messages, attachments, jsonMode, thinkingLevel } = req.body || {};
    const resolvedModel = normalizeGeminiModelName(model);
    const { contents, systemInstruction } = buildGeminiContentsAndSystemInstruction(
      messages,
      attachments
    );
    const thinkingEnum = resolveThinkingLevelEnum(thinkingLevel);
    const isGemmaModel = resolvedModel.toLowerCase().startsWith('gemma-');
    const thinkingSequence: Array<ThinkingLevel | undefined> =
      isGemmaModel
        ? [undefined]
        : thinkingEnum
        ? [thinkingEnum, undefined]
        : [undefined];

    const attempts: GeminiAttemptLog[] = [];

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as any).flushHeaders === 'function') {
      (res as any).flushHeaders();
    }

    // Immediate real SSE event upon HTTP 200 stream establishment so client enters "Pensando (model)..."
    res.write(
      `data: ${JSON.stringify({
        phase: 'thinking',
        thought: true,
        modelUsed: resolvedModel,
        upstreamModelUsed: resolvedModel,
      })}\n\n`
    );

    try {
      const ai = createByokGenAIClient(clientApiKey);
      const baseConfig: Record<string, any> = {
        ...(systemInstruction ? { systemInstruction } : {}),
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      };
      delete baseConfig.maxOutputTokens;

      let streamResponse: AsyncGenerator<GenerateContentResponse, any, unknown> | null = null;
      let chosenThinkingLabel = 'NONE';
      let tAttemptStart = Date.now();
      let lastOpenError: any = null;

      for (const currentThinking of thinkingSequence) {
        tAttemptStart = Date.now();
        chosenThinkingLabel = currentThinking ? String(currentThinking) : 'NONE';
        try {
          const reqConfig: Record<string, any> = currentThinking
            ? {
                ...baseConfig,
                thinkingConfig: { thinkingLevel: currentThinking },
              }
            : { ...baseConfig };
          delete reqConfig.maxOutputTokens;

          let attemptContents = contents;
          if (isGemmaModel) {
            delete reqConfig.responseMimeType;
            if (reqConfig.systemInstruction) {
              const sysText = String(reqConfig.systemInstruction);
              delete reqConfig.systemInstruction;
              const firstParts = Array.isArray(contents?.[0]?.parts) ? contents[0].parts : [];
              attemptContents = [
                {
                  role: 'user',
                  parts: [{ text: `${sysText}\n\n` }, ...firstParts],
                },
              ];
            }
          }

          streamResponse = await callWithAttemptTimeout(
            ai.models.generateContentStream({
              model: resolvedModel,
              contents: attemptContents,
              config: reqConfig,
            }),
            PER_ATTEMPT_SDK_TIMEOUT_MS
          );
          break;
        } catch (openErr: any) {
          lastOpenError = openErr;
          const errStatus = typeof openErr?.status === 'number' ? openErr.status : 500;
          const rawErrMessage = openErr?.message || String(openErr);
          attempts.push({
            model: resolvedModel,
            thinkingLevel: chosenThinkingLabel,
            status: errStatus,
            error: rawErrMessage,
            durationMs: Date.now() - tAttemptStart,
          });

          if (currentThinking && isThinkingRejectedError(openErr)) {
            continue;
          }
          break;
        }
      }

      if (!streamResponse) {
        const errStatus =
          typeof lastOpenError?.status === 'number' &&
          lastOpenError.status >= 400 &&
          lastOpenError.status < 600
            ? lastOpenError.status
            : 502;
        const rawErrMessage =
          lastOpenError?.message || String(lastOpenError) || 'Erro ao iniciar stream do Gemini.';
        res.write(
          `data: ${JSON.stringify({
            error: `HTTP ${errStatus} | Gemini [${resolvedModel}]: ${rawErrMessage}`,
            rawError: rawErrMessage,
            status: errStatus,
            attempts,
          })}\n\n`
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      let totalVisibleText = '';
      let lastFinishReason = 'STOP';

      for await (const chunk of streamResponse) {
        const c = chunk as GenerateContentResponse;
        const candReason = c.candidates?.[0]?.finishReason;
        if (candReason) {
          lastFinishReason = String(candReason);
        }

        const parts = (c.candidates?.[0]?.content?.parts || []) as any[];
        let visibleChunkText = '';
        let hasThoughtPart = false;

        if (parts.length > 0) {
          for (const p of parts) {
            if (p?.thought) {
              hasThoughtPart = true;
            } else if (typeof p?.text === 'string' && p.text.length > 0) {
              visibleChunkText += p.text;
            }
          }
        } else {
          try {
            const direct = c.text || '';
            if (direct) {
              visibleChunkText = direct;
            }
          } catch {
            // Ignore getter error when chunk has no text part
          }
        }

        if (hasThoughtPart && !visibleChunkText) {
          res.write(
            `data: ${JSON.stringify({
              thought: true,
              phase: 'thinking',
              modelUsed: resolvedModel,
              upstreamModelUsed: resolvedModel,
            })}\n\n`
          );
        }

        if (visibleChunkText) {
          totalVisibleText += visibleChunkText;
          res.write(
            `data: ${JSON.stringify({
              text: visibleChunkText,
              phase: 'responding',
              modelUsed: resolvedModel,
              upstreamModelUsed: resolvedModel,
            })}\n\n`
          );
        }
      }

      if (!totalVisibleText.trim()) {
        attempts.push({
          model: resolvedModel,
          thinkingLevel: chosenThinkingLabel,
          status: 204,
          finishReason: lastFinishReason,
          error: `HTTP 204 | finishReason=${lastFinishReason} (thinkingLevel=${chosenThinkingLabel})`,
          durationMs: Date.now() - tAttemptStart,
        });
        res.write(
          `data: ${JSON.stringify({
            error: `HTTP 204 | Gemini [${resolvedModel}] encerrou stream sem texto visível (finishReason=${lastFinishReason}).`,
            rawError: `HTTP 204 | finishReason=${lastFinishReason}`,
            status: 502,
            attempts,
          })}\n\n`
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      attempts.push({
        model: resolvedModel,
        thinkingLevel: chosenThinkingLabel,
        status: 200,
        finishReason: lastFinishReason,
        durationMs: Date.now() - tAttemptStart,
      });

      res.write(
        `data: ${JSON.stringify({
          done: true,
          modelUsed: resolvedModel,
          upstreamModelUsed: resolvedModel,
          attempts,
        })}\n\n`
      );
      res.write('data: [DONE]\n\n');
      res.end();
    } catch (err: any) {
      const errStatus =
        typeof err?.status === 'number' && err.status >= 400 && err.status < 600
          ? err.status
          : 502;
      const rawMessage = err?.message || String(err) || 'Erro no stream do Gemini.';
      if (attempts.length === 0) {
        attempts.push({
          model: resolvedModel,
          thinkingLevel: thinkingEnum ? String(thinkingEnum) : 'NONE',
          status: errStatus,
          error: rawMessage,
          durationMs: 0,
        });
      }
      res.write(
        `data: ${JSON.stringify({
          error: `HTTP ${errStatus} | Gemini [${resolvedModel}]: ${rawMessage}`,
          rawError: rawMessage,
          status: errStatus,
          attempts,
        })}\n\n`
      );
      res.write('data: [DONE]\n\n');
      res.end();
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
