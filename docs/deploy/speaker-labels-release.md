# Release: speaker labels for the other side (web only, 29 Nov 2026)

ADR-0138; architecture 4.71.0. Web only: the desktop apps load the new site with no update.

- **Rollback target, recorded before the deploy:** production was `https://kite-call-assistant-ojrn8b0ec-paramount-intelligence.vercel.app` (`dpl_EYMQVt5NuxRqeKaDoWp1foMSzwqr`, created 28 Nov 2026 01:36 PKT, `main` @ `862dd11`).
- **Rollback:** `vercel rollback https://kite-call-assistant-ojrn8b0ec-paramount-intelligence.vercel.app --yes` (from a folder linked to `kite-call-assistant`). After a rollback, new deploys need `vercel promote`. A faster switch-off with no rollback: set `KITE_STT_DIARIZE=off` in Vercel (Production) and redeploy the environment; calls then open no labeller and read as before (lines already saved keep their voices, which only change names).
- **Gate:** passed (`docs/testing/answer-eval.md`, "Step 1, speaker labels").

## After the deploy

- Production end-to-end with a disposable test account, deleted afterwards; `/api/stt/token` lists the labeller model.

### Result (29 Nov 2026)

- Production end-to-end (domain, desktop-link, launcher, sync-api, sync-devices, legacy-upload, duplicate-and-keys): 27 passed, 1 skipped (the admin-page test, which needs a disposable admin account), with a fresh disposable account, deleted afterwards (`delete-test-accounts --prod`).
