# Release: readable call diagnostics (web only, 1 Dec 2026)

ADR-0145; architecture 4.76.0. Web only: Windows 1.7.6 and Mac 1.8.3 load the new site with no update. No prompt or server change, so no eval group was affected and no eval ran.

- **Rollback target, recorded before the deploy:** production was `https://kite-call-assistant-dpabb1q6i-paramount-intelligence.vercel.app` (`dpl_8ZLzo17VVKVJAChH2Ypmy4FM2jVo`, `main` @ `b0a20e2`, ADR-0144).
- **Rollback:** `vercel rollback https://kite-call-assistant-dpabb1q6i-paramount-intelligence.vercel.app --yes`, from a folder linked to `kite-call-assistant`. After a rollback, new deploys need `vercel promote`. Alternatively, revert merge `d715735` on `main` and deploy.

## Deploy (1 Dec 2026)

| Deploy | `main` | What it added |
|---|---|---|
| `kite-call-assistant-mhdj4sjk7` (`dpl_KDnqhuR4Y3vHDDtQbymsAfsFUeLi`) | `d715735` | The light trace on every call, saved every 30 s; Download call log in the overlay's ⋮ menu; the live-reliability investigation and its test harness (docs and tests). |

## Checks

- Lint, typecheck, unit tests (web 3,136, desktop 348) and the production build passed.
- **Production end-to-end** (`tests/e2e-prod/call-log.spec.ts`, Chromium, disposable account, deleted afterwards, "Timing trace" off):

  | Check | Result |
  |---|---|
  | Download call log from the overlay page (`/compact/<id>`, as the desktop overlay shows it) | A version 3 file with the running call (not ended) |
  | Its trace | Light: `hotkey` (from the page), `press`, `press-decision`, `press-update`, `socket-open`, `memory`, 2 `minute` summaries (both with "Them" sound and lines); none of the heavy kinds |
  | Reload of the call page mid-call | The 14 events saved before it were kept |

- The first two runs failed in the test itself, not in the app:
  - the menu has the row and its info button, both named "Download call log" (fixed with an exact name);
  - a diagnostic run confirmed that the call kept running and its log was being saved.

## For the team: test the call log

**Windows (desktop app 1.7.6) and Mac (1.8.3)**, after closing and reopening Paramount AI so it loads the new site:

1. Start a call on any session and talk for a minute; press the Answer key once.
2. Open the overlay's **⋮** menu: below **Open call window** there is **Download call log**, with an ⓘ that says what is in it.
3. Choose it. A save dialog opens; save the file (`paramount-ai-call-log-….json`).
4. Expected: the file opens in a text editor and holds:
   - ids and times only, never words;
   - your call, with `"endedAt": null` while it runs;
   - entries such as `"hotkey"`, `"press"`, `"minute"`.
5. After any call where a key did nothing or lines went missing: download the log straight after End and send it with the time of the problem.
