/**
 * File: apps/web/src/core/compass/afterCall.ts
 * Purpose: Writes a finished call's Compass results (ADR-0168): builds the request from the call's lines (with
 *          ids and speaker labels), the final state and the suggestion log, asks POST /api/compass/results,
 *          checks every quote against the line it names, and saves the results on this device (synced like the
 *          call's notes). Never throws: a failure is an outcome, and the notes, the transcript and the Drive
 *          upload never depend on it.
 * Used by: src/core/live/afterCall.ts (the after-call runner)
 * Depends on: ./client.ts, ./brief.ts, ./validate.ts, src/core/storage/compass.ts,
 *             src/core/transcript (voices, theirName), @kite/shared
 * Architecture: docs/decisions/ADR-0168-compass-after-call-results.md
 *
 * Logs ids, counts and outcomes only; never call text.
 */
import {
  COMPASS_LIMITS,
  type CompassErrorCode,
  type CompassLine,
  type CompassResults,
  type CompassResultsRequest,
  type Evidence,
} from '@kite/shared';
import type { NotesLine } from '../notes/generate';
import { getCompassState, saveCompassResults } from '../storage/compass';
import type { Session, StoredAnswer, StoredCall, StoredCompassResults } from '../storage/types';
import { theirName } from '../transcript/theirName';
import { whoOf } from '../transcript/voices';
import { compassBrief, stateBrief } from './brief';
import { requestResults } from './client';
import { checkResults } from './validate';

/** How long the results request may take, ms; then the call goes on to Drive without it. */
export const COMPASS_RESULTS_TIMEOUT_MS = 60_000;

/** How the results went. */
export type CompassResultsOutcome =
  | {
      /** Written and saved. */
      status: 'saved';
    }
  | {
      /** Nothing to write from (no lines, or the session has no Compass setup any more). */
      status: 'skipped';
    }
  | {
      /** Not written. */
      status: 'failed';
      /** Why. */
      code: CompassErrorCode;
    };

/** What the call gives. */
export interface CompassCallData {
  /** Its final lines, as handed over or as saved, oldest first. */
  lines: readonly NotesLine[];
  /** Its answers (practice only: they are the other side of the conversation). */
  answers: readonly StoredAnswer[];
}

/** What writeCompassResults() needs from outside (tests replace them). */
export interface CompassResultsDeps {
  /** The request. */
  request: typeof requestResults;
  /** The session's part of it. */
  brief: typeof compassBrief;
  /** The call's final state. */
  state: typeof getCompassState;
  /** Saves the results. */
  save: typeof saveCompassResults;
  /** The clock (Unix ms). */
  now: () => number;
  /** The time limit, ms. */
  timeoutMs: number;
}

/** The real ones. */
const REAL: CompassResultsDeps = {
  request: requestResults,
  brief: compassBrief,
  state: getCompassState,
  save: saveCompassResults,
  now: () => Date.now(),
  timeoutMs: COMPASS_RESULTS_TIMEOUT_MS,
};

/**
 * The call's conversation as Compass reads it: the final lines with ids, speaker names and times, and (in
 * practice) the assistant's answers as the other side. The newest are kept when a call is over the limits.
 *
 * @param call     The call.
 * @param data     Its lines and answers.
 * @param practice True when only the user and the assistant were heard.
 * @returns The lines, oldest first.
 * Called from: writeCompassResults(); tests
 */
export function compassResultLines(
  call: Pick<StoredCall, 'startedAt' | 'voiceNames'>,
  data: CompassCallData,
  practice: boolean,
): CompassLine[] {
  const seconds = (at: number) => Math.max(0, Math.floor((at - call.startedAt) / 1_000));
  const who = whoOf(data.lines, call.voiceNames);
  const spoken = data.lines.map((line, index) => ({
    at: line.tStart,
    line: {
      id: line.id ?? `line-${index + 1}`,
      speaker: line.speaker,
      ...(who(line) ? { who: who(line)! } : {}),
      text: line.text.trim().slice(0, COMPASS_LIMITS.lineChars),
      at: seconds(line.tStart),
    } satisfies CompassLine,
  }));
  const answered = practice
    ? data.answers.map((answer) => ({
        at: answer.createdAt,
        line: {
          // The id the live loop gives the same answer.
          id: `a:${answer.id}`,
          speaker: 'them',
          who: 'Assistant',
          text: answer.text.trim().slice(0, COMPASS_LIMITS.lineChars),
          at: seconds(answer.createdAt),
        } satisfies CompassLine,
      }))
    : [];
  const all = [...spoken, ...answered]
    .sort((a, b) => a.at - b.at)
    .map((item) => item.line)
    .filter((line) => line.text !== '')
    .slice(-COMPASS_LIMITS.resultsLines);
  let first = 0;
  let chars = all.reduce((total, line) => total + line.text.length, 0);
  while (chars > COMPASS_LIMITS.resultsChars && first < all.length) {
    chars -= all[first]!.text.length;
    first += 1;
  }
  return all.slice(first);
}

/**
 * The results without any quote (a session that does not save its transcript keeps none).
 *
 * @param results The results.
 * @returns The same results, every quote ''.
 * Called from: writeCompassResults(); tests
 */
export function withoutQuotes(results: CompassResults): CompassResults {
  const bare = (evidence: Evidence): Evidence => ({ ...evidence, quote: '' });
  return {
    ...results,
    scorecard: results.scorecard.map((score) => ({
      ...score,
      evidence: score.evidence.map(bare),
    })),
    facts: results.facts.map((fact) => ({ ...fact, evidence: bare(fact.evidence) })),
  };
}

/**
 * Writes and saves one call's Compass results (one request, COMPASS_RESULTS_TIMEOUT_MS at most).
 *
 * @param call    The call.
 * @param session Its session.
 * @param data    Its lines and answers.
 * @param deps    What it needs from outside (tests).
 * @returns How it went. Never throws.
 * Called from: src/core/live/afterCall.ts (createAfterCallDeps); tests
 */
export async function writeCompassResults(
  call: StoredCall,
  session: Session,
  data: CompassCallData,
  deps: Partial<CompassResultsDeps> = {},
): Promise<CompassResultsOutcome> {
  const use = { ...REAL, ...deps };
  const setup = session.compass;
  if (!setup || data.lines.length === 0) return { status: 'skipped' };
  try {
    const stored = await use.state(call.id);
    const practice = stored?.practice ?? false;
    const lines = compassResultLines(call, data, practice);
    if (lines.length === 0) return { status: 'skipped' };
    const minutesUsed = Math.max(0, Math.round(call.durationMs / 60_000));
    const log = stored?.state.log ?? [];
    const body: CompassResultsRequest = {
      callId: call.id,
      brief: await use.brief(session, {
        themName: theirName(session, { themName: call.themName }) ?? '',
      }),
      state: stored ? stateBrief(stored.state) : null,
      log: log.map(({ text, goalId, status }) => ({ text, goalId, status })),
      lines,
      minutesUsed,
      practice,
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<{ ok: false; code: CompassErrorCode }>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, code: 'retry_later' }), use.timeoutMs);
    });
    const reply = await Promise.race([use.request(body), late]).finally(() => clearTimeout(timer));
    if (!reply.ok) return { status: 'failed', code: reply.code };
    const checked: CompassResults = {
      ...checkResults(reply.data.results, setup.goals, lines),
      practice,
    };
    // Quotes are the call's words: kept only where the transcript itself is.
    const keepQuotes = session.saveTranscript && call.saveTranscript;
    const row: StoredCompassResults = {
      callId: call.id,
      sessionId: session.id,
      goals: setup.goals,
      results: keepQuotes ? checked : withoutQuotes(checked),
      log,
      minutesUsed,
      ...(setup.plannedMinutes ? { plannedMinutes: setup.plannedMinutes } : {}),
      createdAt: use.now(),
    };
    await use.save(row);
    console.info('compass: results saved', {
      callId: call.id,
      lines: lines.length,
      goals: row.results.scorecard.length,
      facts: row.results.facts.length,
      input: reply.data.usage.input_tokens,
      output: reply.data.usage.output_tokens,
    });
    return { status: 'saved' };
  } catch {
    return { status: 'failed', code: 'internal' };
  }
}
