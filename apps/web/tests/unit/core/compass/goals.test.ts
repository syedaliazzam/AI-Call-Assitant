/**
 * Tests packages/shared/src/compassGoals.ts and compassTemplates.ts (ADR-0169): the goal format and its limits, goals of
 * the first version, the cap of ten active goals, setups and meeting types of the first version, and the seven built-in
 * playbooks.
 */
import {
  activeGoals,
  BUILT_IN_COMPASS_TEMPLATES,
  builtInTemplate,
  capGoals,
  cleanGoal,
  cleanGoals,
  COMPASS_LIMITS,
  defaultCompletedBy,
  goalProblem,
  MEETING_TYPES,
  meetingTypeOf,
  normaliseSetup,
  playbookFor,
  type CompassSetup,
} from '@kite/shared';
import { describe, expect, it } from 'vitest';
import { goal } from './helpers';

describe('the goal format', () => {
  it('names what is wrong with a goal', () => {
    expect(goalProblem(goal('a', 'Budget'))).toBeNull();
    expect(goalProblem(goal('a', ' '))).toContain('title');
    expect(goalProblem(goal('a', 'x'.repeat(51)))).toContain('50');
    expect(goalProblem(goal('a', 'Budget', { doneWhen: 'too short' }))).toContain('20 to 200');
    expect(goalProblem(goal('a', 'Budget', { doneWhen: 'x'.repeat(201) }))).toContain('20 to 200');
    expect(goalProblem(goal('a', 'Budget', { questions: ['1?', '2?', '3?', '4?'] }))).toContain(
      '3',
    );
    expect(goalProblem(goal('a', 'Point', { kind: 'say', questions: ['Why?'] }))).toContain(
      'no questions',
    );
  });

  it('cuts a received goal to the limits and fills in what is missing', () => {
    const clean = cleanGoal({
      id: 'a',
      title: `  ${'x'.repeat(80)}`,
      kind: 'learn',
      doneWhen: 'short',
      questions: ['1?', '', '2?', '3?', '4?'],
      notCount: ['maybe'],
    })!;
    expect(clean.title).toHaveLength(COMPASS_LIMITS.title);
    expect(clean.doneWhen.length).toBeGreaterThanOrEqual(COMPASS_LIMITS.doneWhenMin);
    expect(clean.questions).toEqual(['1?', '2?', '3?']);
    expect(clean.completedBy).toBe('them');
    expect(cleanGoal({ id: 'b', title: 'Say it', kind: 'say', questions: ['Why?'] })).toMatchObject(
      {
        completedBy: 'you',
        kind: 'say',
      },
    );
    expect(
      cleanGoal({ id: 'b', title: 'Say it', kind: 'say', questions: ['x?'] }),
    ).not.toHaveProperty('questions');
    expect(cleanGoal({ id: '', title: 'x' })).toBeNull();
    expect(cleanGoal(null)).toBeNull();
    expect(defaultCompletedBy('say')).toBe('you');
  });

  it('reads the first version’s goals, what to learn first', () => {
    const goals = cleanGoals([
      {
        id: 'v',
        label: 'Value',
        kind: 'say',
        priority: 0,
        description: 'How we help them, plainly.',
      },
      { id: 'b', label: 'Budget', kind: 'learn', priority: 0 },
      { id: 'b', label: 'Twice', kind: 'learn', priority: 1 },
    ]);
    expect(goals.map((one) => [one.id, one.title, one.completedBy])).toEqual([
      ['b', 'Budget', 'them'],
      ['v', 'Value', 'you'],
    ]);
    expect(goals[1]!.doneWhen).toBe('How we help them, plainly.');
    expect(goals.every((one) => goalProblem(one) === null)).toBe(true);
  });
});

describe('the cap of ten active goals', () => {
  it('moves the extra ones to "Nice to have", after the ones the user put there', () => {
    const goals = Array.from({ length: 13 }, (_, index) =>
      goal(`g${index}`, `Goal ${index}`, {
        priority: index,
        ...(index === 1 ? { nice: true } : {}),
      }),
    );
    const capped = capGoals(goals);
    expect(activeGoals(capped).map((one) => one.id)).toEqual([
      'g0',
      'g2',
      'g3',
      'g4',
      'g5',
      'g6',
      'g7',
      'g8',
      'g9',
      'g10',
    ]);
    expect(capped.filter((one) => one.nice).map((one) => one.id)).toEqual(['g11', 'g12', 'g1']);
    expect(capped.map((one) => one.priority)).toEqual(capped.map((_, index) => index));
    expect(capGoals(Array.from({ length: 40 }, (_, i) => goal(`g${i}`, 'x')))).toHaveLength(
      COMPASS_LIMITS.goals,
    );
  });
});

describe('stored setups of the first version', () => {
  it('are read in today’s format', () => {
    const setup = normaliseSetup({
      enabled: true,
      meetingType: 'technical',
      templateId: 'built-in:technical',
      goal: 'Agree on the design',
      goals: [{ id: 'risk', label: 'Risks', kind: 'learn', priority: 0 }],
      docIds: [],
    } as unknown as CompassSetup);
    expect(setup).toMatchObject({
      meetingType: 'project',
      templateId: 'built-in:project',
      goals: [{ id: 'risk', title: 'Risks', source: { kind: 'user' } }],
      playbook: { mode: 'tracker' },
    });
    expect(meetingTypeOf('something')).toBe('general');
  });
});

describe('the playbooks', () => {
  it('are one per meeting type, with valid goals inside the limits', () => {
    expect(BUILT_IN_COMPASS_TEMPLATES.map((one) => one.meetingType)).toEqual([...MEETING_TYPES]);
    for (const template of BUILT_IN_COMPASS_TEMPLATES) {
      expect(template.id).toBe(`built-in:${template.meetingType}`);
      expect(template.goals.length).toBeLessThanOrEqual(COMPASS_LIMITS.activeGoals);
      expect(template.goals.flatMap((one) => goalProblem(one) ?? [])).toEqual([]);
      expect(new Set(template.goals.map((one) => one.id)).size).toBe(template.goals.length);
      for (const one of template.goals) {
        // Every goal to learn has 1 to 3 ready questions; every question fits the card.
        expect((one.questions ?? []).length > 0).toBe(one.kind === 'learn');
        expect(one.source).toEqual({ kind: 'playbook' });
      }
      expect(template.stages.at(-1)!.until).toBe(1);
      expect(template.stages.map((stage) => stage.until)).toEqual(
        [...template.stages.map((stage) => stage.until)].sort((a, b) => a - b),
      );
      expect(template.wrapUpCues.length).toBeLessThanOrEqual(COMPASS_LIMITS.cues);
      for (const id of template.closingGoalIds) {
        expect(template.goals.some((one) => one.id === id)).toBe(true);
      }
      expect(template.playbook.length + template.questionStyle.length).toBeLessThan(
        COMPASS_LIMITS.playbook,
      );
    }
  });

  it('have the modes and lengths of the brief', () => {
    const list = BUILT_IN_COMPASS_TEMPLATES.map((one) => [
      one.meetingType,
      one.mode,
      one.plannedMinutes,
    ]);
    expect(list).toEqual([
      ['sales', 'lead', 30],
      ['interview-candidate', 'calm', 45],
      ['interview-interviewer', 'lead', 45],
      ['daily-sync', 'tracker', 15],
      ['project', 'tracker', 45],
      ['finance', 'lead', 45],
      ['general', 'lead', 30],
    ]);
  });

  it('a company playbook for a type takes the built-in one’s place', () => {
    const own = { ...builtInTemplate('sales'), id: 'company:1', forType: true };
    const extra = { ...builtInTemplate('sales'), id: 'company:2' };
    expect(playbookFor('sales', [extra, own]).id).toBe('company:1');
    expect(playbookFor('sales', [extra]).id).toBe('built-in:sales');
    expect(playbookFor('finance', [own]).id).toBe('built-in:finance');
  });
});
