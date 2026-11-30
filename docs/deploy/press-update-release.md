# Release: a press is updated only when the other person really went on (web only, 1 Dec 2026)

ADR-0147; architecture 4.78.0. Web only: Windows 1.7.6 and Mac 1.8.3 load the new site with no update. No prompt or server change.

- **Rollback target, recorded before the deploy:** production was `https://kite-call-assistant-5egef2f5r-paramount-intelligence.vercel.app` (`dpl_54SHTbh4pvVgaxtkzKJDgNpUm1To`, `main` @ `031ede1`, ADR-0146).
- **Rollback:** `vercel rollback https://kite-call-assistant-5egef2f5r-paramount-intelligence.vercel.app --yes`, from a folder linked to `kite-call-assistant`. After a rollback, new deploys need `vercel promote`. Alternatively, revert merge `c3ea6b3` on `main` and deploy.

## Deploy (1 Dec 2026)

| Deploy | `main` | What it added |
|---|---|---|
| `kite-call-assistant-2b69a3g64` (`dpl_DwZib5DmFCHk94UxfUNr5fcCBLsj`) | `c3ea6b3` | The in-place update of a press needs their words to go on at least 0.6 s past the press. |

## Checks

- Lint, typecheck, unit tests (web 3,143, desktop 348) and the production build passed.
- **Simulated calls** (`sim-calls.spec.ts`): 20 of 20.
  - "f) Batch D" had failed on `main` since ADR-0132: a finished press was asked again with the next question. It now passes.
  - Its grey-press step now says the rest of the sentence 1 s after the press, as a person would.
- **Key-press evaluation** (`eval-press.ts`, 25 invented scenarios, fast model, about $0.011 for both runs). This change does not touch the first answer the evaluation measures; the results are within the noise of about two rows:
  - all checks passed in 14 of 25 before and 16 of 25 after;
  - cut-off cases 2 of 3 before, 3 of 3 after.
- **Production, the long synthetic call** (`long-call.spec.ts`, Chromium, disposable account, deleted afterwards). The same 16 minutes (from 975 s: two interviewers, follow-ups, overlaps, quick turns) as run 2 of the investigation (before):

  | | Before (run 2) | After |
  |---|---|---|
  | Presses after a question asked a second time | 11 of 24 | **0 of 24** |
  | Follow-up presses asked a second time | 4 of 12 | **0 of 12** |
  | Double presses asked a second time | 5 of 6 | **0 of 6** |
  | Presses during a question updated (as intended) | 4 of 6 | **6 of 6** |
  | First answers cut off mid-stream | 17 | **0** |
  | Answer requests for the same presses (sent + re-asks) | 63 (40 + 23) | **48 (42 + 6)** |
  | Transcript lines lost | 0 | 0 of 86 |

  The first 12 minutes (720 s) were run as well: presses during a question updated 4 of 4, after one 0 of 16 (1 of 16 before), no answer cut off, 0 of 41 lines lost.

## For the team: test the Answer key

**Windows (Ctrl+Enter) and Mac (⌘ Enter)**, after closing and reopening Paramount AI:

1. In a practice call, let the other person ask a question.
2. About half a second after they finish, press the Answer key.
3. Expected: one answer appears and stays. It does **not** restart or change about 3 seconds later.
4. Press the key while they are still asking a long question. The answer appears at once and is updated once, in place, when they finish (as before).
