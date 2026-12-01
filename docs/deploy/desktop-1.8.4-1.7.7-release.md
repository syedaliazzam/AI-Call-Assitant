# Release: taken keys tried again, Mac key apps named, a desktop log file (Mac 1.8.4, Windows 1.7.7, and web; 1 Dec 2026)

ADR-0149; architecture 4.80.0.

## Web part (first; works with every shell)

The page asks again while a key is taken, so its warning goes when the key comes free, and the overlay names Mac key apps. Older shells simply report the same state again.

- **Rollback target, recorded before the deploy:** `https://kite-call-assistant-q98ozw3ka-paramount-intelligence.vercel.app` (`dpl_6gdPYfe8jchjGqGmLu7V8ZjwxFLZ`, `main` @ `2c6137c`, ADR-0148).
- **Deploy:** `kite-call-assistant-4f2i8x5d9` (`dpl_GqehrY5NSTuUYk1L5geyZkVaSeWN`), `main` @ `ef94f5e`.

## Checks before publishing

- Lint, typecheck, unit tests (web 3,152, desktop 355), the web build and the desktop build passed.
- **Windows 1.7.7** built from `main` @ `ef94f5e` (`pnpm --filter @kite/desktop dist:win`; unsigned, as every earlier release):
  - **Local install check** (`apps/desktop/tests/update-check.ts`, the published 1.7.6 extracted with 7za, a temporary profile, the new release served on this computer): **PASS**, "1.7.6 found and downloaded 1.7.7, and verified it".
  - **Real-key check on the built program** (`tests/e2e-prod/desktop-hotkeys.spec.ts`, disposable account):

    | Check | Result |
    |---|---|
    | Before a call | Ask AI only |
    | At Connect | 24 of 24 call keys held |
    | End | Every call key released |
    | Ctrl+Enter held by another app at Connect | Not held; the overlay warns |
    | **After the other app let go** | **Held again within 13 s** (Windows 1.7.6: never) |
    | Reload of the call window | Every call key released |
    | **Log file** (`shell.log`) | `start`, `hotkeys-on` ×2, `hotkeys-off`, `hotkeys-regained`, `call-window-navigated` ×3 |

    Real key presses were blocked by the test's safety check: someone was using the computer (Chrome in front), so the test pressed nothing. Key delivery was measured on the same code path with Windows 1.7.6 earlier the same day: every key reached the call (`docs/investigations/2026-11-30-live-call-reliability.md` §1).
- **Mac 1.8.4** dry run: https://github.com/syedaliazzam/AI-Call-Assitant/actions/runs/46571178333 (`main` @ `ef94f5e`, ALL CHECKS PASSED, version 1.8.4).

## Published

- **Windows 1.7.7:** https://github.com/Zainpak123/kite-releases/releases/tag/v1.7.7 (**Latest**; `mac-latest` is still a pre-release).
  - `/download/windows` → `…/Paramount-AI-Setup-1.7.7.exe`.
  - **After publishing, the real feed:** `update-check.ts` with the published 1.7.6 and no folder: **PASS**.
    - A first try said "nothing downloaded in time". The check had removed its kept 1.7.6 installer, which lets an update download only the changed blocks; with it put back, the retry passed.
  - SHA-256:
    - `Paramount-AI-Setup-1.7.7.exe` `30d27186a0962a2013bc02d2db80cf20105ea867292f19b5a4d739ed10495d57`
    - `Paramount-AI-Setup-1.7.7.exe.blockmap` `4425c2509763448c0a9a7122dba926b8b74ba7a30ba224bda13e1837d403acfb`
    - `latest.yml` `503eb9da74241923601d07633e98f46d9f47fd591a461043557a1177ce58196c`
- **Mac 1.8.4:** publish run https://github.com/syedaliazzam/AI-Call-Assitant/actions/runs/46629852198 (`main` @ `ef94f5e`, success, ALL CHECKS PASSED; "published now: 1.8.3; built: 1.8.4").
  - `latest-mac.yml` says `version: 1.8.4`; `mac-latest` is still a **Pre-release**; Windows "Latest" is **v1.7.7**; `/api/mac-release` returns `{"published":true}`.
  - Published SHA-256 (GitHub's digests):
    - `latest-mac.yml` `24fdec7234fad9f1722ddd93d31332dbcb8cb7f0e28a567240143668852721de`
    - `Paramount-AI-1.8.4-universal-mac.zip` `bb5c51c8fea2896c43f84c62ca77aa1fbafb191f34e8e779260be0db48219593`
    - `Paramount-AI-1.8.4-universal-mac.zip.blockmap` `95cb02e15d37515286249c58b6dd3b89e81b4abb06a67c24df3100eca60fd9f5`
    - `Paramount-AI-1.8.4-universal.dmg` `1cc8a0e3366e9ea65a84fb2ac76cecd0e2aec14915fd2033bab924bd0ff4a3c7`
  - Not tested on a real Mac (none here): the Mac script (`docs/testing/mac-live-reliability-check.md`) and the team steps below cover it.

## Rollback

| What broke | Do this |
|---|---|
| The web part | `vercel rollback https://kite-call-assistant-q98ozw3ka-paramount-intelligence.vercel.app --yes` (from a folder linked to `kite-call-assistant`). |
| **Windows 1.7.7** (before many have it) | `gh release edit v1.7.6 -R Zainpak123/kite-releases --latest`. New checks find 1.7.6 again and download nothing; PCs already on 1.7.7 keep it. Fix forward as 1.7.8. Do not delete v1.7.7's files while PCs may be downloading them. |
| **Mac 1.8.4** | To stop it spreading, delete only `latest-mac.yml` from `mac-latest`: the site says "Mac version coming soon" within ten minutes (ADR-0125), and new Macs cannot install until a fixed 1.8.5 is published. Macs already on 1.8.4 keep it. |

## For the team

**Windows** (the app updates itself to 1.7.7 when you quit it; or tray → **Check for Updates…**):

1. Tray icon (right-click) → **Show log file**: a folder opens with `shell.log` selected. It holds times and codes only.
2. **A key another app holds.** Open an app that uses Ctrl+Enter globally, start a call, then quit that app:
   - while it runs, the overlay says Ctrl+Enter is used by another app;
   - within about 15 s of quitting it, the warning goes and Ctrl+Enter answers again.
3. After any bad call, send **⋮ → Download call log** (the overlay) and `shell.log`.

**Mac** (the app updates itself to 1.8.4; Paramount AI › About shows 1.8.4):

1. Paramount AI's menu bar icon → **Show log file** opens `~/Library/Logs/Paramount AI` (or the app's logs folder) with `shell.log`.
2. **Key apps.** With ParakeetAI (or Raycast, Alfred, Cluely) open, start a call:
   - the overlay says "ParakeetAI is open and may take ⌘ ↵", with a Hotkeys button;
   - quit that app for the call if ⌘↵ does nothing.
3. Run `docs/testing/mac-live-reliability-check.md` once (25 min) and send its table.
