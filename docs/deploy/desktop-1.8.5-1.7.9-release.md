# Release: capture from the Connect click; shortcuts clear of Teams, Meet and Zoom (web, Windows 1.7.9, Mac 1.8.5; 2 Dec 2026)

ADR-0160, ADR-0161; architecture 4.84.0. Code: `main` @ `0396c7c`.

## Checks before publishing

- Lint, typecheck, unit tests (web 3,277; desktop 364), the web build and the Windows build passed.
- **CI** (run 46819366328): web job and **Desktop smoke test (Windows)** passed. "Speech-to-text integration test" failed on two `live.spec.ts` tests that were already out of date (the Tip of ADR-0156, the ⋮ menu rows of ADR-0155); the others passed. Locally, the `ui-kit`, `answers`, `sim-calls`, `live` and `launcher` specs passed apart from the same two.
- **Local audio check** (headless Chromium, generated tones, fake sockets): ADR-0160, Validation.
- **Keys:** Electron registered 24 of 24 new combinations on this Windows 11 PC.
- **Windows 1.7.9:** the built program starts (`shell.log`: start 1.7.9). Local install check: PASS ("1.7.8 found and downloaded 1.7.9, and verified it").
- **Not checked:** a real call, a real Mac, the keys pressed inside Teams, Meet and Zoom, the install step itself.

## Published

- **Web:** `kite-call-assistant-3lbg0sng5` (`dpl_6dV3kQjrqgbm54q9ZSyRQ7TVM7WC`). **Rollback target, recorded before:** `https://kite-call-assistant-d9wz1qn3p-paramount-intelligence.vercel.app` (`dpl_DzhQcYZJ9yVAkuahoqaSPK5wnyRM`).
- **Windows 1.7.9:** https://github.com/Zainpak123/kite-releases/releases/tag/v1.7.9 (**Latest**). `/download/windows` points at it. Real feed: PASS (1.7.8 found, downloaded and verified 1.7.9). SHA-256:
  - `Paramount-AI-Setup-1.7.9.exe` `137af881ca6a3cd833a342c44ce551ad34d4f9788ad372d765e4a81234a708b7`
  - `Paramount-AI-Setup-1.7.9.exe.blockmap` `a646e36ed8ea5852d55face51227a44b49be089676d1cc27782dee9f6785c10b`
  - `latest.yml` `91f90dd3812a6dfc188b08c4c7db14f3fdc75d06824ace403384fde0d25a41c5`
- **Mac 1.8.5:** publish run https://github.com/syedaliazzam/AI-Call-Assitant/actions/runs/46819593075 (success, ALL CHECKS PASSED; "published now: 1.8.4; built: 1.8.5"). `mac-latest` is still a pre-release; `/api/mac-release` says published. SHA-256:
  - `latest-mac.yml` `e9c7f639d22f3a2ca8d4dc8511cce1077c05d661511d4876542ed128a047aa4e`
  - `Paramount-AI-1.8.5-universal-mac.zip` `eeb64767421645e18ee33ddcb8bacc4d60fc3e5f7c5b4fd8e926c037fccf124a`
  - `Paramount-AI-1.8.5-universal-mac.zip.blockmap` `a94c4a9e591b6eea2923a3dae7ff11823fce43510c9705dfaa2e2badbdc57c6d`
  - `Paramount-AI-1.8.5-universal.dmg` `9ac26cb524de9e17c2a9e9a17f021a0d193be66c41b53d72236c32bb7eca145e`

## Rollback

| What broke | Do this |
|---|---|
| The web part | `vercel rollback https://kite-call-assistant-d9wz1qn3p-paramount-intelligence.vercel.app --yes`. The desktop apps work with it (an older page ignores the new bridge methods; its labels show the keys the app holds). |
| **Windows 1.7.9** (before many have it) | `gh release edit v1.7.8 -R Zainpak123/kite-releases --latest`. PCs already on 1.7.9 keep it; fix forward as 1.7.10. |
| **Mac 1.8.5** | Delete only `latest-mac.yml` from `mac-latest` to stop it spreading; publish a fixed 1.8.6. |
