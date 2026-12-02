# Release: the old shortcuts are back, except four groups (web, Windows 1.7.10, Mac 1.8.6; 2 Dec 2026)

ADR-0162; architecture 4.85.0. Code: `main` @ `c3103df` (pull request 74).

## Checks before publishing

- Lint, typecheck, unit tests (web 3,283; desktop 364), the web build and the Windows build passed. Locally, 95 of 95 UI tests passed (`ui-kit`, `answers`, `sim-calls`, `live`, `launcher`), with the two outdated since ADR-0155 and ADR-0156 updated.
- **CI:** green on the pull request (run 46824242629) and on `main` (run 46825175420). On the pull request the Windows smoke test failed once (a page not loaded within 5 s, and the tests after it) and passed on the rerun; no shell code changed.
- **Windows 1.7.10:** local install check PASS ("1.7.9 found and downloaded 1.7.10, and verified it").
- **Not checked:** the keys inside Teams, Meet and Zoom, a real Mac, the install step itself.

## Published

- **Web:** `kite-call-assistant-l790mqjup` (`dpl_CF8uy1s4o6XGaYptpBV6fojq6pQT`). **Rollback target:** `https://kite-call-assistant-3lbg0sng5-paramount-intelligence.vercel.app` (`dpl_6dV3kQjrqgbm54q9ZSyRQ7TVM7WC`).
- **Windows 1.7.10:** https://github.com/Zainpak123/kite-releases/releases/tag/v1.7.10 (**Latest**). Real feed: PASS. SHA-256:
  - `Paramount-AI-Setup-1.7.10.exe` `10d69ded449690f2983d05916326f9307275b0e51e787e576dc4c4cee5a93462`
  - `Paramount-AI-Setup-1.7.10.exe.blockmap` `5d2db4eff1751fc54851af36ea8aab4a82ed42aea7800b6a40f1fd4a8c9d4378`
  - `latest.yml` `99343096aa262bbc278776d704e05ef99364abb1faf7887d2de07bc67b4b7064`
- **Mac 1.8.6:** publish run https://github.com/syedaliazzam/AI-Call-Assitant/actions/runs/46825346864 (success; "published now: 1.8.5; built: 1.8.6"). SHA-256:
  - `latest-mac.yml` `ab1e85b4789196bc3b4c27553dacc2d7363617f52921c7874238472d01593f22`
  - `Paramount-AI-1.8.6-universal-mac.zip` `503bd7ae649bd7820553d586413eabe1574c71f935c1a479e151754321fb94b2`
  - `Paramount-AI-1.8.6-universal-mac.zip.blockmap` `7819eafd91470a593ed25f703ec1ca52ead0f15ef40a8ba7f2e619d580192241`
  - `Paramount-AI-1.8.6-universal.dmg` `fac60c772cf480c2e3cf66b8b51ceebff3ba8fdf238bb5e702eda4a86becb641`

## Rollback

| What broke | Do this |
|---|---|
| The web part | `vercel rollback https://kite-call-assistant-3lbg0sng5-paramount-intelligence.vercel.app --yes`. |
| **Windows 1.7.10** (before many have it) | `gh release edit v1.7.9 -R Zainpak123/kite-releases --latest`; fix forward as 1.7.11. |
| **Mac 1.8.6** | Delete only `latest-mac.yml` from `mac-latest` to stop it spreading; publish a fixed 1.8.7. |
