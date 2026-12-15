/**
 * Tests apps/web/scripts/eval-no-context.ts and the cases of tests/eval/groups/no-context.ts (15 Dec 2026, phase 0
 * of docs/investigations/2026-12-15-live-answer-quality.md): every case is unique and well formed, a key press
 * sends its window as production does (press.recent with times since the call started), a typed question goes
 * as chat with mustReply when the case has it, and the report counts failing runs. No Claude call is made.
 */
import { describe, expect, it } from 'vitest';
import { caseRequest, countRuns, type NoContextRun } from '../../../scripts/eval-no-context';
import { NO_CONTEXT_SCENARIOS } from '../../eval/groups/no-context';

describe('NO_CONTEXT_SCENARIOS', () => {
  it('has R01–R18 once each, with a role and wrong-role notes', () => {
    const ids = NO_CONTEXT_SCENARIOS.map((scenario) => scenario.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.map((id) => id.slice(0, 3))).toEqual(
      Array.from({ length: 18 }, (_, index) => `R${String(index + 1).padStart(2, '0')}`),
    );
    for (const scenario of NO_CONTEXT_SCENARIOS) {
      expect(scenario.role.length, scenario.id).toBeGreaterThan(20);
      expect(scenario.wrongRole.length, scenario.id).toBeGreaterThan(0);
      if (scenario.mode === 'chat') expect(scenario.typed?.trim(), scenario.id).toBeTruthy();
    }
  });

  it('keeps R01–R12 without session details, documents or instructions', () => {
    for (const scenario of NO_CONTEXT_SCENARIOS.slice(0, 12)) {
      expect(scenario.session, scenario.id).toMatchObject({
        description: '',
        instructions: '',
        documents: [],
      });
    }
    const withDocuments = NO_CONTEXT_SCENARIOS.filter(
      (s) => s.id.startsWith('R17') || s.id.startsWith('R18'),
    );
    for (const scenario of withDocuments) {
      expect(scenario.session.documents.length).toBeGreaterThan(0);
      expect(scenario.session.instructions).not.toBe('');
      expect(scenario.fact).toBeTruthy();
    }
  });
});

describe('caseRequest', () => {
  it('sends a key press with its window as press.recent, timed from the call start', () => {
    for (const scenario of NO_CONTEXT_SCENARIOS.filter((s) => s.mode === 'answer')) {
      const built = caseRequest(scenario);
      expect('request' in built, scenario.id).toBe(true);
      if (!('request' in built)) continue;
      expect(built.request.mode).toBe('answer');
      expect(built.question.trim()).not.toBe('');
      const recent = built.request.press?.recent ?? [];
      expect(recent.length, scenario.id).toBeGreaterThan(0);
      // Times are seconds since the call started, inside the call's own times.
      const last = Math.max(...scenario.lines.map((line) => line.at));
      for (const line of recent) {
        expect(line.at).toBeGreaterThanOrEqual(0);
        expect(line.at).toBeLessThanOrEqual(last);
      }
    }
  });

  it('labels lines by voice in a call with several voices (ADR-0138)', () => {
    const built = caseRequest(NO_CONTEXT_SCENARIOS[0]!);
    if (!('request' in built)) throw new Error('no request');
    const lines = [...(built.request.conversation?.flat() ?? []), ...(built.request.tail ?? [])];
    expect(lines.some((line) => 'who' in line && line.who !== undefined)).toBe(true);
  });

  it('sends a typed question as chat, with mustReply when the case has it', () => {
    for (const scenario of NO_CONTEXT_SCENARIOS.filter((s) => s.mode === 'chat')) {
      const built = caseRequest(scenario);
      if (!('request' in built)) throw new Error('no request');
      expect(built.request).toMatchObject({ mode: 'chat', question: scenario.typed });
      expect(built.request.mustReply === true).toBe(scenario.mustReply === true);
      expect(built.request.press).toBeUndefined();
    }
  });
});

describe('countRuns', () => {
  /** A run with no problem. */
  const fine: NoContextRun = {
    id: 'R01',
    run: 1,
    outcome: 'card',
    protocolWords: false,
    selfTalk: false,
    empty: false,
    words: 80,
    wordsOk: true,
    firstWordMs: 500,
    shownQuestion: '',
    text: 'Fine.',
    grade: {
      speaks_as_speaker: false,
      instructs_user: false,
      offers_to_answer_questions: false,
      mentions_user_background: false,
      wrong_role: false,
      invented_card_question: false,
      fact_ok: true,
      reason: 'fine',
    },
  };

  it('counts each failure once per run', () => {
    const row = countRuns([
      fine,
      { ...fine, run: 2, selfTalk: true, grade: { ...fine.grade!, speaks_as_speaker: true } },
      { ...fine, run: 3, outcome: 'notice', empty: true, grade: undefined },
    ]);
    expect(row).toMatchObject({ runs: 3, talk: 1, empty: 1, wrongRole: 1, asSpeaker: 1, fact: 0 });
  });
});
