/**
 * Tests for apps/web/src/core/compass/goalsField.ts (ADR-0199): the session setup's "Goals" field. Typed lines become
 * goals in the stored format and reach the side chat's request; an older plan's objective and goals show in the field,
 * an untouched field changes nothing, an unchanged line keeps its goal, a removed line removes it. Invented content.
 */
import { describe, expect, it } from 'vitest';
import {
  builtInTemplate,
  COMPASS_LIMITS,
  normaliseSetup,
  type CompassGoal,
  type CompassSetup,
} from '@kite/shared';
import { buildChatRequest } from '@/core/compass/chatRequest';
import {
  GOAL_LINE_CHARS,
  goalsFieldProblem,
  goalsToText,
  withGoalsText,
} from '@/core/compass/goalsField';
import type { Session } from '@/core/storage/types';

/** What the wizard's Compass switch saves. */
const NEW: CompassSetup = {
  enabled: true,
  meetingType: 'general',
  goal: '',
  goals: [],
  docIds: [],
};

/**
 * A goal of an older plan.
 *
 * @param id       Its id.
 * @param title    Its title.
 * @param priority Its place.
 * @returns The goal.
 */
const planned = (id: string, title: string, priority: number): CompassGoal => ({
  id,
  title,
  kind: 'learn',
  doneWhen: `They say clearly what the ${id} is.`,
  completedBy: 'them',
  questions: [`What is the ${id}?`],
  source: { kind: 'playbook' },
  priority,
});

/** An older session's setup. */
const OLD: CompassSetup = {
  ...NEW,
  meetingType: 'sales',
  goal: 'Agree a paid pilot.',
  ask: 'A start date',
  goals: [
    planned('budget', 'Budget range', 0),
    { ...planned('case', 'Case study', 1), nice: true },
  ],
  plan: {
    talkingPoints: [],
    keyTerms: [],
    confirmed: true,
    state: 'locked',
    edits: { added: 0, removed: [], changed: [] },
  },
};

/**
 * The goals part of the side chat's request for a setup.
 *
 * @param compass The setup.
 * @returns The request's plan.
 */
const sent = (compass: CompassSetup) =>
  buildChatRequest({
    callId: 'c1',
    session: { type: 'business', compass } as unknown as Session,
    lines: [],
    callStartedAt: 0,
    history: [],
    question: 'Q?',
  }).brief.plan;

describe('the Goals field (ADR-0199)', () => {
  it('turns typed lines into stored goals that reach the request, and reads them back', () => {
    const long = 'Get them to say whether the budget is still under forty thousand this year';
    const saved = withGoalsText(
      NEW,
      `- Budget range\n\n  Who   signs off \n${long}\nBudget range\n`,
    );
    expect(saved.goals).toHaveLength(3);
    // The stored format's own reader changes nothing in them.
    expect(normaliseSetup(saved).goals).toEqual(saved.goals);
    expect(goalsToText(saved)).toBe(`Budget range\nWho signs off\n${long}`);
    const plan = sent(saved)!;
    expect(plan.goals.map((goal) => goal.title)).toEqual([
      'Budget range',
      'Who signs off',
      'Get them to say whether the budget is still under',
    ]);
    expect(plan.goals[2]!.doneWhen).toContain(long);
    expect(plan).not.toHaveProperty('goal');
  });

  it('changes nothing when the text was not touched', () => {
    for (const setup of [NEW, OLD, withGoalsText(NEW, 'Budget range')]) {
      expect(withGoalsText(setup, goalsToText(setup))).toBe(setup);
    }
    expect(goalsToText(undefined)).toBe('');
  });

  it("shows an older session's objective, aim and goals, and keeps the lines left alone", () => {
    expect(goalsToText(OLD)).toBe('Agree a paid pilot.\nA start date\nBudget range\nCase study');
    const saved = withGoalsText(OLD, 'Agree a paid pilot.\nA start date\nCase study\nWho signs');
    expect(saved).toMatchObject({ goal: OLD.goal, ask: OLD.ask, plan: OLD.plan });
    expect(saved.goals[0]).toEqual({ ...OLD.goals[1], priority: 0 });
    expect(saved.goals[1]).toMatchObject({ title: 'Who signs', source: { kind: 'user' } });
    expect(saved.goals).toHaveLength(2);
  });

  it('an emptied field sends no goals at all', () => {
    const saved = withGoalsText(OLD, '  \n');
    expect(saved).toMatchObject({ goal: '', goals: [] });
    expect(saved).not.toHaveProperty('ask');
    expect(sent(saved)).toBeUndefined();
  });

  it("does not show a playbook's own sentence as a goal", () => {
    expect(goalsToText({ ...NEW, goal: builtInTemplate('general').goal })).toBe('');
  });

  it('says what will not be saved, and keeps to the limits', () => {
    expect(goalsFieldProblem(NEW, 'Budget range')).toBeUndefined();
    expect(goalsFieldProblem(NEW, 'x'.repeat(GOAL_LINE_CHARS + 1))).toContain('160');
    const many = Array.from({ length: 25 }, (_, index) => `Goal ${index}`).join('\n');
    expect(goalsFieldProblem(NEW, many)).toContain('20');
    const saved = withGoalsText(NEW, `${'y'.repeat(400)}\n${many}`);
    expect(saved.goals).toHaveLength(COMPASS_LIMITS.goals);
    expect(saved.goals[0]!.doneWhen.length).toBeLessThanOrEqual(COMPASS_LIMITS.doneWhen);
    // A long objective from an older plan is not something to shorten.
    const wordy = { ...OLD, goal: 'z'.repeat(300) };
    expect(goalsFieldProblem(wordy, goalsToText(wordy))).toBeUndefined();
  });
});
