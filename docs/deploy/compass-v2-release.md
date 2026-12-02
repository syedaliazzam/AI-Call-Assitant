# Release: Compass v2 (web only; 3 Dec 2026)

ADR-0169 to ADR-0173; architecture 4.88.0. Code: `main` @ `8b04733` (pull request 76). No desktop code changed, so Windows stays at 1.7.11 and Mac at 1.8.7.

## Checks before publishing

- Lint, typecheck, unit tests (web 3,559; desktop 370) and the web build passed locally. The Windows installer was built from this code (1.7.11, not published).
- **CI:** green on the pull request (run 46957133752) and on `main` @ `8b04733` (run 46958034373).
- **Mac build** (dry run, nothing published): the first run (46957140244) got no Mac runner. The second (46960072621, `main`): ALL CHECKS PASSED.
- The card, the overlay's left side, the plan card and its editor were rendered once in a headless browser with invented data; a layout fault found there (the question's parts overlapping) was fixed.
- **Not run, as asked:** evaluations, replay tests, paid API calls, test accounts. **Not checked:** a real plan, a real live run, the results and the follow-up (no request of this version has reached OpenAI), and the desktop app on screen.

## Settings

- Unchanged: `KITE_COMPASS_ENABLED` = `true`, `KITE_COMPASS_USERS` not set (admins only).
- Migrations 0012 and 0013 were not run by Claude (docs/deploy/compass-migration.md). Built-in playbooks need neither.

## Published

- **Web:** `kite-call-assistant-4ygozkevz` (`dpl_GHB2Rdeyc9pnjj6BSy7j2vhtQBBz`), on call.paramountintelligence.co. Signed out, every `/api/compass/*` route answers 401. **Rollback target:** `https://kite-call-assistant-8hqh8klke-paramount-intelligence.vercel.app` (`dpl_aT5PRPsKAsFnZt9WvbgRgzyujkjS`).

## Rollback

| What broke | Do this |
|---|---|
| Compass only | Set `KITE_COMPASS_ENABLED` to `false` in Production and redeploy. |
| The web part | `vercel rollback https://kite-call-assistant-8hqh8klke-paramount-intelligence.vercel.app --yes`. The first version cannot read version 2 plans: in such sessions Compass stays silent and their Meeting goals step may not open, so switch Compass off too (`KITE_COMPASS_ENABLED`). Calls, answers and the stored data are not affected. |
