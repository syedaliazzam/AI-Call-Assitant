# Release: the CV match line reads the user's background (web only, 30 Nov 2026)

ADR-0140; architecture 4.73.0. Web only: the desktop apps load the new site with no update. One server file changes (`apps/web/src/server/prompts/experience.ts`); no prompt text, contract or hidden-line change.

- **Rollback target, recorded before the deploy:** production was `https://kite-call-assistant-cscupwr5s-paramount-intelligence.vercel.app` (`dpl_7VSMTE3BMmPWY8Lr4T4EWdYAnwTW`, created 29 Nov 2026 04:21 PKT, `main` @ `4d8a3ff`).
- **Rollback:** `vercel rollback https://kite-call-assistant-cscupwr5s-paramount-intelligence.vercel.app --yes` (from a folder linked to `kite-call-assistant`). After a rollback, new deploys need `vercel promote`. Or revert the change on `main` (`git revert -m 1 <merge commit>`) and deploy.
- **Gate:** passed (`docs/testing/answer-eval.md`, "Fix 1, the CV match line reads the user's background").

## After the deploy

- Production end-to-end with a disposable test account, deleted afterwards: `tests/e2e-prod/cv-background.spec.ts` (one typed own-experience question on an invented interview session whose instructions hold the user's story; the answer must tell that story), and the sign-in suite (`domain.spec.ts`).
