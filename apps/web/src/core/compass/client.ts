/**
 * File: apps/web/src/core/compass/client.ts
 * Purpose: The browser's side of the /api/compass/* routes (ADR-0164): whether this account may use Compass, the
 *          company's playbooks, the streamed live run, the planner, the documents' digest, the after-call results and
 *          the learning signals. Never throws: a failure comes back as a code. ADR-0187: the manual chat's reply
 *          may end with a call status (the route's 'status' event), checked here before anything uses it.
 * Used by: src/features/live/useCompass.ts, src/features/compass/*, src/core/compass/{digest,planSession,afterCall}.ts
 * Depends on: @kite/shared (Compass types), the browser's fetch
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md; architecture §7.2
 *
 * Request and reply text is the user's content and is never logged.
 */
import {
  normaliseTemplate,
  toCompassStatus,
  type AnswerUsage,
  type CompassAccessResponse,
  type CompassChatFailure,
  type CompassChatRequest,
  type CompassDigestRequest,
  type CompassDigestResponse,
  type CompassErrorBody,
  type CompassErrorCode,
  type CompassLiveRequest,
  type CompassPlanRequest,
  type CompassPlanResponse,
  type CompassStatus,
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
 * The longest the chat waits with no data from the server, ms: for the reply to start, then between two pieces.
 * The server gives up after 10 s of silence from the provider and says so; this covers a network that stops.
 */
export const CHAT_IDLE_MS = 20_000;

/** How a manual Compass chat reply ended. */
export type CompassChatEnd =
  | {
      /** The reply is complete. */
      ok: true;
      /** The whole reply. Never logged. */
      text: string;
      /** True when it stopped at its token limit. */
      cut: boolean;
      /** Server time, ms. */
      ms: number;
      /** ADR-0187: the call status the reply ended with; absent when it had none or a malformed one. */
      status?: CompassStatus;
    }
  | {
      /** It failed (text already shown stays). */
      ok: false;
      /** Why (see CompassChatFailure). */
      failure: CompassChatFailure;
    };

/**
 * Streams one manual Compass chat reply (ADR-0180). Each way it can fail has its own reason, so the panel can say
 * what happened: the server's code, 'timeout' after CHAT_IDLE_MS with no data, 'network' when the request could
 * not be made or broke, 'empty' for a reply with no words and no status. Never rejects. ADR-0187: a 'status' event
 * is checked (toCompassStatus) and returned with the reply; a status-only reply has text '' and a status.
 *
 * @param body      The chat request.
 * @param onText    Receives the whole reply so far, each time some arrives.
 * @param signal    Cancels the stream (the result is then 'network'; the caller ignores it).
 * @param fetchImpl Fetch implementation (tests replace it).
 * @param idleMs    The idle limit (tests shorten it).
 * @returns How the stream ended.
 * Called from: features/live/useCompassChat.ts; tests
 */
export async function streamCompassChat(
  body: CompassChatRequest,
  onText: (text: string) => void,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  idleMs: number = CHAT_IDLE_MS,
): Promise<CompassChatEnd> {
  const idle = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Starts the idle limit again: at the request, and whenever data arrives.
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(), idleMs);
  };
  wait();
  try {
    const response = await fetchImpl('/api/compass/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, idle.signal]),
    });
    if (!response.ok || !response.body) return { ok: false, failure: await codeOf(response) };
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    let text = '';
    let status: CompassStatus | null = null;
    for (;;) {
      wait();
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
          /** A piece of the reply ('delta'). */
          text?: string;
          /** Server time ('done'). */
          ms?: number;
          /** It stopped at its token limit ('done'). */
          cut?: boolean;
          /** Why ('error'). */
          code?: CompassErrorCode;
        };
        if (name === 'delta' && payload.text) {
          text += payload.text;
          onText(text);
        } else if (name === 'status') {
          // ADR-0187: an unknown level or a broken event means no status, never a guess.
          status = toCompassStatus(payload);
        } else if (name === 'done') {
          // A reply with no words is a failure to retry, never an empty bubble (unless it carried a status).
          if (text.trim() === '' && !status) return { ok: false, failure: 'empty' };
          return {
            ok: true,
            text,
            cut: payload.cut === true,
            ms: payload.ms ?? 0,
            ...(status ? { status } : {}),
          };
        } else if (name === 'error') {
          return {
            ok: false,
            failure: payload.code && CODES.includes(payload.code) ? payload.code : 'retry_later',
          };
        }
      }
    }
    // The stream ended without 'done' or 'error': the connection broke.
    return { ok: false, failure: idle.signal.aborted ? 'timeout' : 'network' };
  } catch {
    return { ok: false, failure: idle.signal.aborted ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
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
