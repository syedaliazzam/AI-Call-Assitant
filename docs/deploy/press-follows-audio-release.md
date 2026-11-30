# Release: the Answer key follows the other side's audio (web only, 1 Dec 2026)

ADR-0146; architecture 4.77.0. Web only: Windows 1.7.6 and Mac 1.8.3 load the new site with no update. No prompt or server change, so no eval group was affected and no eval ran.

- **Rollback target, recorded before the deploy:** production was `https://kite-call-assistant-mhdj4sjk7-paramount-intelligence.vercel.app` (`dpl_KDnqhuR4Y3vHDDtQbymsAfsFUeLi`, `main` @ `d715735`, ADR-0145).
- **Rollback:** `vercel rollback https://kite-call-assistant-mhdj4sjk7-paramount-intelligence.vercel.app --yes`, from a folder linked to `kite-call-assistant`. After a rollback, new deploys need `vercel promote`. Alternatively, revert merge `031ede1` on `main` and deploy.

## Deploy (1 Dec 2026)

| Deploy | `main` | What it added |
|---|---|---|
| `kite-call-assistant-5egef2f5r` (`dpl_54SHTbh4pvVgaxtkzKJDgNpUm1To`) | `031ede1` | Their sound lasting 1.5 s counts like their words for who Ctrl+Enter answers (and the bar-2 hint). |

## Checks

- Lint, typecheck, unit tests (web 3,141, desktop 348) and the production build passed.
- **Production end-to-end** (`tests/e2e-prod/press-target.spec.ts`, Chromium, disposable account, deleted afterwards). The other side's share plays 6 s of a tone (sound with no words, so no "Them" line), the microphone stays silent, and Ctrl+Enter is pressed 1 s after the tone:

  | Production | "Them" lines | The press went to | Decision |
  |---|---|---|---|
  | Before (ADR-0145 build) | 0 | the user's own words (`own-question`) | `own-none` ("nothing to answer") |
  | After (this build) | 0 | the other side (`hotkey`) | `nothing-new` ("Nothing from the other person yet") |

## For the team: test the Answer key

**Windows (Ctrl+Enter) and Mac (⌘ Enter)**, after closing and reopening Paramount AI:

1. In a practice call, let the other person ask a question, then answer it yourself for more than 2 minutes while they stay silent.
2. As soon as they start their next question, press the Answer key.
3. Expected:
   - the answer is to **their** question, not to your own long answer;
   - the hint on the overlay's bar 2 shows **Them**.
4. On your own, with nothing playing on the computer, the hint shows **You**, and the key answers your own words as before.
5. Note: music or a video playing on the computer counts as the other side, as before. Ctrl+Shift+Space / ⌘⇧Space always answers your own words.
