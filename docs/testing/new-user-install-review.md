# New user install review: can a new person download and install the desktop app?

**Date:** 2 Dec 2026. **Versions:** Windows 1.7.8, Mac 1.8.4. **Type:** investigation only; nothing was changed, installed or signed in to.

**How to read this:** each fact is marked **[M]** measured by us on 2 Dec 2026, **[C]** read in our code or docs, **[V]** read on the vendor's page on 2 Dec 2026, or **[–]** not checked.

## Summary

- **The download links work and need no sign-in** [M]. Windows gets the `.exe` straight away. Mac gets a one-line Terminal command.
- **The files are large and hosted on GitHub, not on Vercel Blob** [M]: Windows **289 MB**, Mac **419 MB** (the `.dmg` is 429 MB). No usage limit has been reached and none is near.
- **The slowness is mainly size.** The GitHub route adds some: on one line it reached about half of what the same line got from another provider (Windows file 2.6 MB/s, other provider 4.8 MB/s) [M].
- **After installing, the app starts a second, silent 661 MB download** (accurate transcription), which calls do not use today, because every account uses Deepgram [C]. A first day is about **950 MB on Windows** and **1.08 GB on a Mac**.
- **Only two things fully stop a person:** Windows **Smart App Control**, and a **company policy** that forbids bypassing warnings. Everything else is a warning with a way past.
- **Do first (free, web only, no new installer):** stop the automatic 661 MB download, and replace the download links with one clear install page. Start the Microsoft Store account at the same time: it is free and is the only no-cost cure for the Windows warnings and Smart App Control.

## 1. What a new user sees

| Step | Windows | Mac |
| --- | --- | --- |
| Find the download | Sign-in page: "Get the desktop app". Signed in: sidebar card ("Don't have it? Download for Windows", small text) and the page shown after choosing "Desktop app" for a session [C] | The same places, "Get the desktop app for Mac" / "Get it for Mac"; opens a box with a Terminal command [C] |
| Sign-in needed to download? | **No** [M] | **No** for the command; `/help` needs sign-in [M] |
| Where it goes | `/download/windows` (Vercel) → GitHub → GitHub's file server. 3 redirects, all 302 [M] | `install-mac.sh` from our site, then the zip from GitHub (`mac-latest` release) [C] |
| File | `Paramount-AI-Setup-1.7.8.exe`, 288,998,635 bytes [M] | zip 419,152,099 bytes; dmg 429,244,788 bytes [M] |
| Install | One click, no administrator password [C] | Script checks the checksum and the signature, then installs and opens [C] |
| Account | Created by an administrator, who passes on a temporary password. A sign-in is needed inside the app, or a one-time link from the browser (valid 60 s) [C] | Same [C] |

**Links that mislead** [C]:

- On an Android phone or a Linux computer, "Get the desktop app" downloads the Windows `.exe`. On an iPhone it offers the Mac app. Neither can be used there.
- The small sidebar link is easy to miss, because "Open desktop app" is the large button above it and does nothing if the app is not installed.
- The Windows link says nothing about the size (289 MB), Windows warnings, or Smart App Control. Only the user guide has them, and the in-app guide (`/help`) needs sign-in [M].
- On a Mac, the `.dmg` link goes to a GitHub page where the person picks the file.

## 2. How big it really is

| What | Windows | Mac | Why |
| --- | --- | --- | --- |
| Installer | 289 MB | 419 MB (zip) | Includes the on-device speech model (about 204 MB, about 162 MB compressed) [C]. The Mac app also holds both Apple and Intel builds (adds about 150–200 MB, ADR-0109) [C] |
| Downloaded by the app at first start | 661 MB | 661 MB | Accurate transcription, automatic, from Hugging Face [C] |
| **First day** | **about 950 MB** | **about 1.08 GB** | |
| Same, at 10 Mbit/s | 4 min + 9 min | 6 min + 9 min | calculated |
| Browser only (no install) | about 204 MB once | about 204 MB once | Speech model when a call page first opens, from Hugging Face [C] |

- Before 1.3.1 (9 Nov), the Windows installer was **126 MB** [M: release list]. It became 289 MB when the speech model was put in it (ADR-0059).
- The 661 MB download is **used only when cloud transcription is off**: the call page passes no accurate engine when Deepgram is on, and Deepgram is on for every account (ADR-0101) [C]. `AccurateDownload.tsx` starts it 5 s after the app opens unless Settings → Accurate transcription is Off [C].
- The app's **Connect waits for the on-device speech model** [C]. A damaged or missing model therefore blocks a call that would have used Deepgram. With the model inside the installer this is rare. (Changed the same day: from ADR-0160, released 2 Dec 2026, a Deepgram call no longer waits for that model.)

## 3. Where files are hosted, and the limits

| Item | Host | Limit [V] | Near it? |
| --- | --- | --- | --- |
| Windows and Mac installers, updates | GitHub Releases | "Under 2 GiB" per file, up to 1000 files, **"There is no limit on the total size of a release, nor bandwidth usage"** ([GitHub](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)) | No. 289–429 MB per file |
| Speech models (204 MB, 661 MB) | Hugging Face | None found by us [–] | Not checked |
| Our site, the 13 MB speech engine | Vercel (Hobby fair use: 100 GB Fast Data Transfer) ([Vercel](https://vercel.com/docs/limits/fair-use-guidelines)) | About 7,600 first loads of 13 MB | Not near [calculated] |
| Vercel Blob | **Not used**: no Blob store connected to the project [M]; nothing in our code uses it [C] | 1 GB storage, 10 GB transfer a month; over the limit **blocked for 30 days** ([Vercel](https://vercel.com/docs/vercel-blob/usage-and-pricing)) | Would allow about **34 Windows or 23 Mac downloads** a month, so Blob is not a solution |

**Download counts [M] (GitHub, 2 Dec):** 255 installer, zip and dmg downloads in all since 3 Nov, at most 64 GB in total. The most recent release (1.7.8, 1 Dec) has 5 installer downloads; the Mac 1.8.4 zip 3 and dmg 1. The update file (`latest.yml`) was read 283 times. Limits of the counts: they include our own tests and update checks; a person's true number is lower; counts reset when a release file is replaced (the Mac release replaces its files every time); and partial downloads may not be counted (our own range tests did not raise them).

## 4. Speed and reliability

Measured from one laptop in Pakistan, one morning, 31 MB pieces (or 50 MB), `curl`, one connection:

| Source | Runs | Speed, MB/s | Average |
| --- | --- | --- | --- |
| Windows installer (GitHub) | 6 | 3.9, 3.1, 2.2, 2.7, 2.4, 1.6 | **2.6** |
| Mac zip and dmg (GitHub) | 4 | 3.6, 3.5, 4.0, 3.8 | **3.7** |
| Cloudflare speed test (our comparison) | 4 | 4.4, 4.3, 5.4, 5.1 | **4.8** |
| Speech model (Hugging Face) | 1 | 4.0 | 4.0 |
| Our site, 13 MB file (Vercel) | 1 | 3.1 | 3.1 |

At 2.6 MB/s the Windows installer takes about 110 s, and 185 s at the slowest run (1.6 MB/s).

Earlier evidence: on 2 Nov a 115 MB update took 285 s, "mostly the download", so about **0.4 MB/s** that day (`benchmark-results.md`). Speed clearly varies.

| Question | Finding |
| --- | --- |
| Is there a limit per connection? | Not seen. Four connections at once were no faster (50 MB in 18 s, about 2.8 MB/s) [M]. |
| CDN place | GitHub's file server (Fastly) answered from Marseille; Cloudflare also answered from Marseille on this line [M]. So a different host is not automatically nearer. The place for other people is not checked. |
| Cache | The first person after a release gets the part from the far origin. Repeating the same piece was not faster in our test (2.4 MB/s), so caching is not the main cause [M]. |
| Can it resume? | Yes. The server answers byte ranges (206, `Accept-Ranges: bytes`) for both files [M]. Chrome and Edge can resume a paused or interrupted download [–]. The file address behind it expires (GitHub makes a fresh one per click) [C: the redirect to a signed address], so a very old paused download may need a new click. |
| `install-mac.sh` | Retries 3 times, but a broken download starts again from zero (419 MB), because `curl` is not told to continue [C]. |
| First minute after a release | The old file name may be sent (404) for up to one minute [C: ADR-0114]. |

**Cause of the slow downloads (what we can say):** (1) **size**: about 2.3 times the earlier installer on Windows; (2) the **GitHub route**, about half of the line speed here; (3) the extra 661 MB, which makes the whole first day feel slow and competes with calls. Nothing was throttled, and no limit was hit. **Not proven:** which of these the people who complained felt. Their connection was not measured. Sending the file by Slack or WhatsApp adds a second upload and download of the same 289 MB, and other people's copies are often old versions; the official link is always the newest.

## 5. Warnings: what blocks and what only warns

| Warning | Blocks? | What the person must do |
| --- | --- | --- |
| Chrome or Edge: file is not commonly downloaded, or suspicious [V for Chrome: "An uncommon or unfamiliar file" ([Google](https://support.google.com/chrome/answer/6261569))]. Edge: checks files "against a list of well-known and popular downloads" [V] | **No**, a warning | Downloads list → Keep. Edge: **… → Keep → Show more → Keep anyway** (steps from secondary pages, not confirmed on 2 Dec). Chrome removes an ignored blocked file after one hour [V] |
| Windows SmartScreen, "Windows protected your PC" [V] | **No**, unless a company policy forbids it ("Enterprise policy can prevent continuation entirely") | **More info → Run anyway** (already in our guides) |
| Why it returns with every version [V] | – | Unsigned files "must build reputation anew with every update" ([Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)). 29 releases in a month means reputation never builds up |
| **Smart App Control on** [V] | **Yes, fully.** "There is currently no way to bypass Smart App Control protection for individual apps" ([Microsoft](https://support.microsoft.com/topic/what-is-smart-app-control-285ea03d-fa88-4d56-882e-6698afdb7003)). On our developer laptop it blocked the app (ADR-0028) | Turn it off (Windows Security → App & browser control), ask IT, or use the browser. It can be turned back on without reinstalling, except when optional diagnostic data is off (and the other cases in our guide) |
| Mac, Terminal command | **No warning.** `curl` adds no "downloaded from the internet" mark [C: ADR-0109] | Paste one line; macOS 12 or later |
| Mac, `.dmg` (macOS 15 and later) [V] | **Looks like a block**; there is a way past | Open the app once, then System Settings → Privacy & Security → Open Anyway, then your login password; the button lasts "about an hour" after the first try ([Apple](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac)). Right-click → Open no longer works for this ([Apple](https://developer.apple.com/news/?id=saqachfa)). A company Mac with a policy may not offer it [–] |
| Mac screen-recording permission | Needed for hearing the other side | Allow in System Settings, then quit and reopen. The app has a card for this [C]. macOS 15 also asks again about screen recording from time to time (news reports: monthly); newer versions not confirmed [–] |

Our in-app Mac box says "click Done", "Open Anyway" and "Open", which matches Apple except that it does not mention the **password** or the **one-hour** limit [C].

## 6. First run and updates

| Topic | Windows | Mac |
| --- | --- | --- |
| Permissions | Microphone when a call starts [–] | Microphone and Screen & System Audio Recording, with a card [C]. Hearing the other side needs macOS 14.2 or later [C] |
| Sign-in | In the app, or a one-time link from the browser [C] | Same |
| Auto-update on a fresh install | **Yes**; tested by script for 1.7.7 → 1.7.8 up to "downloaded and verified" (not the last install step) [C]. Keeps the installer, so later updates download only changed parts [C] | **Yes** in design: the update must be signed with our certificate, and the permissions stay [C]. The release test plan includes a real-Mac update test, but we found no recorded result and did not run one [–]. The **first** update on each Mac is a full 419 MB, because no earlier zip is kept (the updater's own code) [C] |
| Updates while in a call | Never asked in a call [C] | Same [C] |

## 7. Things that are confusing or stale

1. The guide says a first call "downloads the speech model (about 204 MB) once" for the desktop app; since 1.3.1 it is inside the installer (ADR-0059). The guide is headed "version 1.5.0".
2. `install-windows.md` gives example file names for 1.0.0.
3. The "accurate transcription" card says "it is used from the next call once it is ready". With Deepgram on for everyone, it is not used.
4. Two guides describe the same install; the Windows one has the full Smart App Control advice, the in-app one a single line.
5. The Mac box does not show the size before the person starts a 419 MB download. The script says "a few hundred MB".

## 8. Options

| # | Option | Cost | Effort | Effect |
| --- | --- | --- | --- | --- |
| 1 | **Stop the automatic 661 MB download when cloud transcription is on** (web change only, no installer) | Free | About half a day, plus checking the on-device fallback still works | First day falls from 950 MB to **289 MB** (Windows) and 1.08 GB to **419 MB** (Mac) |
| 2 | **One install page** (`/install`): detects the system, shows size, time, exact screenshots of each warning, the Smart App Control way, the browser alternative; no phone download links. Update the stale guide lines | Free | 1 day | Fewer people stuck; no speed change |
| 3 | **Smaller Windows installer**: leave the speech model out and fetch it only if the cloud fails (and do not let Connect wait for it) | Free | 2–3 days, desktop release, and a decision: no on-device fallback until it downloads | 289 → about **126 MB**; the model's 204 MB comes later or never |
| 4 | **Separate Mac builds** (Apple, Intel) | Free | 1–2 days, changes to the updater and install script | 419 → roughly **220–270 MB** (estimate) |
| 5 | **Microsoft Store, private audience** ([steps](../deploy/microsoft-store.md)) | Free company account: "The $99 registration fee is waived" ([Microsoft](https://learn.microsoft.com/en-us/windows/apps/publish/whats-new-company-developer)) | Days of verification, then review per update (up to about 3 business days) | **Removes SmartScreen and Smart App Control blocks**; Microsoft signs and hosts it ("Free Microsoft code signing and CDN hosting") |
| 6 | **Azure Artifact Signing** (was Trusted Signing) | **From $9.99 a month** ([Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)), paid Azure subscription | Days to set up; identity check 1–30 business days | Signed app; Smart App Control allows signed apps. SmartScreen still warns until reputation grows ("several weeks and hundreds of clean installs"). **Eligible countries only**: organizations in the US, Canada, EU, UK, Australia, New Zealand, Japan, South Korea, Singapore, Switzerland, Norway, Israel ([Microsoft](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart)). Check where the company is registered first |
| 7 | **OV certificate from a certificate company** (EV gives no SmartScreen advantage any more [V]) | Roughly $200–500 a year, not checked [–] | 1–2 weeks | As option 6, without the country limit |
| 8 | **Apple Developer ID and notarization** | **$99 a year** ([Apple](https://developer.apple.com/support/enrollment/)), a D-U-N-S number needed (free in most places) | Already prepared in code (`electron-builder.mac-developer-id.yml`); one bridge release first | Removes the `.dmg` block. The Terminal path already works; permissions are asked once more after the switch |
| 9 | **Cloudflare R2** for the files | Storage 10 GB free, then $0.015/GB-month; **"no charges for egress bandwidth"** ([Cloudflare](https://developers.cloudflare.com/r2/pricing/)); needs our domain added as a Cloudflare zone, and `r2.dev` addresses are rate-limited ([Cloudflare](https://developers.cloudflare.com/r2/buckets/public-buckets/)) | 2–3 days; the installed apps must be re-pointed at the new address, one release | Same line got 4.8 MB/s from Cloudflare and 2.6 from GitHub, so **maybe about 1.8 times faster** here; unproven for other people. Payment card: not confirmed |
| 10 | **Vercel Blob** | Free tier 10 GB a month | – | **No**: about 34 Windows downloads a month, then blocked 30 days |

## 9. Recommendation

**Do first, all free:** option 1, then option 2. Together they cut the first day's download by about 60–70 percent and remove the confusing steps, with no new installer and no accounts.

**Start in parallel:** option 5 (Microsoft Store), because it is free and is the only full cure for the Windows blocks. Verification takes days, so begin early. Option 8 ($99 a year) only if Mac users dislike the Terminal command.

**Only then** consider option 3 (smaller Windows installer) and 9 (R2). Before choosing R2, ask two or three new users to run one test on their own line, because only our own line was measured.

## 10. What was not checked

- Real installs on a clean Windows or Mac, and the exact wording of each Windows and Edge dialog today. No installer was run.
- New users' own connections, and any place other than one laptop in Pakistan.
- Hugging Face's limits; certificate prices; R2 card requirement; the company's registered country.
- Whether a company computer's policy blocks the installer.
