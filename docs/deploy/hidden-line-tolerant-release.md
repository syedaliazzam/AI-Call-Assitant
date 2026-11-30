# Release: hidden lines read tolerantly (web only, 30 Nov 2026)

ADR-0143; architecture 4.74.0. Web only: the desktop apps load the new site with no update. The prompt is unchanged (every prompt byte-identical); only the live route's reader (`apps/web/src/server/answer-meta.ts`, `app/api/answer/route.ts`) changes.

- **Rollback target, recorded before the deploy:** production was `https://kite-call-assistant-kzonzhktr-paramount-intelligence.vercel.app` (`dpl_2ERYFTicE72hgDqJAnEzu27iMK6U`, created 30 Nov 2026 18:11 PKT, `main` @ `4f0c183`, ADR-0140; later commits on `main` were docs and scripts only).
- **Rollback:** `vercel rollback https://kite-call-assistant-kzonzhktr-paramount-intelligence.vercel.app --yes` (from a folder linked to `kite-call-assistant`). After a rollback, new deploys need `vercel promote`. Or revert the merge on `main` (`git revert -m 1 <merge commit>`) and deploy.
- **Gate:** passed (`docs/testing/answer-eval.md`, "Hidden lines, 30 Nov 2026").

## After the deploy

- Production end-to-end with a disposable test account, deleted afterwards: an answer streams with its label and text (`tests/e2e-prod/cv-background.spec.ts`), and the sign-in suite (`domain.spec.ts`).
