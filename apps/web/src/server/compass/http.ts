/**
 * File: apps/web/src/server/compass/http.ts
 * Purpose: What the /api/compass/* routes share (ADR-0164): sign-in, who may use Compass, the body's size and
 *          shape, the daily cap, and turning a provider failure into a code the browser understands. No model
 *          text is ever in an error, and logs hold sizes, timings and token counts only.
 * Used by: app/api/compass/{live,plan,digest,results,signals}/route.ts
 * Depends on: src/server/auth.ts, src/server/requestBody.ts, ./access.ts, ./company.ts, ./provider.ts, ./openai.ts,
 *             ./usage.ts
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md
 */
import 'server-only';
import type { CompassBrief, CompassErrorCode, CompassTemplate } from '@kite/shared';
import { BUILT_IN_COMPASS_TEMPLATES, builtInTemplate, playbookFor } from '@kite/shared';
import { getCachedSession } from '../auth';
import { readRequestText } from '../requestBody';
import { compassAccess } from './access';
import { companyTemplate, getCompanyInstructions, listCompanyTemplates } from './company';
import { CompassProviderError } from './openai';
import { playbookText } from './prompt';
import { compassProvider, type CompassProvider } from './provider';
import { countCompassRun } from './usage';
import { invalidPaths, type CompassParsed } from './validate';

/** The largest body accepted: a long call's lines, or a digest's documents (4 MB, as the other routes). */
export const COMPASS_MAX_BYTES = 4 * 1024 * 1024;

/** The HTTP status of each failure. */
const STATUS: Readonly<Record<CompassErrorCode, number>> = {
  disabled: 403,
  retry_later: 503,
  limit: 429,
  bad_request: 400,
  unauthorized: 401,
  internal: 500,
};

/**
 * A JSON error.
 *
 * @param code    Why.
 * @param message A short sentence for developers (never request or model text).
 * @returns The response.
 * Called from: the routes and withCompass()
 */
export function compassError(code: CompassErrorCode, message: string): Response {
  return Response.json({ code, message }, { status: STATUS[code] });
}

/**
 * What a failure means for the browser.
 *
 * @param error What was thrown.
 * @returns 'disabled' for a refused key or no credit; otherwise 'retry_later'.
 * Called from: the routes
 */
export function compassFailure(error: unknown): CompassErrorCode {
  return error instanceof CompassProviderError && error.disabled ? 'disabled' : 'retry_later';
}

/**
 * The parts of a failure that may be logged.
 *
 * @param error What was thrown.
 * @returns A short reason and the provider's status.
 * Called from: the routes
 */
export function compassFailureLog(error: unknown): Record<string, unknown> {
  if (error instanceof CompassProviderError) {
    return { reason: error.message, status: error.status };
  }
  return { reason: error instanceof Error ? error.name : 'unknown' };
}

/** What a refusal's log line says about the request (never its text or any value). */
interface RejectionFacts {
  /** The route, e.g. '/api/compass/chat'. */
  route: string;
  /** The body's size in bytes (from Content-Length until the body is read), or null. */
  bytes: number | null;
  /** How many transcript lines the body has, or null when it has none or was not read. */
  lines: number | null;
  /** How many chat messages the body has, or null when it has none or was not read. */
  messages: number | null;
}

/**
 * How many items a list field of a JSON body has.
 *
 * @param json  The parsed body.
 * @param field The field's name.
 * @returns The length, or null when the field is not a list.
 * Called from: withCompass()
 */
function countOf(json: unknown, field: string): number | null {
  const value = (json as Record<string, unknown> | null)?.[field];
  return Array.isArray(value) ? value.length : null;
}

/**
 * Writes one line for a refused request (ADR-0180 fixes, 8 Dec 2026): the route, the code, the wrong fields' paths,
 * sizes and counts, so a refusal can be explained afterwards. Never text or values.
 *
 * @param facts What is known about the request, who sent it, why it was refused and when it arrived.
 * Called from: withCompass()
 */
function logRejection(
  facts: RejectionFacts & {
    /** The account, or null before sign-in is known. */
    userId: string | null;
    /** Why. */
    code: CompassErrorCode;
    /** The wrong fields' paths (bad_request only). */
    paths: string[];
    /** When the request arrived (performance.now()). */
    startedAt: number;
  },
): void {
  const { startedAt, ...rest } = facts;
  console.warn('compass: request refused', {
    ...rest,
    ms: Math.round(performance.now() - startedAt),
  });
}

/** What a route's work gets. */
export interface CompassContext<T> {
  /** The signed-in account's id. */
  userId: string;
  /** The validated request. */
  data: T;
  /** The provider. */
  provider: CompassProvider;
  /** When the request arrived (performance.now()). */
  startedAt: number;
}

/**
 * Runs a Compass request: sign-in, access, body, daily cap, then the work.
 *
 * @param request The incoming request.
 * @param kind    'live' for a live run, 'other' otherwise (the usage counter).
 * @param parse   Checks the body.
 * @param work    The work.
 * @returns The response, with any Set-Cookie from the session check.
 * Called from: app/api/compass/{live,plan,digest,results}/route.ts
 */
export async function withCompass<T>(
  request: Request,
  kind: 'live' | 'other',
  parse: (body: unknown) => CompassParsed<T>,
  work: (context: CompassContext<T>) => Promise<Response>,
): Promise<Response> {
  const startedAt = performance.now();
  const { session, setCookies } = await getCachedSession(request.headers);
  // What a refusal's log line says about the request: sizes and counts only, filled in as the body is read.
  const seen: RejectionFacts = {
    route: new URL(request.url).pathname,
    bytes: Number(request.headers.get('content-length')) || null,
    lines: null,
    messages: null,
  };
  const respond = async (): Promise<Response> => {
    const user = session?.user;
    const refuse = (code: CompassErrorCode, message: string, paths: string[] = []): Response => {
      logRejection({ ...seen, userId: user?.id ?? null, code, paths, startedAt });
      return compassError(code, message);
    };
    if (!user) return refuse('unauthorized', 'Sign in required');
    if (user.mustChangePassword) {
      return refuse('unauthorized', 'Change your temporary password first');
    }
    const access = compassAccess(user);
    if (!access.allowed) return refuse('disabled', 'Compass is off for this account');
    const provider = compassProvider();
    if (!access.ready || !provider) return refuse('disabled', 'Compass is not configured');
    const body = await readRequestText(request, COMPASS_MAX_BYTES);
    if (!body.ok) {
      return refuse(
        'bad_request',
        body.reason === 'too-large' ? 'Request is larger than 4 MB' : 'Body is not valid gzip',
        ['body'],
      );
    }
    seen.bytes = Buffer.byteLength(body.text);
    let json: unknown;
    try {
      json = JSON.parse(body.text);
    } catch {
      return refuse('bad_request', 'Body must be JSON', ['body']);
    }
    seen.lines = countOf(json, 'lines');
    seen.messages = countOf(json, 'messages');
    const parsed = parse(json);
    if (!parsed.ok) return refuse('bad_request', parsed.message, invalidPaths(parsed.message));
    // Compass's own counter: never the 300-a-day answer limit.
    const counted = await countCompassRun(user.id, kind);
    if (!counted.allowed) return refuse('limit', 'The daily Compass limit is reached');
    return work({ userId: user.id, data: parsed.data, provider, startedAt });
  };
  const response = await respond();
  for (const cookie of setCookies) response.headers.append('set-cookie', cookie);
  return response;
}

/**
 * The company's instructions and the playbook a request uses. A company playbook or template is read by its id and
 * version; a personal one sends its playbook; otherwise the meeting type's own. Never throws.
 *
 * @param brief The parts of the brief that name the template.
 * @returns The two texts.
 * Called from: app/api/compass/{live,plan,results}/route.ts
 */
export async function companyAndPlaybook(
  brief: Pick<CompassBrief, 'meetingType' | 'templateId' | 'templateVersion' | 'playbook'>,
): Promise<{ company: string; playbook: string }> {
  const id = brief.templateId ?? '';
  const company = getCompanyInstructions();
  let template: CompassTemplate | null = null;
  if (id.startsWith('company:')) template = await companyTemplate(id, brief.templateVersion);
  else template = BUILT_IN_COMPASS_TEMPLATES.find((one) => one.id === id) ?? null;
  if (!template && !brief.playbook) {
    template = playbookFor(brief.meetingType, await listCompanyTemplates());
  }
  return {
    company: await company,
    playbook: template
      ? playbookText(template)
      : (brief.playbook ?? playbookText(builtInTemplate(brief.meetingType))),
  };
}
