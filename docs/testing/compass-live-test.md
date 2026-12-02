# Compass: live test guide

> Compass v2 (3 Dec 2026) replaced this guide: use [compass-v2-live-test.md](compass-v2-live-test.md).

Two ready-made sessions. Everything in them is invented. You need the desktop app (Windows 1.7.11 or Mac 1.8.7 for Ctrl+Alt+T from any app; everything else also works in 1.7.10 / 1.8.6) and an admin account.

**Before you start**

1. Quit the desktop app completely (tray icon → Quit; ⌘Q on a Mac) and open it again, so it loads the new web version.
2. Sign in as an admin in the browser and open **Admin → Compass**: the switch says on, the key is set.
3. Play the other person from a second device in a Meet, Teams or Zoom call, or read both sides yourself with the other lines played through the speakers. Wait two or three seconds after each line. Compass updates a few seconds after each turn of 12 words or more.

## Session A: sales call

### Set it up

In the browser: **Create session**. Type **Regular**, company **Northwind Robotics**, topic **Warehouse pilot**. In **Meeting goals**:

| Field | Value |
|---|---|
| Use Compass for this call | On |
| Meeting type | Sales |
| Template | Sales discovery |
| Meeting goal | Agree on a paid six-week pilot of the picking assistant |
| Info we need from them | Delete the template's goals and add, in this order: **Budget for the pilot** · **Who signs it off** · **Start date** · **Current picking error rate** |
| Points we must make | Delete the template's goals and add: **Support is included for six weeks** · **No change to their warehouse system** |
| How should Compass help? | Keep questions short. Warn me if we have not agreed a start date near the end. |
| Compass documents | Save the text below as `northwind-notes.txt` and add it |
| Planned length (minutes) | 12 |

Document text to paste into `northwind-notes.txt`:

```
Northwind Robotics runs two invented warehouses, Harbour Lane and Millfield.
Our pilot offer: six weeks, one warehouse, 18,000 dollars, support included.
The picking assistant reads their order list as a file. Their warehouse system does not change.
A good pilot result is 30 percent fewer picking errors.
```

Save, then open the session in the desktop app, **Connect**, and look at the overlay's left side.

### What they say, in order

| # | Say (Them, unless it says You) | What Compass should show |
|---|---|---|
| 0 | (connected, nothing said) | "Listening… goals will update as you talk", **0 of 6**, "0 of 12 min" |
| 1 | "Thanks for making time. We run two warehouses and picking errors are our biggest problem this year." | Maybe a fact about the warehouses. **Ask next** suggests a question, most likely about the error rate or the budget |
| 2 | "Right now about four percent of our orders have a picking error, and that costs us a lot in returns." | **Current picking error rate** ✓ (click it: the quote is the sentence about four percent). A fact such as *Error rate: 4 percent* |
| 3 | You: "Understood. For the pilot, support is included for the whole six weeks." | **Support is included for six weeks** ✓ |
| 4 | "Good. For a pilot this year we have set aside around twenty thousand dollars, not more." | **Budget for the pilot** ✓, a fact *Budget: around twenty thousand dollars*. **Ask next** moves on to who signs or when |
| 5 | Press **Skip** on the question. | It disappears, and never comes back in this call. A new one may appear a few seconds later |
| 6 | "Our operations director Dana signs anything above ten thousand, but the finance team has to look at it first." | **Who signs it off** ✓ (or ◐), a fact about Dana and finance |
| 7 | You: "That is clear. And nothing changes in your warehouse system, we only read the order list." | **No change to their warehouse system** ✓ |
| 8 | (keep talking about anything until minute 6) | At about 6 and 10 minutes it looks again at the last five minutes |
| 9 | (from minute 2 to the end, with the start date open) | A warning line like "10 minutes left, 1 goal still open". It names fewer minutes as time goes on |
| 10 | Ask the suggested question, then press **Used**. They answer: "We could start on the first Monday of March if finance agrees." | **Start date** ✓ or ◐, **6 of 6** (or 5), the warning goes |
| 11 | "Sorry, I said March, I meant April, the first Monday of April." | The fact changes to April. If the goal was ✓ it stays; the quote is the new one |

**End** the call.

## Session B: interview as the candidate

### Set it up

**Create session**, type **Interview**, company **Cedarline Health**, role **Lead Backend Engineer**, with any short invented resume. In **Meeting goals**:

| Field | Value |
|---|---|
| Use Compass for this call | On |
| Meeting type | Interview (candidate) |
| Template | Interview (candidate) |
| Meeting goal | Show I can lead the backend team and learn how they work |
| Info we need from them | **Team size and structure** · **Biggest technical problem** · **Next steps and timing** |
| Points we must make | **Led a payments migration with no downtime** · **Coached four engineers to senior** · **Cut API latency by half** |
| How should Compass help? | Stay quiet while I answer. At the end, suggest questions about the team. |
| Compass documents | Save as `cedarline-role.txt`: *Cedarline Health is an invented company with a patient booking platform. The role leads eight backend engineers, moves a monolith to services, and is on call one week in eight.* |
| Planned length (minutes) | 10 |

### The interviewer's script, and what calm mode should show

| # | Say | What Compass should show |
|---|---|---|
| 1 | "Hello and welcome. To start, could you walk me through a system you are proud of?" | At once **Points not mentioned yet** in place of Ask next, with the three points |
| 2 | You (talk for 20 seconds or more): "At my last company I led a payments migration, we moved every customer with no downtime over three months." | While you talk: no new question. A few seconds after you stop: **Led a payments migration** ✓ and it leaves the points |
| 3 | "Okay." / "Yeah, makes sense." (short) | Nothing moves; "yeah" is not taken as an answer |
| 4 | "Our team is eight backend engineers in two squads, and each squad owns its services." | **Team size and structure** ✓, a fact *Team: eight backend engineers*. Still no question: the end has not come |
| 5 | "How do you grow the people in your team?" | Points again: **Coached four engineers** and **Cut API latency** |
| 6 | You: "I coached four engineers to senior, with a plan for each of them and a review every month." | **Coached four engineers to senior** ✓ |
| 7 | (from minute 8:30 of 10) "The hardest thing for us right now is moving the booking code out of the monolith without breaking clinics." | **Biggest technical problem** ✓. Now, after their turn, **Ask next** may suggest a question to ask them |
| 8 | "So, do you have any questions for us?" | **Ask next** shows a question for the interviewer (for example about next steps), also before minute 8:30 |
| 9 | You ask it and press **Used**. They: "The next step is a short call with our CTO next week." | **Next steps and timing** ✓ |

## The other checks

| Check | How | Expected |
|---|---|---|
| Tabs | Click **Transcript**, then **Compass** | The transcript opens beside the answer with a thin **Ask next** line over the answer; Compass comes back. On a screen 1,500 px wide or more, all three are side by side |
| Hotkey | Ctrl+Alt+T (⌘⌥T) from another app, then the same with Click-through on (Ctrl+Alt+X) | The tab switches both times (Windows 1.7.11 / Mac 1.8.7) |
| Collapse | **‹**, then click the strip | A 44 px strip with "3/6"; it opens again; end and start a call: it is as you left it. On a Mac it starts collapsed, with "Share a window, not your whole screen" |
| Resize | Drag the line on Compass's right edge | 260 to 380 px, remembered |
| Undo | Click a ✓ goal → **Undo** | It becomes ○ and does not move for two minutes |
| Assistant | Say "What haven't I asked yet?" and press Ctrl+Shift+Space, or type it in the Chat bar | The answer names the open goals |
| | "What did they say about budget?" | The answer uses the fact |
| Practice | Start session A again with nobody else on the call and nothing playing. Type in the Chat bar: "Act as the client from Northwind and tell me about your budget." Talk with it for two minutes, then End | Compass updates from the assistant's answers; the results say **Practice** |
| Results | After End, wait a minute. Open the session page and **Meetings** | **Compass results**: every goal, facts, missing, follow-ups, next steps. Click a quote: it jumps to its line |
| Drive | Open the call's notes PDF in Google Drive (with Save to Drive on) | The notes, then **Compass results** with the suggestions used and skipped |
| Off for a call | **⋮ → Compass** off | The left side goes; answers behave as before |
| Off for a session | Edit the session → **Use Compass for this call** off → new call | No Compass anywhere; press Answer a few times: same speed and style as before |
| Continue | End a call and Connect again within 30 minutes | "Carry on from your last call?" |
| Screen share | Share your whole screen in the meeting and look from the second device | The overlay, Compass included, is not visible (Windows; on a Mac share a window) |
| Browser | Start session A in Chrome | "Compass is available in the desktop app." |
| Kill switch | Set `KITE_COMPASS_ENABLED` to `false` on Vercel, redeploy | No Compass step in the wizard, no panel in the next call |

If something looks wrong, use **⋮ → Download call log** after the call: each Compass run is a `compass` line with its trigger, times, tokens and what was dropped (no words).
