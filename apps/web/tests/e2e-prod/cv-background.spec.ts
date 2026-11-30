/**
 * Production check of ADR-0140 (the CV match line reads the user's background in the instructions), as the
 * test account: signs in with Playwright's Chromium, then asks one typed own-experience question on an
 * invented interview session with no CV, whose instructions state the user's own story in the first person.
 * With ADR-0140 the "No CV project matches" line does not fire, so the answer tells that story (it names the
 * background queue the instructions give); before ADR-0140 it fired and the answer was an approach only.
 * Prints numbers only. Manual run only (never in CI): 1 Claude request with the fast model (under $0.01).
 */
import { chromium, expect, test } from '@playwright/test';
import { report, signIn, testAccount } from './helpers';

/** An invented interview session: no documents; the background is only in the instructions. */
const SESSION = {
  type: 'interview',
  company: 'Invented Harbor Logistics (CV background check)',
  role: 'Senior Backend Engineer',
  description: '',
  // Invented. "slow" is in the performance synonym group, so the question below matches this sentence.
  instructions:
    "I'm a backend engineer at Northwind Freight. I moved our slow order reports onto a background queue, which cut the page load from 9 seconds to 2.",
  keyTerms: [],
  style: { format: 'headline+bullets', length: 'short', tone: 'simple' },
  documents: [],
};

/** The typed question: about the user's own past, with no CV in the session. */
const QUESTION = 'Tell me about a time you solved a performance problem.';

test('CV match line: background in the instructions is used for an own-experience question', async () => {
  test.setTimeout(120_000);
  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  try {
    const page = await browser.newPage();
    await signIn(page, testAccount());
    // Sent from the signed-in page so the browser's own session cookie goes with it, as in the app.
    const result = await page.evaluate(
      async ([session, question]) => {
        const response = await fetch('/api/answer', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mode: 'chat', session, question }),
        });
        const raw = await response.text();
        // The streamed answer is the text of every delta event; only checks on it leave the page.
        let text = '';
        for (const match of raw.matchAll(/event: delta\ndata: (.+)\n/g)) {
          text += (JSON.parse(match[1] ?? '{}') as { text?: string }).text ?? '';
        }
        return {
          status: response.status,
          words: text.split(/\s+/).filter(Boolean).length,
          // The instructions' own detail: present only when the story was told, not an approach.
          usesBackground: /\bqueue/i.test(text),
          approachOnly: /\bI would\b|\bI'd\b/.test(text) && !/\bqueue/i.test(text),
          done: /event: done\n/.test(raw),
        };
      },
      [SESSION, QUESTION] as const,
    );
    const pass = result.status === 200 && result.done && result.usesBackground;
    report('CV background answer', pass, {
      status: result.status,
      words: result.words,
      usesBackground: result.usesBackground ? 1 : 0,
      approachOnly: result.approachOnly ? 1 : 0,
    });
    expect(result.status).toBe(200);
    expect(result.done).toBe(true);
    expect(result.usesBackground).toBe(true);
  } finally {
    await browser.close();
  }
});
