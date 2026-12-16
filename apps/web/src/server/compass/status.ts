/**
 * File: apps/web/src/server/compass/status.ts
 * Purpose: ADR-0187: the Compass call status. A fixed prompt suffix (never stored with the admin's editable
 *          instruction) asks every chat reply to end with one machine line,
 *          [[status: on-track|attention|off-track|early; confidence: high|low; reason: <=12 words]].
 *          The chat route passes the streamed reply through a StatusStripper, which holds back anything that could
 *          be the start of that line, removes the line from the text the user sees and parses it strictly: an
 *          unknown level, a malformed line or no line at all gives no status (never a guess).
 * Used by: src/server/compass/prompt.ts (the suffix), app/api/compass/chat/route.ts (the stripper)
 * Depends on: @kite/shared (toCompassStatus, COMPASS_STATUS_QUESTION)
 * Architecture: docs/decisions/ADR-0187-compass-call-status-indicator.md; ADR-0180, ADR-0182
 *
 * The reason is the user's call content: it is never logged (the route logs the level only).
 */
import 'server-only';
import { COMPASS_STATUS_QUESTION, toCompassStatus, type CompassStatus } from '@kite/shared';

/**
 * ADR-0187: the fixed instruction added after the coach instruction in force. It is code, not data: an admin who
 * edits the coach instruction (Admin → Compass) can never remove it, so the status line keeps its exact form.
 */
export const STATUS_SUFFIX = `Call status line (required, the app reads it): end every reply with one final line in exactly this form, with nothing after it:
[[status: LEVEL; confidence: CONFIDENCE; reason: REASON]]
LEVEL is one of: on-track (the user is getting what they came for), attention (something important is missing, unclear or drifting), off-track (the call is going against what the user came for), early (too little has been said to judge). CONFIDENCE is high when the transcript clearly shows it, otherwise low. REASON is at most 12 plain words naming the main evidence or gap. Judge only from the transcript and the call details. The app removes this line before the user sees your reply, so never mention it or refer to it. If the question is exactly "${COMPASS_STATUS_QUESTION}", reply with the status line alone.`;

/** What the status line starts with (compared without case). */
const MARK = '[[status';

/**
 * The longest a status line may be, characters. A "[[status" that is not closed within this is ordinary text and is
 * shown, so a stray bracket never holds the rest of a reply back.
 */
const MAX_LINE_CHARS = 400;

/** A complete status line: the three fields in order, nothing else. */
const LINE =
  /^\[\[status:\s*([a-z-]+)\s*;\s*confidence:\s*([a-z]+)\s*;\s*reason:\s*([^\]\n]+?)\s*\]\]$/i;

/**
 * Parses one status line strictly.
 *
 * @param line The line, from "[[status" to "]]".
 * @returns The status, or null when the line is malformed or a value is unknown.
 * Called from: StatusStripper; tests
 */
export function parseStatusLine(line: string): CompassStatus | null {
  const match = LINE.exec(line.trim());
  if (!match) return null;
  return toCompassStatus({
    level: match[1]!.toLowerCase(),
    confidence: match[2]!.toLowerCase(),
    reason: match[3]!,
  });
}

/**
 * How much of the end of the text to hold back: a piece that could be the start of the status line ("[", "[[st",
 * …) and the white space just before it, so the line break before the status line is never shown either.
 *
 * @param text Text with no complete "[[status" in it.
 * @returns The index from which to hold.
 */
function holdFrom(text: string): number {
  const lower = text.toLowerCase();
  let at = text.length;
  for (let length = Math.min(MARK.length - 1, text.length); length > 0; length -= 1) {
    if (MARK.startsWith(lower.slice(-length))) {
      at = text.length - length;
      break;
    }
  }
  while (at > 0 && /\s/.test(text[at - 1]!)) at -= 1;
  return at;
}

/**
 * ADR-0187: removes the status line from a streamed reply and reads it. Feed each piece to push(), send what it
 * returns, then call end() once and send what that returns. `status` then holds the parsed status (null when the
 * reply had no valid status line; when it had several, the last one counts).
 *
 * Called from: POST in app/api/compass/chat/route.ts; tests
 */
export class StatusStripper {
  /** The parsed status, after end(). */
  status: CompassStatus | null = null;
  /** Text received but not given out yet. */
  private held = '';
  /** True while `held` starts with "[[status" that has not closed yet. */
  private inLine = false;

  /**
   * Takes the next piece of the reply.
   *
   * @param piece The piece.
   * @returns The text that can be shown now (may be '').
   */
  push(piece: string): string {
    this.held += piece;
    return this.drain(false);
  }

  /**
   * Ends the reply: a status line that never closed (a reply cut at its token limit) is dropped, never shown.
   *
   * @param cut True when the reply stopped at its token limit (ADR-0196): a held end that could be the start of the
   *            status line ("[[", "[[sta") is dropped too, with the blank line before it, instead of being shown.
   * @returns The rest of the text to show (may be '').
   */
  end(cut = false): string {
    if (cut && !this.inLine) {
      const keep = holdFrom(this.held);
      this.held = this.held.slice(0, keep);
    }
    return this.drain(true);
  }

  /**
   * Gives out what is certainly not part of a status line.
   *
   * @param final True at the end of the reply.
   * @returns The text to show.
   */
  private drain(final: boolean): string {
    let out = '';
    for (;;) {
      if (this.inLine) {
        const close = this.held.indexOf(']]');
        const tooLong = close >= 0 ? close + 2 > MAX_LINE_CHARS : this.held.length > MAX_LINE_CHARS;
        if (tooLong) {
          // Too long for a status line: ordinary text after all. Show its start and look again after it.
          this.inLine = false;
          out += this.held.slice(0, MARK.length);
          this.held = this.held.slice(MARK.length);
          continue;
        }
        if (close < 0) {
          if (final) {
            this.held = '';
            this.inLine = false;
          }
          return out;
        }
        this.status = parseStatusLine(this.held.slice(0, close + 2));
        this.held = this.held.slice(close + 2);
        this.inLine = false;
        continue;
      }
      const at = this.held.toLowerCase().indexOf(MARK);
      if (at >= 0) {
        // The white space before the line is part of it (the reply should not end with a blank line).
        out += this.held.slice(0, at).trimEnd();
        this.held = this.held.slice(at);
        this.inLine = true;
        continue;
      }
      if (final) {
        out += this.held.trimEnd();
        this.held = '';
        return out;
      }
      const keep = holdFrom(this.held);
      out += this.held.slice(0, keep);
      this.held = this.held.slice(keep);
      return out;
    }
  }
}
