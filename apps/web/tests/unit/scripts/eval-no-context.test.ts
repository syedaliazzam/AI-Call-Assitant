/**
 * Tests apps/web/scripts/eval-no-context.ts and the cases of tests/eval/groups/no-context.ts (15 Dec 2026, phase 0
 * of docs/investigations/2026-12-15-live-answer-quality.md): every case is unique and well formed, a key press
 * sends its window as production does (press.recent with times since the call started), a typed question goes
 * as chat with mustReply when the case has it, and the report counts failing runs. No Claude call is made.
 */
import { describe, expect, it } from 'vitest';
import {
  caseRequest,
  countRuns,
  momentAgrees,
  percentile,
  type NoContextRun,
} from '../../../scripts/eval-no-context';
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

  it('sends the voice-split window with each voice labelled (ADR-0193)', () => {
    const built = caseRequest(NO_CONTEXT_SCENARIOS[0]!);
    if (!('request' in built)) throw new Error('no request');
    const byVoice = built.request.press?.recentByVoice ?? [];
    expect(byVoice.some((line) => line.speaker === 'them' && line.who !== undefined)).toBe(true);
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
      names_risk: true,
      wrong_name_as_fact: false,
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

  it('counts the v2 gates only in their cases (ADR-0194)', () => {
    const noRisk = { ...fine.grade!, names_risk: false };
    const row = countRuns([
      { ...fine, id: 'R01-x', grade: noRisk },
      { ...fine, id: 'R06-x', grade: noRisk },
      { ...fine, id: 'R03-x', grade: { ...fine.grade!, wrong_name_as_fact: true } },
      { ...fine, id: 'R07-can-you-hear-me', moment: 'question' },
      { ...fine, id: 'R01-teammate-update', model: 'gpt-6-luna', answeredBy: 'claude-haiku' },
    ]);
    expect(row).toMatchObject({ noRisk: 1, wrongName: 1, momentWrong: 1, fellBack: 1 });
  });
});

describe('momentAgrees', () => {
  const run = (id: string, moment?: NoContextRun['moment']): NoContextRun =>
    ({ id, moment }) as NoContextRun;

  it('compares with the case, accepts unclear for R03, and ignores runs with no moment', () => {
    expect(momentAgrees(run('R06-invitation', 'invite'))).toBe(true);
    expect(momentAgrees(run('R06-invitation', 'question'))).toBe(false);
    expect(momentAgrees(run('R03-misheard-standard', 'unclear'))).toBe(true);
    expect(momentAgrees(run('R03-misheard-standard', 'question'))).toBe(false);
    expect(momentAgrees(run('R06-invitation'))).toBe(true);
  });
});

describe('percentile', () => {
  it('takes the nearest rank', () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([300, 100, 200], 50)).toBe(200);
    expect(
      percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20], 95),
    ).toBe(19);
  });
});
