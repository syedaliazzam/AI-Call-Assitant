/**
 * File: apps/web/src/core/compass/client.ts
 * Purpose: The browser's side of the /api/compass/* routes (ADR-0164): whether this account may use Compass, the
 *          company's playbooks, the streamed live run, the planner, the documents' digest, the after-call results and
 *          the learning signals. Never throws: a failure comes back as a code.
 * Used by: src/features/live/useCompass.ts, src/features/compass/*, src/core/compass/{digest,planSession,afterCall}.ts
 * Depends on: @kite/shared (Compass types), the browser's fetch
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md; architecture §7.2
 *
 * Request and reply text is the user's content and is never logged.
 */
import {
  normaliseTemplate,
  type AnswerUsage,
  type CompassAccessResponse,
  type CompassChatRequest,
  type CompassDigestRequest,
  type CompassDigestResponse,
  type CompassErrorBody,
  type CompassErrorCode,
  type CompassLiveRequest,
  type CompassPlanRequest,
  type CompassPlanResponse,
  type CompassResultsRequest,
  type CompassResultsResponse,
  type CompassSignalsRequest,
  type CompassTemplate,
  type CompassTemplatesResponse,
} from '@kite/shared';

/** What a Compass request gave. */
export type CompassResult<T> =
  | {
      /** It worked. */
      ok: true;
      /** The reply. */
      data: T;
    }
  | {
      /** It did not. */
      ok: false;
      /** Why. */
      code: CompassErrorCode;
    };

/** Every failure code the server sends. */
const CODES: readonly CompassErrorCode[] = [
  'disabled',
  'retry_later',
  'limit',
  'bad_request',
  'unauthorized',
  'internal',
];

/**
 * The code of a failed response (its JSON body says; anything else may clear by itself).
 *
 * @param response The response.
 * @returns The code.
 * Called from: post(), streamCompassLive()
 */
async function codeOf(response: Response): Promise<CompassErrorCode> {
  const body = (await response.json().catch(() => null)) as Partial<CompassErrorBody> | null;
  return body?.code && CODES.includes(body.code) ? body.code : 'retry_later';
}

/**
 * Posts JSON and reads the JSON reply.
 *
 * @param path      The route.
 * @param body      The request.
 * @param timeoutMs The longest wait, ms.
 * @param fetchImpl fetch (tests replace it).
 * @returns The reply, or why there is none.
 * Called from: requestPlan(), requestDigest(), requestResults()
 */
async function post<T>(
  path: string,
  body: unknown,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<CompassResult<T>> {
  try {
    const response = await fetchImpl(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return { ok: false, code: await codeOf(response) };
    return { ok: true, data: (await response.json()) as T };
  } catch {
    return { ok: false, code: 'retry_later' };
  }
}

/**
 * Whether this account may use Compass, and whether the server can answer.
 *
 * @param fetchImpl fetch (tests replace it).
 * @returns The access; not allowed when the server cannot be asked.
 * Called from: features/live/useCompass.ts, features/compass/*, Settings.tsx; tests
 */
export async function fetchCompassAccess(
  fetchImpl: typeof fetch = fetch,
): Promise<CompassAccessResponse> {
  try {
    const response = await fetchImpl('/api/compass/access');
    if (!response.ok) return { allowed: false, ready: false };
    const body = (await response.json()) as Partial<CompassAccessResponse>;
    return { allowed: body.allowed === true, ready: body.ready === true };
  } catch {
    return { allowed: false, ready: false };
  }
}

/**
 * The company's templates.
 *
 * @param fetchImpl fetch (tests replace it).
 * @returns The templates (none when the server cannot say).
 * Called from: features/compass/*; tests
 */
export async function fetchCompanyTemplates(
  fetchImpl: typeof fetch = fetch,
): Promise<CompassTemplate[]> {
  try {
    const response = await fetchImpl('/api/compass/templates');
    if (!response.ok) return [];
    const body = (await response.json()) as Partial<CompassTemplatesResponse>;
    return Array.isArray(body.templates) ? body.templates.map(normaliseTemplate) : [];
  } catch {
    return [];
  }
}

/**
 * Asks the planner.
 *
 * @param body      The request.
 * @param fetchImpl fetch (tests replace it).
 * @returns The plan as written (not checked yet), or why there is none.
 * Called from: ./planSession.ts; tests
 */
export function requestPlan(
  body: CompassPlanRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<CompassResult<CompassPlanResponse>> {
  return post('/api/compass/plan', body, 50_000, fetchImpl);
}

/**
 * Sends a finished call's learning signals (counts only). Never rejects; nothing waits for it.
 *
 * @param body      The counts.
 * @param fetchImpl fetch (tests replace it).
 * @returns When sent or given up.
 * Called from: features/live/useCompass.ts (the call ended); tests
 */
export async function sendSignals(
  body: CompassSignalsRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (body.signals.length === 0) return;
  try {
    await fetchImpl('/api/compass/signals', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      // The call page may be closing.
      keepalive: true,
    });
  } catch {
    // Counts only: a lost one changes nothing for the call.
  }
}

/**
 * Summarises the Compass documents (once per set of documents).
 *
 * @param body      The request.
 * @param fetchImpl fetch (tests replace it).
 * @returns The digest, or why there is none.
 * Called from: core/compass/digest.ts; tests
 */
export function requestDigest(
  body: CompassDigestRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<CompassResult<CompassDigestResponse>> {
  return post('/api/compass/digest', body, 90_000, fetchImpl);
}

/**
 * Asks for a call's results.
 *
 * @param body      The request.
 * @param fetchImpl fetch (tests replace it).
 * @returns The results (not checked yet), or why there are none.
 * Called from: core/compass/afterCall.ts; tests
 */
export function requestResults(
  body: CompassResultsRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<CompassResult<CompassResultsResponse>> {
  return post('/api/compass/results', body, 90_000, fetchImpl);
}

/** How a live run ended. */
export type CompassRunEnd =
  | {
      /** The reply is complete. */
      ok: true;
      /** Token usage. */
      usage: AnswerUsage;
      /** Server time, ms. */
      ms: number;
    }
  | {
      /** It failed (text already given stays usable). */
      ok: false;
      /** Why. */
      code: CompassErrorCode;
    };

/**
 * Streams one manual Compass chat reply.
 * @param body The chat request.
 * @param onText Receives the accumulated reply.
 * @param signal Cancels the stream.
 * @param fetchImpl Fetch implementation.
 * @returns How the stream ended.
 * Called from: features/live/useCompassChat.ts; tests
 */
export async function streamCompassChat(
  body: CompassChatRequest,
  onText: (text: string) => void,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<CompassRunEnd> {
  return streamText('/api/compass/chat', body, onText, signal, fetchImpl);
}

/**
 * Reads a text SSE stream shared by the manual Compass chat and its tests.
 * @param path API path.
 * @param body Request body.
 * @param onText Receives the accumulated reply.
 * @param signal Cancels the stream.
 * @param fetchImpl Fetch implementation.
 * @returns How the stream ended.
 */
async function streamText(
  path: string,
  body: unknown,
  onText: (text: string) => void,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
): Promise<CompassRunEnd> {
  try {
    const response = await fetchImpl(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok || !response.body) return { ok: false, code: await codeOf(response) };
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += value;
      let end = buffer.indexOf('\n\n');
      while (end >= 0) {
        const event = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        end = buffer.indexOf('\n\n');
        const name = /^event: (.*)$/m.exec(event)?.[1];
        const data = /^data: (.*)$/m.exec(event)?.[1];
        if (!name || !data) continue;
        const payload = JSON.parse(data) as {
          text?: string;
          usage?: AnswerUsage;
          ms?: number;
          code?: CompassErrorCode;
        };
        if (name === 'delta' && payload.text) {
          text += payload.text;
          onText(text);
        } else if (name === 'done' && payload.usage) {
          return { ok: true, usage: payload.usage, ms: payload.ms ?? 0 };
        } else if (name === 'error') {
          return {
            ok: false,
            code: payload.code && CODES.includes(payload.code) ? payload.code : 'retry_later',
          };
        }
      }
    }
    return { ok: false, code: 'retry_later' };
  } catch {
    return { ok: false, code: 'retry_later' };
  }
}

/**
 * Streams one live run. The text so far is handed over each time some arrives.
 *
 * @param body      The request.
 * @param onText    Called with the whole reply text so far.
 * @param signal    Aborts the run.
 * @param fetchImpl fetch (tests replace it).
 * @returns How it ended (never rejects).
 * Called from: features/live/useCompass.ts; tests
 */
export async function streamCompassLive(
  body: CompassLiveRequest,
  onText: (text: string) => void,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<CompassRunEnd> {
  try {
    const response = await fetchImpl('/api/compass/live', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok || !response.body) return { ok: false, code: await codeOf(response) };
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += value;
      let end = buffer.indexOf('\n\n');
      while (end >= 0) {
        const event = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        end = buffer.indexOf('\n\n');
        const name = /^event: (.*)$/m.exec(event)?.[1];
        const data = /^data: (.*)$/m.exec(event)?.[1];
        if (!name || !data) continue;
        const payload = JSON.parse(data) as {
          /** A piece of text ('delta'). */
          text?: string;
          /** Usage ('done'). */
          usage?: AnswerUsage;
          /** Server time ('done'). */
          ms?: number;
          /** Why ('error'). */
          code?: CompassErrorCode;
        };
        if (name === 'delta' && payload.text) {
          text += payload.text;
          onText(text);
        } else if (name === 'done' && payload.usage) {
          return { ok: true, usage: payload.usage, ms: payload.ms ?? 0 };
        } else if (name === 'error') {
          return {
            ok: false,
            code: payload.code && CODES.includes(payload.code) ? payload.code : 'retry_later',
          };
        }
      }
    }
    return { ok: false, code: 'retry_later' };
  } catch {
    return { ok: false, code: 'retry_later' };
  }
}
