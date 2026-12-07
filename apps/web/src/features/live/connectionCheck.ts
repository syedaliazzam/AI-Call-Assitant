/**
 * File: apps/web/src/features/live/connectionCheck.ts
 * Purpose: The result types and labels of the overlay's ⋮ → Run connection check, kept out of the
 *          component so the rule for the optional speech model can be tested on its own.
 * Used by: src/features/live/CompactLive.tsx; tests/unit/features/live/connectionCheck.test.ts
 * Depends on: nothing
 * Architecture: docs/architecture/kite-architecture-v3.1.md §5 (compact view)
 */

/**
 * One line of the connection check: passed, failed, or 'optional' (not ready, but not needed:
 * the speech model while cloud transcription carries the call).
 */
export type CheckResult = boolean | 'optional';

/**
 * The speech-model line. With cloud transcription on, the on-device model is only a fallback, so a
 * model that is not downloaded is shown as optional instead of a red Fail.
 *
 * @param ready True when the on-device model is downloaded and ready.
 * @param cloud True when cloud transcription is on for this account.
 * @returns true when ready; 'optional' when not ready and cloud is on; false otherwise.
 * Called from: runConnectionCheck() in CompactLive.tsx
 */
export function speechModelResult(ready: boolean, cloud: boolean): CheckResult {
  if (ready) return true;
  return cloud ? 'optional' : false;
}

/**
 * How a result is shown: its words and its theme colour class (neutral for optional).
 *
 * @param result The line's result.
 * @returns The label and the class name.
 * Called from: CompactLive.tsx (the Connection check dialog)
 */
export function checkResultView(result: CheckResult): { label: string; className: string } {
  if (result === 'optional')
    return { label: 'Optional, not downloaded', className: 'text-ui-muted' };
  return result
    ? { label: 'Pass', className: 'text-ui-success' }
    : { label: 'Fail', className: 'text-ui-danger' };
}
