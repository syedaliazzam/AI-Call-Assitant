/**
 * File: apps/web/src/features/help/guideText.ts
 * Purpose: The user guide's text for the /help page. Made by scripts/make-guide.ts from
 *          docs/user-guide/using-kite.md: edit that file, not this one.
 * Used by: src/features/help/HelpPage.tsx
 * Depends on: nothing
 * Architecture: docs/design/paramount-ai-ui-spec.md §3 (S2 Help)
 */

/** The guide, as Markdown. */
export const USER_GUIDE_MD = `# Using Paramount AI (version 1.5.0)

Paramount AI listens to your call, shows a live transcript, and writes a short answer you can say when you press a key. It runs in the **desktop app** (Windows and Mac) or in **Chrome or Edge** at **call.paramountintelligence.co**. To install the desktop app on Windows, [download it for Windows](https://call.paramountintelligence.co/download/windows). Run the installer once. After that, open Paramount AI from the Start menu or the Desktop icon. You can delete the downloaded file. For a Mac, see **On a Mac** below.

**If you see "Windows protected your PC":** click **More info** → **Run anyway**. If Smart App Control blocks it, use the browser version at [https://call.paramountintelligence.co](https://call.paramountintelligence.co), or ask IT.

**On a Mac:** open **Terminal** (Applications › Utilities), paste this line and press Return:

\`curl -fsSL https://call.paramountintelligence.co/install-mac.sh | bash\`

It downloads the app, checks that the file is complete and signed by Paramount Intelligence, puts it in Applications and opens it. The first time, allow the **Microphone** and **Screen & System Audio Recording** when Paramount AI asks, then quit and reopen it. The app updates itself. You need macOS 12 or later; hearing the other side of the call needs macOS 14.2 or later (on older versions, use Chrome and share the meeting tab with its audio). You can also download the .dmg from the [Mac release page](https://github.com/Zainpak123/kite-releases/releases/tag/mac-latest): open Paramount AI once, then **System Settings › Privacy & Security › Open Anyway**.

**Your sessions are in your account:** the same sessions, documents, answers and notes on every browser and computer you sign in on, including the old address (sign in there once). The first time a browser or the desktop app still holds sessions from before, it asks **Add your sessions to <your email>?** once: **Add** copies them into your account.

## Use it where AI assistance is allowed

Use Paramount AI in calls where AI assistance is allowed — your own meetings, client calls, practice and mock interviews. Don't use it to get hidden help in interviews, exams or assessments where outside help isn't permitted. Screen-share protection only hides Paramount AI's windows; it does nothing against monitoring or proctoring tools. Record a meeting only when everyone on it has agreed; recording or transcribing others may require their consent.

**Recording a meeting:** tell everyone on the call before you record, and record only when they agree. Some places require everyone's consent; recording without it may be against the law. Paramount AI asks you to confirm this every time a recording starts.

## Between calls: the desktop app

The desktop app has no dashboard of its own: creating, editing and reviewing sessions happen in your browser at **call.paramountintelligence.co**, and every **Dashboard** or **Open dashboard** button opens it there. The app opens on **Your sessions**: the same sessions as the dashboard, newest first, each with its logo, company, role, date and status. After a call, **Call ended · View notes** sits on top.

1. Click a session (**Start**, or **Start again** for one you have used before).
2. **Connect Call Session** opens straight away: the audio source (system audio), **Everyone on the call has agreed to be recorded** (tick it if you may record this call; see **Recording a meeting**), three tips (Zoom's setting, checking Private, a mock interview to practise on), then **Connect**. The first time, it downloads the speech model (about 204 MB) once.
3. The bars appear on top of your meeting; the app's window steps aside.

- **⋮** has your email, **Dashboard**, **Get help**, **Private** (see below), **Zoom**, **Theme** (Light, Dark or System; Light until you change it) and **Log out**.
- Drag the header's move button to move the window. Paramount AI remembers where you left it.

## Before a call: create a session

1. Choose **Create session**, or the arrow beside it to pick the type first.
2. **Details:** the call type, the company (after two letters it suggests companies from your past sessions, then others with their logos; pick one, or keep typing any name), the topic, your role, a short description or a job link, and the documents Paramount AI should use (a CV, a price list, a runbook). Under **Advanced** at the bottom, add **key terms** (names, product words) so the transcript spells them right; it also recognises spoken numbers, such as "BM twenty five" for BM25.
3. **Preferences:** the answer language, the model, your own AI instructions, and **Answer preferences**: format, length (Short ≈ 10–20 s of speech, Balanced ≈ 20–40 s, Detailed ≈ 40–60 s) and tone, with a sample that changes as you choose. **STAR structure** shapes behavioural answers as Situation, Task, Action and Result, from what your CV says. You can change your defaults for new sessions in **Settings**.

4. **Call plan** (only if your account may use **Compass**; optional): **Use Compass for this call** is off until you turn it on. Choose the meeting type and, if you like, write one line under **What do you want from this call?**. The plan is made by itself from the meeting type's playbook, this session's documents and details, and earlier calls with the same company. The plan card is also its editor. At the top are the plan's goal line (click it to change it), the meeting type and length, and **Draft**, **Edited** or **Locked**. The goals are listed under **What we need to learn** (they say it), **What we need to say** (you say it) and **What we need to agree** (both settle it), one line each; **Nice to have** (asked only at the end) is folded until you open it. Click a goal's words to change them (Enter keeps them, Esc drops them). Click beside a goal to see its **Done when** (also changeable), its questions, where it comes from (**Playbook**, a document's name you can press for the exact words, **Your aim**, **Last call**, **Suggested** or **You**) and **Move to**. Point at a goal for its handle and **×** (delete): drag it within its list to reorder it, or into another list to make it Learn, Say or Agree or Nice to have. **+ Add** under a list adds a goal of that kind; at most 10 must-haves. While the session has no documents and nothing under **What do you want from this call?**, a note at the top of the card says the plan is generic. **More** (folded) holds the answers ready if something comes up and the words to listen for. **Fix it for me** takes a change in your words ("remove duplicates, add support included as a point"), shows what would change, and changes nothing until you press **Apply**. The card says **Draft**, **Edited** (after any change of yours) or **Locked** (after **Looks good**). An edited or locked plan is never replaced without **Replace my plan?**: not by another meeting type, not by **Make the plan again**, and not when you connect. **Add more** gives Compass extra documents, which are never used for answers. **Skip** creates the session without Compass. Compass runs in the desktop app; to plan and follow the call, the session's details and documents and the conversation are sent to OpenAI, never to the answer models. Changes to an existing session apply from the next call.

Your sessions, documents, answers and notes are kept in your account, so they appear on every device you sign in on. A transcript is kept only when **Save transcript** is on. Call audio is streamed to Deepgram to turn speech into text and is never stored; if Deepgram cannot be reached, speech is turned into text on your computer.

### Starting from the browser

When you start a session in the browser, **Choose platform** asks where to run it. **Open in browser** starts it there. **Desktop app** opens the desktop app (1.3.0 or later):

1. Choose **Desktop app**, then **Open Paramount AI** in the browser's prompt.
2. The app comes forward on **Your sessions** with that session first, marked **From your browser**, signed in. If it is signed in to another account, it asks **Switch to …?** first.

## During a call

1. Start the session, and **Connect call session** opens. Paramount AI listens on two channels: **You** (your microphone) and **Them** (the other person).
   - **Desktop app:** it hears the other person through system audio; there is no picker.
   - **Browser:** share the tab the call is in when Chrome or Edge asks. Turn on **Also share tab audio**.
2. **Browser:** check the **You** level bar (it moves when you speak); press **Test microphone** first. **Desktop app:** the microphone is chosen on bar 1 (**▾**) once the call is on.
3. Choose **Connect**. The call starts at once: the overlay opens and the transcript fills in, oldest at the top and newest at the bottom.
4. When they ask a question, press **Ctrl+Enter** (Answer). The answer streams in: one line you can say as it is, 2 to 4 short points, and sometimes a **Tip**.
5. **Your own questions** are answered only when you press a key, never by themselves. Ask aloud, then press: **Ctrl+Enter** answers the other person while they have spoken in the last 2 minutes, and what you said last once they have been quiet for 2 minutes (or there is no other side), for example when you practise on your own. **Ctrl+Shift+Space** always answers what you said last, on a call too (mute yourself in the meeting first). Bar 2 shows what **Ctrl+Enter** answers right now: **Them** or **You**. Everything you said since your last answer counts, a greeting too, and goes as one question; a sound playing on your computer, such as a video, counts as the other person. During a call you can also type a private question in **Chat** (**Ctrl+Alt+K**). **Ctrl+Alt+Enter** takes a screenshot, then listens for a spoken question and sends both together (**Esc** cancels).

Paramount AI answers real questions. If the latest words are a greeting or "say yes when you're ready", it goes back to the last real question. If the words were noise, it says so: press **Ctrl+Enter** again, or type the question in **Chat**. To answer a greeting anyway, press **Answer this** on that line.

### The bars (desktop app)

During a call the desktop app is a set of slim bars over your screen, with panels that open under them.

**Bar 1:**

- **Screen audio and microphone:** a red dot means it is capturing. Each **▾** shows that side's source; the microphone's chooses which one to use.
- **Move:** the bars have six places: top left, top centre, top right, and the same along the bottom, 16 px from the screen's edges (never under the taskbar). **Ctrl+Shift+Left / Right** jumps one place along the row, **Ctrl+Shift+Up / Down** to the top or bottom row, and **Ctrl+Alt+Shift+Arrows** nudges them a little. Dragging the bar shows the six places; let go and the bars go to the nearest one. **⋮ → Position** has the same six as a small grid. On the bottom row everything is mirrored: the bars sit at the bottom and the panels and menus open above them. **Ctrl+Alt+Y** shows or hides the bars (Ctrl+Alt+H until Windows desktop app 1.7.5 and Mac 1.8.1), and each screen remembers its own place.
- **Transcript:** bar 2's level button or its expand button (⤢), a click on the words, or **Ctrl+Alt+T** while the bars have focus, opens or closes the full transcript under bar 2. It is open when a call starts the first time, then stays as you last left it.
- **Rec** (desktop app 1.5.0): records the meeting; see **Recording a meeting**.
- **Auto answer** turns on or off answering finished questions by itself.
- **Model** (the chip next to Auto, or **⋮ → Model**): **Claude Haiku** (the default) or **Claude Sonnet** (more thorough and slower). It applies from the next answer. An admin can turn Sonnet off. Accounts in the Gemini trial also see **Gemini 3.5 Flash Lite** (it answers screenshots too; if it has a problem or doesn't start an answer within 4 seconds, Claude Haiku answers it instead).
- **Chat** (**Ctrl+Alt+K**): opens a bar under bar 1 to type a private question: **Enter a message…**, **Send** (Enter) and **×**. It does not take the keyboard from the meeting until you click into the box, and after **Send** the keyboard goes back to the meeting. The answer card says **Your question:**.
- **Click-through** (**W**, **Ctrl+Alt+X**): while it is on, every click and key on the whole overlay goes to the app behind; see **Click-through**.
- **Compact** shrinks everything to a small square with moving level bars. Drag it to move it; click it to bring the bars back. The shortcuts keep working, and an answer starting brings the bars back by itself.
- The **timer**, **⋮**, and **Exit**, which ends the call and closes the bars at once.

There are no Answer or Screenshot buttons on the bars: use **Ctrl+Enter**, **Ctrl+Shift+Enter**, **Ctrl+Shift+Space** and **Ctrl+Alt+Enter** (see **Hotkeys**).

**The transcript bar** (bar 2) stays on screen for the whole call: the **level button**, the latest words as short phrases in one line (newest on the right; **Listening…** until someone speaks), **Clear** (**Ctrl+Shift+Backspace**, clears the words on screen) and the **expand button** (⤢), which opens the full transcript under the bar. When something needs you, its message shows with its button in a slim line under the bar, only while it applies: **Can't hear the other side · Choose audio source**, **Can't hear your microphone · Choose microphone**, **Speakers echoing — use headphones · OK**, **Listening… (Esc cancels) · Cancel**, **Still in a call? · Yes**. The words stay on the bar meanwhile.

The bars are only as wide as their buttons need (narrower only when the window is). On a left or right position the bars and the panels line up on that edge; in the middle they are centred. The window opens at about 40 % of your screen's width (desktop app 1.6.5; at least 640 and at most 960 px), and with panels open it grows up to about half the screen's height; drag an edge to change it, and Paramount AI remembers. **Zoom** (**Ctrl+Alt+]**, **Ctrl+Alt+[**, **Ctrl+Alt+;**, or **⋮ → Zoom**, 80–130 %) makes the whole window bigger or smaller with everything in the same place: it grows from the corner or edge it sits at and never leaves the screen, and **Ctrl+Alt+;** brings back the exact size you chose. During a call the zoom keys work from any app, so pressing them in the meeting app zooms the bars. The call's language is the session's (set it in **Edit session**); the bars have no language control. If you are on a desktop app older than 1.2.0, compact collapses to bar 1 instead.

### The transcript panel

It reads like an Otter export: each turn starts with the speaker's name and the time since the call started (for example **Dana  04:12**), with the words on the next line. Your turns show your account's name; the other person's show the name you gave them in Review, or "Them". One person's lines stay in one turn until the other person speaks or there is a pause of more than 8 seconds. It follows the newest line; scroll up to read and it stops, with **Scroll to bottom** to go back. Questions show **Answer this**. Lines that are only noise collapse into **Unclear speech**: press it to see them.

### The answer panel

It opens by itself when an answer starts, with the question at once and **Thinking…** until the words arrive. **Stop** ends an answer early.

- The question, then the line to say in bold, then the points. A figure Paramount AI could not find in your documents is underlined: check it before you say it.
- The footer has copy, 👍 / 👎 and report on the left, and the question type, how it was asked and the time on the right. Ratings help it learn your preferences (see **Settings → What Paramount AI has learned**).
- **←** and **→** (**Ctrl+Alt+Left / Right**) move between this call's questions. **Clear** (**Ctrl+Alt+Backspace**) clears the answers from the screen; new answers show as usual, and every answer stays in the session's review.
- A question asked twice within a minute shows once, with the newest answer.
- Drag the grip in its bottom corner to resize it. Sideways changes only the answer's width: the bars stay as they are, it is never wider than the bars and never narrower than its own buttons, and Paramount AI remembers it. Up and down changes its height. On a right-hand position the grip is in the bottom left.

Opening the transcript opens the answer beside it: the transcript on the left (about a third) and the answer on the right, side by side and the same height, in a row about one and a half times as wide as the bars. In the desktop app the window widens for them without moving the bars, and narrows back when you close the transcript. They go one above the other only where the window cannot be 600 px wide. Drag the thin bar between them to give one more room (or use the arrow keys after clicking it); double-click it to go back to about a third. The answer on its own lines up with the bars by where the overlay is: on their left edge on the left, centred in the middle, on their right edge on the right. If you close the answer, the transcript on its own fills the bars' width. The answer panel opens by itself for each call's first answer. Each panel is only as tall as what it shows, and the window ends where the panels end: click beside or below a panel and the click goes to the app behind it, Word or your notes. New lines and answers never take the keyboard, and after you click a panel button (copy, ← →, a switch) the keyboard goes back to the app you were in. It remembers whether the transcript was open. They are see-through; **⋮ → Opacity** sets how much (40–100 %, 82 % by default). The text always stays solid. Over a bright page, a lower value makes text harder to read.

### Compass (desktop app, if your account may use it)

With **Use Compass for this call** on in the session, the overlay has a left side with two tabs, **Compass** and **Transcript**. The green transcript button, or Ctrl+Alt+T (⌘ ⌥ T on a Mac) from any app, shows or hides the whole left side; the tabs switch between the two. **Compass** works by itself and is one card you can read at a glance. At the top, **Ask next** shows one question in large type while goals are open, with a few words on why under it: ask it in your own words, or let them start answering, and it moves on, or press **Skip** (never again in this call). When something they say calls for one of your prepared points, a ⚡ line names it with the point under it; it goes after 30 seconds or when you click it. The progress strip shows a dot per must-have, how many are done (for example 5/8), the top two still missing and the minutes left; it turns amber when time is short, and shows ✓ with a goal's name for two seconds when one is done. **What they told us** (folded) lists what you learned, one line each. With nothing to show, only the strip is there. **See plan** opens the full checklist (✓ with the answer it heard, ◐ with what is still unclear, ○ open), the heads-up line and **Edit plan**; click a sign to tick or untick a goal (an untick holds for two minutes). A goal they bring up is added as **New**. The card never changes while you speak. In an interview where you are the candidate it shows **Make this point** with a point you have not made yet until it is time for your own questions. In syncs and project meetings **See plan** keeps a list per person and marks actions without an owner or a date. Without a saved plan it says **Plan ready, edit any time** a few seconds after you connect (a plan you saved is used as it is); **Edit** opens the plan in the call window. **‹** collapses it to a thin strip. Turn it off for the call in **⋮ → Compass**. Ask the assistant things like "What's left?" or "How do I close?". After the call, **Compass results** are in the notes, in Google Drive and on the session page, with actions and a follow-up draft to copy; open goals and actions come into the next plan with the same company. With nobody else on the call, what you say to the assistant counts as practice.

### The ⋮ menu during a call

Your email, **Dashboard** and **Get help** (in their own window, so the call keeps going), **Private**, **Zoom** (also **Ctrl+Alt+]**, **Ctrl+Alt+[** and **Ctrl+Alt+;**), **Theme** (for the call windows only, Dark until you change it), **Opacity**, **Answer text size**, **Recording type** (desktop app 1.5.0: **Screen + audio** or **Audio only**, for the **Rec** pill), **Auto answer**, **Click-through** (see below), **Answer preferences**, **Edit session**, **Open call window** (the full view, for when you want everything large) and **Position** (the six places, the current one highlighted; **Reset position** in desktop apps before 1.3.0).

### Coding questions

From a screenshot or your own question: the **approach** in one line, **Key steps**, **code** in your coding language with its own copy button, **Complexity**, and one line on how to explain it.

### Sending a screenshot

**Screenshot** (**Ctrl+Shift+Enter**): Paramount AI works out what is on your screen and answers to suit, together with what they just asked:

- a coding problem: as above;
- code with an error: the cause, the fix and corrected code;
- a slide or document: its key points and how to respond;
- a table or chart: the takeaway and key numbers;
- something it cannot read: it says so.

### The browser view

During a call the browser view fills the whole window; the sidebar comes back when the call ends. It shows the call side by side from 1280 px wide, and stacked on smaller screens:

- **Left, top:** a large live preview of the shared tab, with **Change tab** (share another tab without ending the call) and **Minimize** (open the overlay) in its corner.
- **Left, under the preview:** **Stop**, **Clear**, the audio levels and the answer **Language**, then the transcript.
- **Right, top:** the session and its status, the call timer, the **⋮** menu (**Theme**, **Larger text**, **Smaller text**, **Auto answer**, **Edit session** in a new tab, answer preferences, **Clear answers**) and **End**.
- **Right:** your answers as cards, newest at the top, the message box with its microphone, and the big **Answer** and **Screenshot** buttons. The arrow on the window's right edge hides or shows this side.
- Drag the divider to resize the two sides. It remembers where you left it.
- The shortcuts work while the tab has focus; only the desktop app has them everywhere.

### Click-through

**Click-through** (the **W** switch on bar 1, **⋮**, or **Ctrl+Alt+X**) lets you work in the app behind the overlay with the panels open: every click, scroll and key on the whole overlay, the bars included, goes to that app. The panels keep updating, and the shortcuts keep working. Bar 1 says **Click-through on — press Ctrl+Alt+X to turn off**: press **Ctrl+Alt+X** again from any app to turn it off. You can also press **Turn click-through off** in the Paramount AI call window (or, in a newer desktop app, in its tray or menu bar icon), and it turns off by itself when the call ends. If another app uses **Ctrl+Alt+X** (Settings › Hotkeys says so), the bars keep taking clicks while it is on, so you can turn it off with **W**.

### Private

**Private** (in each **⋮** menu and in Settings) leaves **all of Paramount AI's windows** out of screen shares: the bars, panels, call window, home panel and Ask AI. It is one setting, and it is turned **on at the start of every call, before the bars appear**; you can turn it off in **⋮** for that call, and a line under the transcript bar then says **Private is off: the overlay shows in screen shares · Turn on** (on a Mac: **Private is off. On a Mac, Private hides the overlay when you share a window or tab, not your entire screen. · Turn on**). Tooltips, menus and lists are drawn inside Paramount AI's windows, so they are left out too. Windows' own icons (the microphone-in-use icon, the taskbar button) and your mouse pointer are not Paramount AI's windows and can show. Windows 10 version 2004 or later. **On a Mac**, many meeting apps (Google Meet in Chrome, recent Zoom and Teams) can still show them in a whole-screen share, so while Private is on Paramount AI says: **On Mac, share a single window or tab, not your entire screen.** Paramount AI stays in your taskbar (the Dock on a Mac), and it does nothing against monitoring or proctoring tools.

Test it with your phone before a real call:

1. Turn **Private** on (**⋮** → **Private**).
2. Start a meeting on the computer (Google Meet in Chrome, Teams or Zoom) and join the same meeting on your phone.
3. On the computer, share your **entire screen**.
4. Open Paramount AI's bars, both panels and a **⋮** menu, then look at the phone.

None of Paramount AI's windows should show on the phone; the rest of your screen does. In Zoom's default capture mode a black box may show where they are: see **Zoom** below. Turn **Private** off and look again: now they show.

### Zoom

Zoom leaves Paramount AI's windows out of a share only when it captures with window filtering:

1. Update Zoom to its latest version.
2. In Zoom, open **Settings** → **Share Screen** → **Advanced** → **Screen capture mode**, and choose **Advanced capture with window filtering**.

Without it, the people in the call may see a black box where Paramount AI's windows are. Test it with your phone, as above.

### Recording a meeting (desktop app 1.5.0)

Paramount AI can record your meeting like a Zoom or Meet recording: your whole screen with both sides' sound, or the sound only. **Recordings stay on your computer**, in **Documents › Paramount AI › Recordings**. They are never uploaded; your account keeps only a small record (date, length, size, file name, which computer) so the **Meetings** page can list them.

- Recording starts only from the **Rec** pill on bar 1 (after the screen and microphone icons), or **Ctrl+Alt+R**; a call never records by itself. The type (**Screen + audio** or **Audio only**) is in **⋮ → Recording type**.
- If you ticked **Everyone on the call has agreed to be recorded** on the **Connect Call Session** card, **Rec** starts recording at once. Otherwise it asks **Everyone has agreed to be recorded?**; **Start recording** starts it (with several monitors, pick the screen there). While it records, the pill is red and shows the time (**● Rec 4:07**). Press it again (or **Ctrl+Alt+R**) and **Stop recording**. Starting again in the same call makes a new **part** of the same meeting.
- **Private comes on** when a screen recording starts, so Paramount AI's windows and answers stay out of the video (you can turn it off in **⋮**). **On a Mac** they are in the video anyway: macOS lets Paramount AI's own screen recording see its windows whatever Private says, so during a screen recording the bars say **On a Mac, Paramount AI's windows appear in this recording, even with Private on**. Record **Audio only** (**⋮ → Recording type**) if they must not be seen.
- **Exit** stops the recording. Afterwards **Recording saved · Open in Meetings** shows in the app's window.
- If the app or the computer stops during a recording, what was recorded is kept: the next start finishes the file, and **Meetings** shows it as recovered.
- About **0.3 GB an hour** at Standard quality (720p), **0.9 GB** at High (1080p, Settings → Recording). A recording does not start with less than about 2 GB free, warns when space runs low, and stops by itself at 300 MB.
- When **Save transcript** is off, the video is kept but the separate sound file for re-transcription is not.
- The files are not encrypted by Paramount AI. Turn on **BitLocker** (Windows) or **FileVault** (macOS) so a lost laptop does not expose them.

**Meetings** (in the sidebar of the dashboard) lists every recorded meeting with its session, date, length, size, parts and **Saved on** the computer that holds it. **Open in desktop app** opens Paramount AI's player on that computer: the video with the transcript beside it (click a line to jump there), **Save as…** (the file as recorded, or an MP4 copy), **Open folder** and **Delete** (to the Recycle Bin). On another computer there is nothing to download: the recording is only where it was made. Rename this computer on the **Meetings** page in the desktop app. Deleting a session removes its recordings from **Meetings**; the files stay in the Recordings folder until you delete them.

### If nobody seems to be there

After 10 minutes with nothing from the other person and no answers, it asks **Still in a call?**. After 30, it pauses listening, with a **Resume** button. If your speakers keep repeating the other person into your microphone, it hides those lines and suggests headphones, once; it also suggests them at the start of a call when your sound plays through speakers. Headphones give the cleanest transcript, but they are never required.

**Auto answer** waits for the whole question: about a second after a question that sounds finished, three seconds after one that stops mid-sentence ("…and what would you change about"). If the other person carries on just after it started, the same answer card is answered again with the whole question. It never answers "can you repeat that?", "can you hear me?" or greetings. Speech in another language shows as **[non-English speech]** and is not answered. If you press **Answer** on something that asks nothing ("let me pull up my notes", "can you hear me?"), Kite says it wasn't a question and makes no card.

### If the transcript stops

If sound arrives but no words appear for 8 seconds, speech recognition restarts by itself and **Transcription restarted** shows. The call and its transcript continue.

## After a call

Choose **Exit** (**End** in the browser). The transcript is saved (if **Save transcript** is on for the session), and call notes can be written. Open the session to read them.

The **Transcript** section has two tabs. **Conversation** reads like an Otter export: each turn has the speaker's name and the time since the call started, then the words. Each answer sits right after the turn it answered, as **Paramount AI answered** with its time, with the question and the answer shown below it; click it to fold them away. Click the other person's name to rename them: the name is kept with the session and used in the panel and the downloads. **Answers** lists every answer as a card. A session with several calls shows a divider between them. **Download** gives the conversation as TXT or PDF in the same layout, with every answer written out in full. When **Save transcript** was off, the file has the answers only.

**Call details** lists the **Words Paramount AI listens for**: the names and terms transcription is told to expect. Your **Key terms** come first, then your first name and the other person's name, the company, the role and names from your documents. If a name keeps coming out wrong, add it with **Edit key terms**.

### Saving to Google Drive

With Google Drive connected (**Settings → Google Drive**), each call's folder gets three files: **Transcript.pdf** (not when **Save transcript** is off), **Notes.pdf**, and the recording (**Part 1.mkv**, one file per part) when you recorded the call. An email tells you when they are saved. The stereo sound file is still kept on this computer, but it is not uploaded. Calls saved before this change keep the files they already have in Drive, and **Upload to Drive** for an older call never uploads a file twice.

## Ask AI

**Ask AI** (**Ctrl+Alt+K**) is a private assistant for anything: general questions, maths, code. Its answers are for you, not for the call, and are kept on this computer.

## Hotkeys

The list below is the same as **Settings → Hotkeys**: it shows the keys for your computer (in the desktop app, the keys it really holds), and **Keys for: Mac / Windows** shows the other set. Keys in this guide are written for your computer too: Ctrl and Alt on Windows, ⌘ and ⌥ on a Mac.

{{hotkeys}}

**Hotkeys work only during a call.** When the call ends, Paramount AI lets go of every key, so they work as usual in other apps again. On Windows, Open Ask AI (**Ctrl+Alt+K**) is the one exception: it works whenever the desktop app runs. On a Mac it too is held only during a call; outside one it opens Ask AI while Paramount AI is in front.

On a Mac the keys are the Windows keys with **Command (⌘)** for Ctrl and **Option (⌥)** for Alt. On 3 December 2026 (Windows desktop app 1.7.12, Mac 1.8.8) moving the overlay went back to **Ctrl+Shift+Arrows** and previous / next answer moved to **Ctrl+Alt+Left / Right**. Clear answers and zoom have been on their present keys since Windows 1.7.10 and Mac 1.8.6. Settings → Hotkeys marks these **Changed** and shows what each was; every other key is as before. Ctrl+Shift+arrows (⌘ ⇧ on a Mac) select text in other apps: during a call they move the overlay instead. Some Windows graphics drivers rotate the screen with Ctrl+Alt+arrows; if yours does, turn that off in the driver’s settings. Chrome and Edge on a Mac switch tabs with ⌘ ⌥ ← / →: the desktop app takes those keys during a call, but in a browser the tab may switch instead. An older desktop app keeps the keys it came with until it updates itself, and the call’s bars always show the keys your app really holds. Some keys are also shortcuts of Teams, Meet or Zoom (Answer is Teams’ Send, an accepted choice): their rows say so, and during a call they go to Paramount AI. In a browser the keys work while the Paramount AI tab has the keyboard, except show or hide, moving the overlay, Click-through and recording, which need the desktop app. If another app already uses a key, Settings → Hotkeys says so, and whether the key still works with Paramount AI in front; on a Mac, macOS may not report it, so if a key does nothing during a call, check window tools such as Rectangle or Magnet. While a call runs in the desktop app (1.6.4), the keys above belong to Paramount AI in every app; they are given back when the call ends.

**Screenshots** (desktop app: Windows 1.7.5, Mac 1.8.1) are taken of the screen under the mouse pointer. With more than one screen the answer card says which one ("Screen 2", counting from the left) and offers **Wrong screen?**, which takes the next screen and answers again on the same card. The small picture on the card is kept in memory only, never saved.

**Updates:** the desktop app updates itself. To check now, use **Paramount AI → Check for Updates…** (Mac menu bar) or the tray icon's **Check for Updates…** (Windows). It never asks to restart during a call.

## Settings

- **Accurate transcription** (desktop app): **On** by default, on battery too. A second engine rewrites the other person's lines a moment after they appear, and Paramount AI answers from those words. Your own lines are rewritten after the call, when the transcript is saved. The 661 MB model downloads by itself in the background after the app starts, and the home screen shows its progress. Calls work meanwhile with the standard transcription. Choose **Only when plugged in** to save battery, or **Off** to skip it and its download.
- **Speaker labels**: **On** by default. When several people talk on the other side, the transcript tells them apart as **Speaker 1**, **Speaker 2** and so on, and starts a new block when the speaker changes or after a long pause. Click a speaker's name to rename them, during the call or afterwards on the session page; the name is kept for that call, its downloads, notes and answers. Turn it **Off** to show the other side as one person. It applies from the next Connect.
- **Defaults for new sessions**, **Answers** (format, length, tone, model, coding language, what to do when your CV has no example, your own AI instructions).
- **Privacy → Company suggestions:** on by default. The company name you type, and the websites of companies you pick, go to Brandfetch to suggest names and show logos. Off: nothing goes to Brandfetch, only your past sessions are suggested, and session cards show a letter instead of a logo.
- **Overlay:** Private, opacity and how far it fades away from the pointer.
- **Recording** (desktop app 1.5.0): the video quality (Standard 720p, or High 1080p where the computer has a hardware video encoder), where the files go, and the advice to turn on BitLocker.
- **Hotkeys:** see and check every shortcut. On keyboards where Ctrl+Alt types a letter (AltGr), it tells you if a shortcut clashes.
- **Compass** (if your account may use it): **Turn Compass on automatically for** each kind of meeting (all off at first; new sessions of that kind then start with Compass on), and **My Compass templates**.
- **What Paramount AI has learned:** the lessons it has picked up from your ratings; remove any you do not want.
- **Export my data** and **Local data** (delete everything stored on this computer).
- **Administrators only:** **Answers → Answer style version.** **v-current** (the default) keeps your real CV projects exactly as the CV states them and gives extra depth as your approach. **v-previous** is the earlier answer style, kept so it can be switched back if needed. Under **Admin → Usage**, the **Claude Sonnet 5.5** switch makes the deeper model available; while it is off, sessions set to it use Claude Haiku 5.5.

## Honest answers

Paramount AI answers from your session details, documents and the call. It does not invent prices, personal numbers or results. When something is not in your documents, it gives your approach or says you will confirm after the call, and a private **Note:** line tells you what to check. Always read an answer before you say it.
`;
