# Compass v2: live test guide

Everything here is invented. You need an admin account and the desktop app (Windows 1.7.11 or Mac 1.8.7 for Ctrl+Alt+T from any app). On a Mac, read ⌘ for Ctrl and ⌥ for Alt.

**Before you start**

1. Quit the desktop app completely (tray icon → Quit; ⌘Q on a Mac) and open it again.
2. Sign in as an admin in the browser and open **Admin → Compass**: the switch says on, and the models are priced (no "leaves out" line under the usage table).
3. Wait two or three seconds after each line. Compass updates a few seconds after a turn of 12 words or more. It never changes while you speak.

What "shown" means: the exact words of questions and notes are the model's, so yours will differ. The ticks, the answers' numbers, the order of things and the rules below should not.

---

## A. Voice practice, alone

### A1. Create the session

In the browser or the app: **Create session**.

| Field | Value |
|---|---|
| Type | Regular |
| Company | Northwind Robotics |
| Topic | Warehouse pilot |
| Document | Save the text below as `northwind-offer.txt` and add it under Documents |
| Answer format / length (Preferences) | Read it out, short |
| AI instructions (Preferences) | Paste the block below |

`northwind-offer.txt`:

```
Our pilot offer for Northwind Robotics: six weeks, one warehouse, 18,000 dollars, support included.
The picking assistant reads the order list as a file. The warehouse system does not change.
In our last pilot at Millfield, picking errors went down by 30 percent.
If the price is a concern: the 18,000 dollars are credited against the first year.
Support answers from eight to six, Monday to Friday.
```

AI instructions:

```
This is a role-play so I can practise a sales call. You are Dana, operations lead at Northwind Robotics, and I am the seller. Every time I speak, reply as Dana in two or three spoken sentences, never as an assistant, also when I only make a statement.
What Dana knows, and says only when I ask about it: about 4 percent of orders have a picking error and returns cost them a lot; they use spreadsheets today; they have set aside around 20 thousand dollars, not more; Dana signs up to 10 thousand, above that the finance director Omar signs; they want to start on the first Monday of March.
When I mention the price, say it sounds expensive. When I mention the order list, say that your security team has to review anything that reads your order data. When I ask about support, ask when support is reachable.
```

**Next** to the last step, **Call plan**:

| Field | Value |
|---|---|
| Use Compass for this call | On |
| Meeting type | Sales |
| What do you want from this call? | Agree on a paid six-week pilot with a start date |

### A2. What the plan card should show

"Making your plan…" for a few seconds, then the card:

- A goal sentence about the paid pilot, 30 min, Opening → Discovery → Pitch → Closing.
- **Find out** and **Say** lists. Need and pain, Budget, Decision maker, Timeline, Current tools and Next step with the chip **Playbook**.
- At least one line with the chip **northwind-offer.txt** (press it: the exact words from your file).
- **Ready if it comes up**: the price, support hours or the 30 percent, each with the file's chip. Any number must be one from the file.
- Lines from the model's own judgment say **Suggested**. Nothing may say something the file, the fields or the playbook do not.
- "Words to listen for", for example Millfield.

Then test **Edit**: change the length to **12**; delete **Current tools and competitors**; add something to learn, "Who uses it daily", done when "They name the people who would use it every day."; move it up with the arrow or by dragging; change the title of one playbook goal. **Back to the plan**: the changed and added lines say **You**. Press **Looks good** ("✓ Plan confirmed"), then create the session.

### A3. The call

Open the session in the desktop app and **Connect**, with nobody else on a call and nothing playing. Say each line, then press **Ctrl+Enter** for Dana's reply.

| # | You say | What the panel should show |
|---|---|---|
| 0 | (nothing yet) | A question is already there, with a grey line over it, for example "Opening: need and pain is still missing". **0 of …** and **0 of 12 min** |
| 1 | "Hi Dana, thanks for your time today. We help warehouses make fewer picking errors." → Ctrl+Enter | Dana answers (never an empty card, also for a statement). "Thanks for your time" does **not** start the wrap-up |
| 2 | "What is the biggest problem you want to solve in your warehouse, and what does it cost you?" → Ctrl+Enter | The card does not move while you speak. A few seconds after: if that was the question on screen it is gone by itself (**auto-used**) and the next one is there. After Dana's reply: **Need and pain ✓** with an answer such as "4% picking errors" |
| 3 | "So roughly how much money did you set aside for this?" → Ctrl+Enter | **Budget ✓ ~$20k** (a number Dana said). Open the goals (click the first line), click Budget: Dana's words |
| 4 | "Let me tell you about our last pilot, we learned a lot there and the team was great." → Ctrl+Enter, then "The weather was terrible that week, and the parking too." → Ctrl+Enter | **Auto-move-on**: after two turns about something else the question on screen changes. The old one may come back later |
| 5 | "The pilot is eighteen thousand dollars for six weeks." → Ctrl+Enter | **Pricing ✓** (you said it). Dana finds it expensive: **Say this** shows the credit line or the price from your file, with the file's name |
| 6 | "It is credited against the first year." → Ctrl+Enter | **Say this** goes |
| 7 | "And nothing changes in your system, we only read the order list as a file." → Ctrl+Enter | Dana mentions the security team: a goal such as **Security review** appears, marked **New** |
| 8 | Press **Skip** on the question | Another question at once, about another goal. The skipped one never comes back in this call |
| 9 | Click **Other** | Other questions; click one: it takes the place |
| 10 | "Who else has to sign before you can go ahead?" → Ctrl+Enter | **Decision maker ✓** with Omar, or **◐** with what is still unclear |
| 11 | Say "What's left?" and press **Ctrl+Shift+Space**; then "What did they say about budget?"; then "How do I close?" | The assistant's answers use the open goals, the 20 thousand and the stage. (These are questions to the assistant; they also count as practice lines) |
| 12 | (from about minute 9) | **Heads up** in amber: "3 min left: time to wrap up. Still open: …". The stage says closing, and the questions are closing moves |
| 13 | "Could we start on the first Monday of March?" → Ctrl+Enter | **Timeline ✓** (and perhaps **Next step**) |
| 14 | "Great, let's wrap up." → Ctrl+Enter | "They are wrapping up. Still open: …", or "Every goal is covered: thank them and close." |

At no time may the question card be empty while goals are open.

**End** the call, wait a minute, and go to section C5.

---

## B. Real calls with a teammate

Meet, Teams or Zoom on a second device. Your teammate reads **Them**.

### B1. Interview, you are the candidate

Session: type **Interview**, company **Cedarline Health**, role **Lead Backend Engineer**. Resume (save as `cv.txt`): *Led a payments migration for 2 million accounts with no downtime. Coached four engineers to senior. Cut API latency by half.* Document (save as `job.txt`): *Cedarline Health looks for a lead backend engineer with experience in data migrations and in growing engineers. The team has eight engineers.* Call plan: Compass on, **Interview (candidate)**, length **10**, **Looks good**.

The plan should match the job's requirements to your CV: points such as the migration and the coaching with the chip **cv.txt**.

| # | Say | What the panel should show |
|---|---|---|
| 1 | Them: "Welcome. Could you walk me through a system you are proud of?" | **Points not mentioned yet** with your points; no question |
| 2 | You, 20 seconds or more: "I led a payments migration for two million accounts, we moved everyone with no downtime over three months." | Nothing changes while you speak. A few seconds after: that point is gone from the list, and ✓ in the goals |
| 3 | Them: "Okay. Our team is eight backend engineers in two squads." | **The team ✓** "eight engineers…". Still no question |
| 4 | Them: "How do you grow people?" You: "I coached four engineers to senior, with a plan for each of them." | The coaching point ✓ |
| 5 | Them: "The hardest thing for us right now is moving the booking code out of the monolith." | **Their biggest challenge ✓** |
| 6 | Them: "So, do you have any questions for us?" | Now **Ask next** shows a question for them (success, next steps), and the stage is the last one |
| 7 | Ask it in your own words. Them: "The next step is a call with our CTO next week." | The question is gone by itself; **Next steps ✓** "call with our CTO next week" |

### B2. Daily sync

Session: type **Regular**, company **Harbour team**, topic **Daily sync**. Call plan: Compass on, **Daily tech sync**, 15 minutes. Do **not** press Looks good; create the session.

| # | Say | What the panel should show |
|---|---|---|
| 0 | Connect | "Making your plan…", then "Plan ready, edit any time" with **Edit** and × (it goes by itself after two minutes) |
| 1 | Them: "This is Sam. Yesterday I finished the login page, today I start on the export." | **People:** ✓ Sam |
| 2 | Them: "I am blocked on the staging database, I am waiting for access." | Blocked: … in amber under Sam |
| 3 | Them: "Someone should fix the login test." | An action with **no owner · no date** in amber. **Ask next:** who takes it |
| 4 | You: "Who takes the login test?" Them: "I will, Sam, by Friday." | The owner and Friday appear (or the action under Sam with both) |
| 5 | You: "We decided to release on Monday then." | **Decisions ✓** |
| 6 | Them: "That's everyone." | The wrap-up line |

**End.** The follow-up is a **team message**. Connect the **same session again** later: the open actions are there as goals from the last call ("Done? Fix the login test…").

---

## C. Checks

| # | Check | How | Expected |
|---|---|---|---|
| C1 | Edit, then Looks good | A2 above: add, remove, change, reorder | The chips say You; after Create, Edit session shows the same plan, confirmed. Over ten goals the rest are under **Nice to have** |
| C1b | Edit during a call | Open the goals → **Edit plan** | The call window opens with the editor; **Looks good** changes the panel at once and keeps the ticks |
| C2 | Left side | In a call, press the green level button on bar 2, then again; then Ctrl+Alt+T from another app, twice; then the same with click-through on (Ctrl+Alt+X) | Compass **and** the transcript go together and come back as they were (the tab that was open). The tabs switch between the two |
| C3 | Untick and lock | Click the ✓ of a goal | It becomes ○ and nothing ticks it for two minutes, even if they say it again. Click ○: it is ticked by hand |
| C4 | Skip | Skip every question you see for two minutes | Each is gone for the call, and there is always another one |
| C5 | Results | After End, the session page and **Meetings** | Every goal judged again (the New one too) with quotes, captured answers, **Actions**, **Follow-up email (draft)** with **Copy**, and the suggestion log. Numbers in the draft are ones that were said. The same is in the notes PDF in Drive |
| C5b | Template | On the results: "Save it as your template?" (with few edits, or the same edit in two sessions' plans) | After saving, it is under **Start from** in the Call plan step |
| C6 | Carry-over | Create a second session with the same company, Compass on | Open goals and actions with the chip **Last call**. After a **practice** call this happens only in the same session, not in another one |
| C7 | Voice assistant | "What's left?" in a real call (Ctrl+Shift+Space) | It names the open goals |
| C8 | Compass off for the call | ⋮ → Compass | The left side goes; the transcript button opens only the transcript, as before |
| C9 | Compass off for the session | Edit session → off → new call, press Answer a few times | Answers exactly as before: same speed and style; no Compass anywhere |
| C10 | Reconnect | Only if a call shows "Transcription stopped — Reconnect" on the overlay | The button reconnects |
| C11 | Admin | **Admin → Compass** | Seven playbooks; **Edit** one and save (needs migration 0012): the next plan of that type uses it; **Reset to built-in** takes it back. **Learning signals** fill after a call (needs migration 0013) |

If something looks wrong, use **⋮ → Download call log** after the call. Every Compass run is a `compass` line with counts only: `them` and `assistant` (lines of the other side, and the assistant's answers read as the other side in practice), what was dropped and why, `ask`, and `empty` (true: no question was on screen after the run).
