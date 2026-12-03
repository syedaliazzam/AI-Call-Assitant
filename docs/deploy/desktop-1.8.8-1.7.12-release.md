# Release: arrow keys for moving the overlay and previous / next answer (web, Windows 1.7.12, Mac 1.8.8; 3 Dec 2026)

ADR-0174 (updates ADR-0162); architecture 4.89.0. Code: `main` @ `81e32b5` (pull request 77).

## Checks before publishing

- Lint, typecheck, unit tests (web 3,562; desktop 370), the web build and the Windows build passed locally. Locally, 95 UI tests (`answers`, `sim-calls`, `live`, `ui-kit`, `launcher`) passed after two outdated key labels in `live.spec.ts` and `ui-kit.spec.ts` were updated.
- **CI:** green on the pull request (run 46967641679) and on `main` @ `81e32b5` (run 46968495296), the Windows smoke job included.
- **Windows 1.7.12:** installer SHA-512 matches `latest.yml`; local install check PASS ("1.7.11 found and downloaded 1.7.12, and verified it"), and again on the real feed after publishing.
- **Not run, as asked:** evaluations, paid API calls, test accounts. **Not checked:** the keys inside Teams, Meet and Zoom, a real Mac, a graphics driver that rotates the screen.

## Published

- **Web:** `kite-call-assistant-fgnl9a0ut` (`dpl_GBmaXNEdymQsP6NmJ53kJpz3uJNp`), on call.paramountintelligence.co. **Rollback target:** `https://kite-call-assistant-4ygozkevz-paramount-intelligence.vercel.app` (`dpl_GHB2Rdeyc9pnjj6BSy7j2vhtQBBz`).
- **Windows 1.7.12:** https://github.com/Zainpak123/kite-releases/releases/tag/v1.7.12 (**Latest**). SHA-256:
  - `Paramount-AI-Setup-1.7.12.exe` `2d9e3b46604e4d63ae6ef203efbdaf9a2b7defb9b285f85369d320c9579b5e25`
  - `Paramount-AI-Setup-1.7.12.exe.blockmap` `2d5ea6d7cb7179b9825146db8106c0223f8f6b0469b28ae6c69ce8c02ca5669d`
  - `latest.yml` `19cc1455a7e86f184d8938ec3850a8f66744200b57618878840db82d0385b705`
- **Mac 1.8.8:** publish run https://github.com/syedaliazzam/AI-Call-Assitant/actions/runs/46970521623 (success, ALL CHECKS PASSED; "published now: 1.8.7; built: 1.8.8"). SHA-256:
  - `latest-mac.yml` `b4d5bbe416da65567b6419b45c8e3b755edc1600235c83b5d51d6d91cd592433`
  - `Paramount-AI-1.8.8-universal-mac.zip` `a3cef1c3e4d5c496d7b57253a8b772c1d6954b0ce9ce04bd965163c54bd78b4f`
  - `Paramount-AI-1.8.8-universal-mac.zip.blockmap` `8e34cbc7c00139018a4044a21b88bc9a92b6860f7b17d3852852c5d615abcd0e`
  - `Paramount-AI-1.8.8-universal.dmg` `4d0a0463fa6fa4198102b57edebb3ee84b872d98e9278b386ba9538485dd3134`

## Rollback

| What broke | Do this |
|---|---|
| The web part | `vercel rollback https://kite-call-assistant-4ygozkevz-paramount-intelligence.vercel.app --yes`. The page then reads ADR-0162's keys; an app on 1.7.12 / 1.8.8 still holds the new ones (the page reads what the app reports). |
| **Windows 1.7.12** (before many have it) | `gh release edit v1.7.11 -R Zainpak123/kite-releases --latest`; fix forward as 1.7.13. |
| **Mac 1.8.8** | Delete only `latest-mac.yml` from `mac-latest` to stop it spreading; publish a fixed 1.8.9. |
