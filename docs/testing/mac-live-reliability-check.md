# Mac live-call check: hotkeys and transcript (Mac 1.8.3)

Written 30 Nov 2026 for the live-reliability investigation (`docs/investigations/2026-11-30-live-call-reliability.md`). About 25 minutes. You need:

- the Mac with Paramount AI 1.8.3;
- a second device (a phone is enough) to play the "other person" in a Google Meet or Zoom call;
- headphones for part 4.

Write each result in the table at the end (✓ / ✗ / what you saw). Nothing here sends your screen anywhere: the two screenshot keys are left out on purpose.

## 0. Before you start (3 min)

1. **Check the version.** Paramount AI menu → About Paramount AI must say **1.8.3**. If it says 1.8.2, quit the app completely (⌘Q), open it again, and check again. 1.8.2 holds ⌃ (Control) keys, not ⌘.
2. **Close other key apps.** Look at the menu bar for apps that use global shortcuts: ParakeetAI, Cluely, Raycast, Alfred, Rectangle, BetterTouchTool, Karabiner, or another copy of Paramount AI. Write down which ones are running, then quit them for parts 1–5.
   - Why: on a Mac, two apps can both register ⌘↵. Unlike Windows, nobody is told the key is taken, and the press goes to only one app.
3. **Check the permissions.** System Settings → Privacy & Security:
   - **Microphone:** Paramount AI on.
   - **Screen & System Audio Recording:** Paramount AI on.
   - Check also that the system is macOS **14.2 or later**: Apple menu → About This Mac. Older versions cannot capture the other side's sound.
4. **Nothing to turn on for the logs.** Since 1 Dec 2026 every call keeps its own log (ADR-0145), and Mac 1.8.4 writes a small log file of its own (ADR-0149). Part 6 says how to send both.

## 1. Keys at the start of a call (3 min)

1. Start the Meet or Zoom call on the Mac in Chrome or the Zoom app, and join from the phone.
2. In Paramount AI, start a session and press **Connect**.
3. On the phone, say: **"What is your notice period?"**
4. Click into the Meet or Zoom window, so the meeting has the keyboard.
5. Press **⌘↵** about 1 second after the question ends.
   - Expected: within 2 seconds a new answer card appears on the overlay.
6. Repeat steps 3–5 three times with different questions ("Why do you want this role?", "What is your salary expectation?", "Tell me about a project you led").
   - Expected: four presses, four new cards.
   - Write down any press that showed **no new card**, and the overlay's message if one appeared (for example "Showing the earlier answer", "Nothing new to answer", "Already answering").

## 2. Every other key, with the meeting in front (5 min)

Keep the meeting window in front for each press. Press each key once and write what happened:

| Keys | Expected |
|---|---|
| ⌘⇧Space (after you say "What is a good way to describe our product?") | an answer to *your* words |
| ⌘← then ⌘→ | the previous card, then back to the newest |
| ⌘= , ⌘- , ⌘0 | the overlay's text larger, smaller, normal |
| ⌘⌥Y twice | the overlay hides, then shows |
| ⌘⌥S twice | the script bar on, then off |
| ⌘⌥X twice | Click-through on, then off |
| ⌘⇧↓ then ⌘⇧↑ | the overlay moves to the bottom row, then back to the top |
| ⌘⇧← then ⌘⇧→ | the overlay moves left, then right |
| ⌘⌥⇧ arrows | the overlay nudges a little in each direction |
| ⌘⌥K | the overlay's chat bar opens |
| ⌘⌫ | the answers are cleared |
| ⌘⇧⌫ | the transcript is cleared |

## 3. Switching apps, hiding and coming back (5 min)

1. **Switching apps.** Press ⌘Tab to Finder, then ⌘Tab back to the meeting. Ask a question from the phone, then press ⌘↵.
   - Expected: a new card.
2. **Overlay hidden.** Hide the overlay with ⌘⌥Y. Ask a question from the phone and press ⌘↵. Then show the overlay again with ⌘⌥Y.
   - Expected: the answer card is there when the overlay comes back.
3. **Quick presses.** Ask a long question from the phone and press ⌘↵ three times quickly (about half a second apart), while it is still being asked.
   - Expected: one card, updated once when the question ends.
   - Write down whether the overlay said "Already answering".
4. **Full screen.** Put the meeting into full screen (green button). Ask a question and press ⌘↵.
   - Expected: the overlay stays above it and a new card appears.

## 4. Sound devices (5 min)

1. **Headphones mid-call.** Plug in (or connect over Bluetooth) headphones during the call. Ask a question from the phone.
   - Expected: within about 5 seconds, the other side's words keep appearing in the transcript.
   - Write down how long there were no "Them" lines, if any.
2. **Meeting app's own output.** In Zoom or Meet settings, switch the speaker to a device that is **not** the Mac's default output. Ask a question from the phone.
   - Write down whether "Them" lines still appear. This tells us whether the Mac's system-audio capture follows the meeting app or only the default output.
3. **Back again.** Switch the speaker back, and unplug the headphones.

## 5. Sleep, and a second call (4 min)

1. **Sleep.** During the call, close the lid (or Apple menu → Sleep) for about 30 seconds, then wake the Mac.
2. Ask a question from the phone and press ⌘↵.
   - Expected: transcript lines come back within about 10 seconds, and the key answers.
3. **End the call** with End call on the overlay.
4. Press ⌘↵ in another app (for example TextEdit, in an empty document).
   - Expected: it behaves as TextEdit's own ⌘↵, because Paramount AI holds no key outside a call.
5. **Second call.** Start a second call in the same session without quitting the app. Repeat part 1 steps 3–5 once.
   - Expected: a new card.

## 6. Afterwards (2 min)

Please send:

1. the table below;
2. the **times** (to the minute) of every press that did nothing;
3. the meeting app and its version, and the headphones used;
4. the **call log**: during or right after the call, the overlay's **⋮ → Download call log** (a .json file, times and codes only);
5. the **app's log file**: the Paramount AI icon in the menu bar → **Show log file** (`shell.log`; Mac 1.8.4 and later).

## Results table

| Step | Result | Notes (message shown, how long) |
|---|---|---|
| 0.1 version | | |
| 0.2 other key apps running | | |
| 0.3 permissions, macOS version | | |
| 1 four presses → four cards | | |
| 2 each key (write the ones that failed) | | |
| 3.1 after ⌘Tab | | |
| 3.2 overlay hidden | | |
| 3.3 quick presses | | |
| 3.4 full screen | | |
| 4.1 headphones mid-call | | |
| 4.2 meeting app's own output | | |
| 5.2 after sleep | | |
| 5.4 no key outside a call | | |
| 5.5 second call | | |
