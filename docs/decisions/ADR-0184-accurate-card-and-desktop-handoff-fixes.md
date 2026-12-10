# ADR-0184: Accurate-transcription card only without cloud transcription; desktop hand-off pushes first

- **Status:** Accepted
- **Date:** 2026-12-08
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` (version 4.96.2)
- **Supersedes / superseded by:** none (amends ADR-0066 and ADR-0052)

## Context

The production-readiness audit of `main` at 76bf5ae found two web problems.

- **P-03.** The desktop launcher showed "Optional Accurate transcription (661 MB). Cloud transcription
  works immediately…" to every account, including new accounts on cloud transcription (ADR-0101: every
  account, whenever the server has a Deepgram key). With cloud transcription the accurate engine never
  runs (`LivePage.tsx`), so the download is wasted. Hide only lasted until the next load. Settings said
  the download "starts by itself", which has not been true since the card needs a press.
- **P-08.** "Open in desktop app" on a session made a moment ago often failed. The server issues a link
  code only for a session the account already has, and sync sends a new session about 2 s after it is
  made, so the request could get 404. The page then said "Check your connection", which was wrong. It
  also opened the app link after an `await` with no click of its own, which browsers may refuse. A slow
  first install outlived the 60 s code with no clear way to get a new one.

## Decision

1. `AccurateDownload` takes `cloudStt`, the same server value the Connect card gets
   (`cloudSttConfigured()`, passed through `app/home/page.tsx`). With cloud transcription it renders
   nothing and does not ask the engine for its status. Hide is kept in localStorage
   (`kite.hint.accurateDownload`, `hintPrefs.ts`). It is a device key, not an account-tied one: the
   model is downloaded per computer, whoever signs in. The card's copy no longer mentions cloud
   transcription. Settings says the download starts when you press Download and is used only without
   cloud transcription.
2. `core/sync/client.ts` gains `pushAccountChangesNow()`. It pushes the outbox now and waits, whether
   or not sync has started on the page.
3. `core/auth/desktopHandoff.ts` `prepareSessionLink()` pushes first (waiting at most 6 s), then asks
   for the code. On 404 it waits 1.5 s, pushes again and asks exactly once more. `requestLinkCode()` now
   returns why it failed: `not_found`, `too_many`, `signed_out`, `offline` or `failed`. The page words
   each one for what happened; only `offline` mentions the connection.
4. The hand-off page gets the code when it opens. It follows the link at once only while the click
   that brought the person there is still active (`navigator.userActivation.isActive`). Otherwise the
   code waits, and a press of Open in desktop app follows it inside that click with no further
   request. A kept code with under 15 s left is replaced by a new one.
5. Once a followed link's code has expired, the page shows "That link has expired…" and a **Get a new
   link** button.

## Consequences

- Cloud accounts never see the 661 MB offer. Accounts without cloud transcription still can, until
  they press Hide on that computer.
- At most one extra code request, only after a 404. The 10-a-minute limit is unchanged.
- A page shown without a click (a reload, or a pasted address) no longer opens the app by itself. The
  first line then says to press Open in desktop app.

## Alternatives considered

- Making Hide account-tied (`ACCOUNT_TIED_KEYS`). Rejected: the download and its space are per
  computer.
- Keeping the fixed 2 s sync delay and retrying the code request several times. Rejected: it is slower,
  and it uses up the rate limit.

## Validation

Unit tests:

- `tests/unit/features/home/AccurateDownload.test.tsx`: hidden on cloud, shown when off, Hide persists.
- `tests/unit/core/auth/desktopHandoff.test.ts`: push then request, one retry.
- `tests/unit/core/auth/desktopLink.test.ts`: the reasons.
- `tests/unit/core/sync/client.test.ts`: `pushAccountChangesNow`.
- `tests/unit/features/handoff/DesktopHandoffPage.test.tsx`: following on a press, the not-found
  wording, Get a new link.

Manual checks are in the release report.
