/**
 * File: apps/web/src/core/compass/quickQuestions.ts
 * Purpose: The Compass panel's five quick questions (ADR-0199): each button's label, the exact question it sends and
 *          its key. One list, so the buttons, their tooltips and the keys always agree. The keys work only while the
 *          Compass panel has the focus; they are never global, so they are not in the desktop app's hotkey table
 *          (packages/shared/src/hotkeys.ts), whose keys they must not repeat (tests check it).
 * Used by: src/features/live/overlay/CompassChatPanel.tsx
 * Depends on: nothing
 * Architecture: docs/decisions/ADR-0199-compass-panel-layout-and-quick-questions.md
 */

/** One quick question. */
export interface CompassQuickQuestion {
  /** A stable name (React keys, tests). */
  id: 'answer' | 'advise' | 'goal-check' | 'rescue' | 'ask-next';
  /** The button's words. */
  label: string;
  /** The question sent to Compass, exactly as if the user had typed it. */
  question: string;
  /** Its key, written as the hotkey table writes keys (Ctrl on Windows, Command on a Mac). */
  accelerator: string;
}

/**
 * The quick questions in the order shown; the key's number is the place in this list (1 to 5). The wording is the
 * owner's (18 Dec 2026): change it only on their word.
 */
export const COMPASS_QUICK_QUESTIONS: readonly CompassQuickQuestion[] = [
  {
    id: 'answer',
    label: 'Answer',
    question:
      'Help me answer what they just asked. Give me exactly what to say, ready to say out loud.',
    accelerator: 'CommandOrControl+1',
  },
  {
    id: 'advise',
    label: 'Advise',
    question: 'What should I do right now in this call? Give me the best next move and why.',
    accelerator: 'CommandOrControl+2',
  },
  {
    id: 'goal-check',
    label: 'Goal check',
    question:
      "Check this call against my objective and goals. What's covered, what's still missing, and exactly what should I say now to cover it?",
    accelerator: 'CommandOrControl+3',
  },
  {
    id: 'rescue',
    label: 'Rescue',
    question:
      "I'm stuck or on the spot (a hard question, pushback, a blank, or I got something wrong). Give me one safe, honest line to say right now, then one follow-up that gets me back on track.",
    accelerator: 'CommandOrControl+4',
  },
  {
    id: 'ask-next',
    label: 'Ask next',
    question:
      "What's the best question to ask now to move this call forward? If we're wrapping up, give me the closing line and the next steps to confirm.",
    accelerator: 'CommandOrControl+5',
  },
];
