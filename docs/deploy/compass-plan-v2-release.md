# Release: Compass planner v2, plan states, one-screen editor, "Fix it for me", live suggestions (web only; 3 Dec 2026)

ADR-0176; architecture 4.91.0. Code: `main` @ `56bc38e` (pull request 79). No desktop code changed, so Windows stays at 1.7.12 and Mac at 1.8.8. Quit and reopen the desktop app once so both of its windows load the new web version.

## Checks before publishing

- Lint, typecheck, unit tests (web 3,639 in 392 files; desktop 370 in 29 files) and the web build passed locally.
- **CI:** green on the pull request (run 47144669075: web lint, typecheck and unit tests; speech-to-text integration test; Windows desktop smoke test).
- **Pictures:** the plan card (draft and locked, light and dark), "Fix it for me" with its preview, and the live card (normal and short of time) were rendered headlessly with the app's stylesheet and looked at. They were not seen in the desktop app.
- **Planner samples:** the investigation's 10 invented sessions on the production planner code. 20 runs were started and 19 completed, for $0.031 in all (cap $1). The last run failed on the network before any reply; that session was scored from the first round's saved reply with the final code. Results are in ADR-0176.
- **Not run, as asked:** evaluations, replay tests, test accounts. **Not checked:** a live call with the new suggestions, and "Fix it for me" against production.

## Settings

Unchanged: `KITE_COMPASS_ENABLED` = `true`, `KITE_COMPASS_USERS` not set (admins only), the Compass models.

## Published

- **Web:** `kite-call-assistant-or04k0bbm` (`dpl_Gu8jtMnBA3hgLeQSischqqQH5geU`). Signed out, the sign-in page answers 200, and `/api/compass/access`, `/plan` and `/live` answer 401 on call.paramountintelligence.co.
- **Rollback target:** `https://kite-call-assistant-9bhcmzyuj-paramount-intelligence.vercel.app` (`dpl_J66bNiQZcUzgnBcoZAYK2dyvJWuY`, ADR-0175).

## Rollback

| What broke | Do this |
|---|---|
| Compass only | Set `KITE_COMPASS_ENABLED` to `false` in Production and redeploy. |
| The web part | `vercel rollback https://kite-call-assistant-9bhcmzyuj-paramount-intelligence.vercel.app --yes`. Plans saved by this version keep working there: `state` is ignored, and `confirmed` still says whether a plan was locked. There a goal of kind "agree" reads as "learn" by either side (as before ADR-0176), and a goal from "Your aim" as "You". |
