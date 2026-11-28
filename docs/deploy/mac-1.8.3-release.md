# Release: Mac hotkeys with ⌘ and the grouped Hotkeys page (web, and desktop Mac 1.8.3)

**For:** the developer, on the Windows laptop with `gh` signed in as the releases owner and the Vercel CLI linked to `kite-call-assistant`.

**Decision:** ADR-0139. In short:
- a Mac uses the Windows keys with Command (⌘) for Ctrl;
- Mac 1.8.3 holds no key outside a call;
- Settings → Hotkeys is grouped, with icons, descriptions and key-cap chips.

**Windows:** no release.
- The Windows app's behaviour does not change. The only new shell code runs on macOS (`askKiteDuringCallOnly` is false on Windows), and the Windows keys are the same.
- Windows 1.7.6 gets the new Hotkeys page from the site.

## What was done (29 Nov 2026)

- **Rollback target, recorded before the deploy:** production was `https://kite-call-assistant-obvcwumd9-paramount-intelligence.vercel.app` (`dpl_3CQenUEqvCjxyNaPS5wPMA4uKJfX`, `main` @ `81bc7c1`).
- **Checks before the merge:**
  - `pnpm lint`, `pnpm typecheck`, `pnpm test`: web 3,103 and desktop 348 passed;
  - `pnpm --filter web build` and the desktop build passed.
  - Integration `live`, `answers`, `ui-kit`, `sim-calls`, `screens`, `shell`: 123 passed, 4 skipped (as before), 1 failed. The failure was `screens.spec.ts:324` (the admin users page's red toast, not touched by this change). It passed when run alone, and the whole `screens` suite then passed (34/34).
- **Web:** `main` @ `7e2ff92` (merge of `mac-command-hotkeys`). Deployed to production as https://kite-call-assistant-cscupwr5s-paramount-intelligence.vercel.app (`dpl_7VSMTE3BMmPWY8Lr4T4EWdYAnwTW`), aliased to `call.paramountintelligence.co`.
- **Production e2e**, with a disposable account created and deleted afterwards. No Claude request was made: the API was at its monthly limit, so the suites that ask Claude were not run (chrome, desktop, latency, voice-latency, mock).
  - Suites run: domain, desktop-link, launcher, sync-api, sync-devices, legacy-upload, duplicate-and-keys.
  - Result: 27 passed, 1 skipped (the admin page, which needs an admin account).
  - The keys test checked:
    - the groups and the "only during a call" note;
    - screen-reader words ("Control, Enter"; "Command, Enter");
    - ⌘ chips on the Mac set, the Mac 1.8.2 line and the Back / Forward note;
    - Help showing the same list.
- **Mac 1.8.3:**
  - `mac-internal-release` was fast-forwarded to `main` (`3471bfb` → `7e2ff92`).
  - Dry run: https://github.com/syedaliazzam/AI-Call-Assitant/actions/runs/46201962721 (success, build 5 m 35 s, ALL CHECKS PASSED, artifact `paramount-ai-mac-1.8.3`).
  - Publish run: https://github.com/syedaliazzam/AI-Call-Assitant/actions/runs/46202493789 (success, 6 m 33 s, ALL CHECKS PASSED; "published now: 1.8.2; built: 1.8.3").
  - Checks after the run:
    - `latest-mac.yml` says `version: 1.8.3`;
    - `mac-latest` is still a **Pre-release**;
    - Windows "Latest" is still **v1.7.6** (`/download/windows` → `Paramount-AI-Setup-1.7.6.exe`);
    - `/api/mac-release` returns `{"published":true}`.
  - Published SHA-256 (GitHub's digests):
    - `latest-mac.yml` `547a770460593e969a10cfb774b25afd7081a334d9f80e665a51488fa5a22f31`
    - `Paramount-AI-1.8.3-universal-mac.zip` `9536a86eed29e7a293a30970f719ada90dda17fe4a324a4d4afb960625746418`
    - `Paramount-AI-1.8.3-universal-mac.zip.blockmap` `fccf71c2b49a819455d088e9dcac7f2b548c97f08712cbabcddcf577b088e5e0`
    - `Paramount-AI-1.8.3-universal.dmg` `1427c34b370fafa114cd391b93ac53d1de73ea4f45004411a2a1f4d58e8ef99b`

## What to check on the real machines

### Mac (after the app updates to 1.8.3; Paramount AI › About)

1. **Before the update (1.8.2):**
   - Settings in the browser shows ⌘ keys, with the line "Mac desktop app 1.8.2 or earlier uses ⌃ (Control) in place of ⌘ until it updates itself".
   - In a call, the bars' tooltips still say ⌃, and ⌃↵ still answers.
2. **After the update, outside a call:**
   - In TextEdit, ⌘← / ⌘→ go to the line's start or end.
   - In Chrome, ⌘= / ⌘- / ⌘0 zoom the page, and ⌘← goes Back.
   - ⌘⌥K from another app does nothing. With Paramount AI in front, it opens Ask AI.
3. **During a call:** each key does its job, and the bars' tooltips say ⌘:
   - ⌘↵ answers, ⌘⇧↵ answers from a screenshot, ⌘⇧Space answers your own question;
   - ⌘← / ⌘→ move between answers, ⌘⌫ clears answers, ⌘⇧⌫ clears the transcript;
   - ⌘= / ⌘- / ⌘0 zoom the overlay;
   - ⌘⌥Y hides and shows the overlay, ⌘⌥S toggles the script bar, ⌘⌥X toggles Click-through, ⌘⌥R asks to record;
   - ⌘⇧ arrows move the overlay, ⌘⌥⇧ arrows nudge it;
   - ⌘⌥K opens the chat bar, ⌘⌥T (bars focused) toggles the transcript.
4. **End the call:** step 2 works again at once (no key still held).
5. **Settings → Hotkeys** opens on the Mac set, grouped, with ⌘ chips. VoiceOver reads a row's keys as "Command, Enter".

### Windows (1.7.6, no update)

6. Quit and reopen the app so it loads the new site. Then:
   - Settings → Hotkeys opens on the Windows set, grouped, with Ctrl chips.
   - In a call every Ctrl key works as before.
   - Ctrl+Alt+K still opens Ask AI from another app outside a call.

## Rollback

| What broke | Do this |
|---|---|
| **The web app** | Run `vercel rollback https://kite-call-assistant-obvcwumd9-paramount-intelligence.vercel.app --yes` from the repository root (linked to `kite-call-assistant`). Within a minute everyone is back on the previous site, desktop apps too. After a rollback, new deploys need `vercel promote`. If the merge itself is the problem, run `git revert -m 1 7e2ff92` on `main`. **Note:** the old site reads ⌃ on a Mac in the page, while 1.8.3 holds ⌘ globally. So after a web rollback, Mac 1.8.3 keys still work from other apps, but its labels say ⌃. Roll back the Mac release too, or fix forward. |
| **Mac 1.8.3** | To stop it spreading, delete only `latest-mac.yml` from `mac-latest`. The site then says "Mac version coming soon" within ten minutes (ADR-0125), and new Macs cannot install until a fixed 1.8.4 is published. Macs already on 1.8.3 keep it, so fix forward as 1.8.4 (the updater never goes back). |
| **Windows** | Nothing was released. |
