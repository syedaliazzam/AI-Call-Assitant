# Release: the CV match line reads the user's background (web only, 30 Nov 2026)

ADR-0140; architecture 4.73.0. Web only: the desktop apps load the new site with no update. One server file changes (`apps/web/src/server/prompts/experience.ts`); no prompt text, contract or hidden-line change.

- **Rollback target, recorded before the deploy:** production was `https://kite-call-assistant-cscupwr5s-paramount-intelligence.vercel.app` (`dpl_7VSMTE3BMmPWY8Lr4T4EWdYAnwTW`, created 29 Nov 2026 04:21 PKT, `main` @ `4d8a3ff`).
- **Rollback:** `vercel rollback https://kite-call-assistant-cscupwr5s-paramount-intelligence.vercel.app --yes` (from a folder linked to `kite-call-assistant`). After a rollback, new deploys need `vercel promote`. Or revert the change on `main` (`git revert -m 1 <merge commit>`) and deploy.
- **Gate:** passed (`docs/testing/answer-eval.md`, "Fix 1, the CV match line reads the user's background").

## After the deploy

- Production end-to-end with a disposable test account, deleted afterwards: `tests/e2e-prod/cv-background.spec.ts` (one typed own-experience question on an invented interview session whose instructions hold the user's story; the answer must tell that story), and the sign-in suite (`domain.spec.ts`).

### Result (30 Nov 2026)

- Deployed: `https://kite-call-assistant-kzonzhktr-paramount-intelligence.vercel.app` (`dpl_2ERYFTicE72hgDqJAnEzu27iMK6U`, `main` @ `4f0c183`). The first deploy command's output was cut off; it also made a production deployment (`emv0lxn9p`, the same commit), replaced two minutes later.
- `cv-background.spec.ts` on production, with a fresh disposable account: **before the deploy 0 of 2** told the story (an "I would…" approach both times); **after, 3 of 3** (past tense, the 9 s → 2 s result, no approach). 5 Claude requests in all.
- `domain.spec.ts`: 6 passed, 1 skipped (the admin-page test, which needs a disposable admin account).
- The account was deleted afterwards (`delete-test-accounts --prod`: 1 user row).
