# Release: Compass fast runs and practice fixes (web only; 3 Dec 2026)

ADR-0175; architecture 4.90.0. Code: `main` @ `e70700c` (pull request 78). No desktop code changed, so Windows stays at 1.7.12 and Mac at 1.8.8.

## Checks before publishing

- Lint, typecheck, unit tests (web 3,589 in 389 files; desktop 370 in 29 files) and the web build passed locally.
- **CI:** green on the pull request (run 47045212878: web lint, typecheck and unit tests; speech-to-text integration test; Windows desktop smoke test).
- The plan card's new "past ten goals" state was rendered in happy-dom (`PlanCard.overCap.test.tsx`); it was not looked at in a browser.
- **Not run, as asked:** evaluations, paid API calls, test accounts. **Not checked:** a real Compass run with the new limits (no request of this version has reached OpenAI), real role-play answers, and the desktop app on screen.

## Expected run time per update (not measured)

Replies of 100 to 250 output tokens instead of up to 640. At the speed the developer's call log implies for runs 1 to 5 (640 tokens in about 10 s), about 2 to 4 s per run; a run is given up at 8 s on the device and 10 s on the server. The call log now shows `ms`, `firstMs`, `tps` (output tokens per second), `lines`, `recent`, `folded` and `small` per run, so the next 10-minute practice measures it.

## Settings

Unchanged: `KITE_COMPASS_ENABLED` = `true`, `KITE_COMPASS_USERS` not set (admins only), the Compass models.

## Published

- **Web:** `kite-call-assistant-9bhcmzyuj` (`dpl_J66bNiQZcUzgnBcoZAYK2dyvJWuY`). Signed out, the sign-in page answers 200 and `/api/compass/live`, `/plan` and `/access` answer 401, on call.paramountintelligence.co. **Rollback target:** `https://kite-call-assistant-fgnl9a0ut-paramount-intelligence.vercel.app` (`dpl_GBmaXNEdymQsP6NmJ53kJpz3uJNp`).

## Rollback

| What broke | Do this |
|---|---|
| Compass only | Set `KITE_COMPASS_ENABLED` to `false` in Production and redeploy. |
| The web part | `vercel rollback https://kite-call-assistant-fgnl9a0ut-paramount-intelligence.vercel.app --yes`. Stored data needs nothing: plans, states and results keep their format. |
