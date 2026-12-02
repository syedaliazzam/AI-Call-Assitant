# Release: Compass, and GPT retired from the answers (web, Windows 1.7.11, Mac 1.8.7; 2 Dec 2026)

ADR-0163 to ADR-0168; architecture 4.87.0. Code: `main` @ `9b5f92e` (pull request 75) and `454c4f7` (two integration-test pins).

## Checks before publishing

- Lint, typecheck, unit tests (web 3,459; desktop 370), the web build and the Windows build passed locally.
- **CI:** red on the pull request and on the first `main` run (46906297236, 46906842290): the review test pinned the export layout at 5 (it is 6). Green on `main` @ `454c4f7` (run 46907403462), the Windows smoke job included.
- The overlay's layout was rendered once in a headless browser with invented data (Compass alone, with the answer, with the transcript, three side by side, right and bottom positions).
- **Windows 1.7.11:** the installer's SHA-512 matches `latest.yml`. The local install check (an old app updating itself) was not run.
- **Not run, as asked:** evaluations, replay tests, paid API calls, test accounts. So no Compass request has reached OpenAI yet. **Not checked:** a real call, the desktop app on screen, a real Mac.

## Settings

- `KITE_COMPASS_ENABLED` = `true` in Production (added with this release). `KITE_COMPASS_USERS` is not set: admins only. Provider and models use their defaults (openai, gpt-5.6-luna, gpt-5.6-terra).
- Migration `0012_compass` is **not run** (docs/deploy/compass-migration.md).

## Published

- **Web:** `kite-call-assistant-8hqh8klke` (`dpl_aT5PRPsKAsFnZt9WvbgRgzyujkjS`), on call.paramountintelligence.co. **Rollback target:** `https://kite-call-assistant-l790mqjup-paramount-intelligence.vercel.app` (`dpl_CF8uy1s4o6XGaYptpBV6fojq6pQT`).
- **Windows 1.7.11:** https://github.com/Zainpak123/kite-releases/releases/tag/v1.7.11 (**Latest**). SHA-256:
  - `Paramount-AI-Setup-1.7.11.exe` `9cebcb0280a298b3e9fd7c789003b78b87bfcee245f0c154c661c49ce77cd897`
  - `Paramount-AI-Setup-1.7.11.exe.blockmap` `c4eff43fab51af1f270bbcaadad5d14481fb34cf20026a1594a6e7383d63cbca`
  - `latest.yml` `497fef77a061ecf3c302821fb3c19277ca50e5a6f3a1044d45e99f06228b4c9f`
- **Mac 1.8.7:** publish run https://github.com/syedaliazzam/AI-Call-Assitant/actions/runs/46912274224 (success; the first run, 46909117059, got no Mac runner). SHA-256:
  - `latest-mac.yml` `73bf669945a4c86c945ab9898aac41671c63693f2f0e53ab4811ff8c5687ff0b`
  - `Paramount-AI-1.8.7-universal-mac.zip` `3ed36b56c64c45c268db2339e72732146e81105da5a92589472a19680d621ecc`
  - `Paramount-AI-1.8.7-universal-mac.zip.blockmap` `a8286b122d91cc03e1e393ff3e6b99c7f8ea641e84a415ed4fda87a0457f2900`
  - `Paramount-AI-1.8.7-universal.dmg` `55eaeed1143af4040be1aefdd44e370e1c1303d480ee9376dbf72aacebd33f5b`

## Rollback

| What broke | Do this |
|---|---|
| Compass only | Set `KITE_COMPASS_ENABLED` to `false` in Production and redeploy. |
| The web part | `vercel rollback https://kite-call-assistant-l790mqjup-paramount-intelligence.vercel.app --yes` (IndexedDB stays at version 14; the older page opens it as installed). |
| **Windows 1.7.11** (before many have it) | `gh release edit v1.7.10 -R Zainpak123/kite-releases --latest`; fix forward as 1.7.12. |
| **Mac 1.8.7** | Delete only `latest-mac.yml` from `mac-latest` to stop it spreading; publish a fixed 1.8.8. |
