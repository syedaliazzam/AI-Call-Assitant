/**
 * Tests for apps/web/src/features/compass/setup/{draft.ts,PlanCard.tsx,LivePlanEditor.tsx}, the playbook editor's stages
 * (templates/TemplateEditor.tsx) and apps/web/src/core/storage/compassPrefs.ts (ADR-0170): the Call plan draft (playbook,
 * meeting type, a made plan, add / edit / remove / move / nice to have, what counts as an edit, documents, what is
 * saved), the source chips, a plan edited during the call, a plan as a template, and "Turn Compass on automatically for"
 * (all off by default). ADR-0175: past ten active goals nothing is moved to "Nice to have" by itself; the plan card,
 * the editors and the wizard ask which to keep. ADR-0176: plan states (draft, edited, locked). Invented content only.
 */
import {
  activeGoals,
  builtInTemplate,
  COMPASS_LIMITS,
  MEETING_TYPES,
  type CompassGoal,
} from '@kite/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCompassAuto, setCompassAuto } from '@/core/storage/compassPrefs';
import {
  addGoal,
  compassDraftFromSetup,
  compassToSave,
  defaultMeetingType,
  draftPlanState,
  editedDraft,
  editGoal,
  emptyCompassDraft,
  goalsOverCap,
  lockedDraft,
  moveGoal,
  needsReplaceConfirm,
  orderedGoals,
  planEdits,
  plannedMinutesOf,
  removeGoal,
  templateFromSetup,
  withCompassDocument,
  withMadePlan,
  withMeetingType,
  withTemplate,
} from '@/features/compass/setup/draft';
import { editedSetup } from '@/features/compass/setup/LivePlanEditor';
import { sourceLabel } from '@/features/compass/setup/GoalsEditor';
import { stagesOf, stagesText } from '@/features/compass/templates/TemplateEditor';
import { goal, setup } from '../../core/compass/helpers';

/** An invented plan, as made. */
const PLAN = {
  talkingPoints: [],
  keyTerms: ['Harbour Lane'],
  confirmed: false,
  edits: { added: 0, removed: [], changed: [] },
  draftedAt: 5,
};

/** Two invented goals. */
const TWO: CompassGoal[] = [
  goal('budget', 'Budget', { priority: 0 }),
  goal('when', 'Start date', { priority: 1 }),
];

afterEach(() => vi.unstubAllGlobals());

describe('the draft', () => {
  it('starts from the meeting type’s playbook, off, without a plan', () => {
    const draft = emptyCompassDraft('sales');
    expect(draft).toMatchObject({
      enabled: false,
      stored: false,
      templateId: 'built-in:sales',
      plannedMinutes: '30',
      plan: undefined,
      playbook: { mode: 'lead' },
    });
    expect(compassToSave(draft)).toBeNull();
    expect(defaultMeetingType('regular')).toBe('general');
    expect(defaultMeetingType('mock')).toBe('interview-candidate');
  });

  it('follows the meeting type, and keeps the goals the user wrote', () => {
    const draft = { ...emptyCompassDraft('sales'), plan: PLAN };
    const own = { ...draft, goals: addGoal(draft.goals, 'learn', 'g-1') };
    own.goals = editGoal(own.goals, 'g-1', { title: 'Parking' });
    const next = withMeetingType(own, builtInTemplate('finance'), false);
    expect(next).toMatchObject({ meetingType: 'finance', plan: undefined, plannedMinutes: '45' });
    expect(next.goals.map((one) => one.title)).toContain('Parking');
    expect(next.goals.map((one) => one.id)).not.toContain('need');
    expect(withTemplate(draft, builtInTemplate('general')).goals).toHaveLength(
      builtInTemplate('general').goals.length,
    );
  });

  it('turns on by itself for a type chosen in Settings, until the user’s own choice', () => {
    const draft = emptyCompassDraft('general');
    const playbook = builtInTemplate('sales');
    expect(withMeetingType(draft, playbook, true).enabled).toBe(true);
    expect(withMeetingType({ ...draft, switchedByUser: true }, playbook, true).enabled).toBe(false);
    expect(withMeetingType({ ...draft, stored: true }, playbook, true).enabled).toBe(false);
  });

  it('takes a made plan over, with the user’s own goals after it, and their length kept', () => {
    const draft = { ...emptyCompassDraft('sales'), plannedMinutes: '20' };
    draft.goals = editGoal(addGoal(draft.goals, 'say', 'g-1'), 'g-1', { title: 'Our values' });
    const next = withMadePlan(
      draft,
      setup(TWO, { plan: PLAN, goal: 'New goal', plannedMinutes: 30 }),
    );
    expect(next.goals.map((one) => one.title)).toEqual(['Budget', 'Start date', 'Our values']);
    expect(next.base).toEqual(TWO);
    expect(next).toMatchObject({ goal: 'New goal', plan: PLAN, plannedMinutes: '20' });
  });

  it('adds, edits, removes and moves goals, and an edited goal is the user’s', () => {
    let goals = addGoal(TWO, 'say', 'g-1');
    expect(goals.at(-1)).toMatchObject({
      kind: 'say',
      completedBy: 'you',
      source: { kind: 'user' },
    });
    goals = editGoal(goals, 'budget', { title: 'Budget this year' });
    expect(goals[0]).toMatchObject({ title: 'Budget this year', source: { kind: 'user' } });
    goals = editGoal(goals, 'when', { kind: 'say' });
    expect(goals[1]).toMatchObject({ kind: 'say', completedBy: 'you' });
    expect(goals[1]).not.toHaveProperty('questions');
    expect(moveGoal(goals, 'when', 0).map((one) => [one.id, one.priority])).toEqual([
      ['when', 0],
      ['budget', 1],
      ['g-1', 2],
    ]);
    expect(moveGoal(goals, 'ghost', 0)).toEqual(goals);
    expect(removeGoal(goals, 'budget').map((one) => [one.id, one.priority])).toEqual([
      ['when', 0],
      ['g-1', 1],
    ]);
  });

  it('never moves the user’s goals to "Nice to have" by itself: past ten it asks (ADR-0175)', () => {
    let goals: CompassGoal[] = [];
    for (let i = 0; i < 12; i += 1) goals = addGoal(goals, 'learn', `g-${i}`);
    expect(activeGoals(goals)).toHaveLength(12);
    expect(goalsOverCap(goals)).toBe(2);
    goals = editGoal(goals, 'g-0', { nice: true });
    goals = editGoal(goals, 'g-11', { nice: true });
    expect(goalsOverCap(goals)).toBe(0);
    expect(
      goals
        .filter((one) => one.nice)
        .map((one) => one.id)
        .sort(),
    ).toEqual(['g-0', 'g-11']);
    // Making one active again moves no other one: the plan is over the cap until the user chooses.
    goals = editGoal(goals, 'g-11', { nice: false });
    expect(activeGoals(goals).map((one) => one.id)).toContain('g-11');
    expect(goals.find((one) => one.id === 'g-10')!.nice).toBeUndefined();
    expect(goalsOverCap(goals)).toBe(1);
    expect(orderedGoals(goals).filter((one) => !one.nice)).toHaveLength(11);
    // Moving between the lists is no change of words.
    expect(planEdits(TWO, editGoal(TWO, 'when', { nice: true })).changed).toEqual([]);
    for (let i = 12; i < 30; i += 1) goals = addGoal(goals, 'learn', `g-${i}`);
    expect(goals).toHaveLength(COMPASS_LIMITS.goals);
  });

  it('keeps the user’s own goals active when a plan is made, and asks when that passes ten (ADR-0175)', () => {
    const plan = Array.from({ length: 10 }, (_, index) =>
      goal(`p${index}`, `Plan goal ${index}`, { priority: index }),
    );
    const own = [
      goal('mine-1', 'My first', { priority: 0, source: { kind: 'user' } }),
      goal('mine-2', 'My second', { priority: 1, source: { kind: 'user' } }),
    ];
    const draft = withMadePlan(
      { ...emptyCompassDraft('sales'), enabled: true, goals: own },
      setup([...plan, goal('n1', 'Nice one', { priority: 10, nice: true })], { plan: PLAN }),
    );
    expect(activeGoals(draft.goals).map((one) => one.id)).toEqual([
      ...plan.map((one) => one.id),
      'mine-1',
      'mine-2',
    ]);
    expect(draft.goals.filter((one) => one.nice).map((one) => one.id)).toEqual(['n1']);
    expect(goalsOverCap(draft.goals)).toBe(2);
  });

  it('counts what was added, removed and changed; a new order is no edit', () => {
    expect(planEdits(TWO, [TWO[1]!, TWO[0]!])).toEqual({ added: 0, removed: [], changed: [] });
    expect(planEdits(TWO, [{ ...TWO[0]!, title: 'Money' }, goal('g-1', 'Parking')])).toEqual({
      added: 1,
      removed: ['when'],
      changed: ['budget'],
    });
  });

  it('saves the plan when it is on: draft, edited by a change, locked by "Looks good" (ADR-0176)', () => {
    const draft = withMadePlan(
      { ...emptyCompassDraft('sales'), enabled: true, ask: ' A paid pilot ' },
      setup(TWO, { plan: PLAN }),
    );
    expect(compassToSave(draft)!.setup).toMatchObject({
      enabled: true,
      ask: 'A paid pilot',
      plan: { confirmed: false, state: 'draft', keyTerms: ['Harbour Lane'], draftedAt: 5 },
    });
    expect(compassToSave(lockedDraft(draft))!.setup.plan).toMatchObject({
      confirmed: true,
      state: 'locked',
    });
    const edited = { ...draft, goals: removeGoal(draft.goals, 'when') };
    expect(compassToSave(edited)!.setup.plan).toMatchObject({
      confirmed: false,
      state: 'edited',
      edits: { removed: ['when'] },
    });
    // A locked plan stays locked when saved again.
    expect(compassToSave(lockedDraft(edited))!.setup.plan!.state).toBe('locked');
    // No plan yet: only the switch, the type and the line are kept.
    const none = compassToSave({ ...emptyCompassDraft('sales'), enabled: true })!.setup;
    expect(none.goals).toEqual([]);
    expect(none).not.toHaveProperty('plan');
    // Turning a stored setup off is saved too.
    expect(compassToSave({ ...draft, enabled: false, stored: true })!.setup.enabled).toBe(false);
  });

  it('marks any change of the user’s "edited" and "Looks good" "locked"; both must be confirmed before a replace (ADR-0176)', () => {
    const draft = withMadePlan(
      { ...emptyCompassDraft('sales'), enabled: true },
      setup(TWO, { plan: PLAN }),
    );
    expect(draftPlanState(draft)).toBe('draft');
    expect(needsReplaceConfirm(draft)).toBe(false);
    const edited = editedDraft(draft, { goals: removeGoal(draft.goals, 'when') });
    expect(draftPlanState(edited)).toBe('edited');
    expect(needsReplaceConfirm(edited)).toBe(true);
    const locked = lockedDraft(edited);
    expect(draftPlanState(locked)).toBe('locked');
    expect(needsReplaceConfirm(locked)).toBe(true);
    // An edit after "Looks good" makes it edited again.
    expect(draftPlanState(editedDraft(locked, { goal: 'Agree a pilot' }))).toBe('edited');
    // Without a plan nothing needs confirming, and an edit adds no plan.
    const none = { ...emptyCompassDraft('sales'), enabled: true };
    expect(needsReplaceConfirm(none)).toBe(false);
    expect(editedDraft(none, { ask: 'x' }).plan).toBeUndefined();
  });

  it('reads a stored setup, and the goals of the first version as the user’s own plan', () => {
    const draft = compassDraftFromSetup(
      {
        enabled: true,
        meetingType: 'sales',
        goal: 'Agree',
        goals: [{ id: 'b', label: 'Budget', kind: 'learn', priority: 0 }] as never,
        docIds: [],
      },
      [],
    );
    expect(draft.plan).toMatchObject({ confirmed: true });
    expect(draft.goals[0]).toMatchObject({ title: 'Budget', source: { kind: 'user' } });
    const planned = compassDraftFromSetup(setup([], {}), []);
    expect(planned.plan).toBeUndefined();
  });

  it('keeps Compass documents within the limits', () => {
    let draft = emptyCompassDraft('sales');
    for (let i = 0; i < COMPASS_LIMITS.documents; i += 1) {
      const added = withCompassDocument(draft, { name: `${i}`, text: 'x' }, `${i}`);
      if (added.ok) draft = added.draft;
    }
    expect(draft.documents).toHaveLength(COMPASS_LIMITS.documents);
    expect(withCompassDocument(draft, { name: 'more', text: 'x' }, 'm').ok).toBe(false);
    expect(
      withCompassDocument(
        emptyCompassDraft('sales'),
        { name: 'long', text: 'x'.repeat(COMPASS_LIMITS.documentChars + 1) },
        'l',
      ).ok,
    ).toBe(false);
  });

  it('reads the planned length', () => {
    expect(plannedMinutesOf('30')).toBe(30);
    expect(['', '4', '241', '3x', '1.5'].map(plannedMinutesOf)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe('where a line comes from', () => {
  it('is a chip: Playbook, the document’s name, Last call, Suggested or You', () => {
    expect(
      (['playbook', 'last-call', 'suggested', 'user'] as const).map((kind) =>
        sourceLabel({ kind }),
      ),
    ).toEqual(['Playbook', 'Last call', 'Suggested', 'You']);
    expect(sourceLabel({ kind: 'document', file: 'offer.txt', quote: 'six weeks' })).toBe(
      'offer.txt',
    );
  });
});

describe('a plan edited during the call', () => {
  it('is confirmed, with its edits added to the earlier ones', () => {
    const before = setup(TWO, {
      plannedMinutes: 30,
      plan: { ...PLAN, edits: { added: 1, removed: ['x'], changed: [] } },
    });
    const after = editedSetup(before, {
      goal: ' New goal ',
      plannedMinutes: '',
      goals: removeGoal(TWO, 'when'),
    });
    expect(after).toMatchObject({
      goal: 'New goal',
      plan: { confirmed: true, edits: { added: 1, removed: ['x', 'when'] } },
    });
    expect(after).not.toHaveProperty('plannedMinutes');
  });
});

describe('a plan as a template', () => {
  it('keeps the playbook’s and the user’s goals, not one call’s', () => {
    const template = templateFromSetup(
      setup(
        [
          goal('budget', 'Budget'),
          goal('mine', 'Mine', { source: { kind: 'user' } }),
          goal('doc', 'Doc', { source: { kind: 'document', file: 'f', quote: 'q' } }),
          goal('last', 'Last', { source: { kind: 'last-call' } }),
        ],
        { plannedMinutes: 25 },
      ),
      ' Harbour ',
    )!;
    expect(template).toMatchObject({ name: 'Harbour', meetingType: 'sales', plannedMinutes: 25 });
    expect(template.goals.map((one) => one.id)).toEqual(['budget', 'mine']);
    expect(templateFromSetup(setup([]), '  ')).toBeNull();
  });
});

describe('the playbook editor’s stages', () => {
  it('read and write as lines', () => {
    const { stages } = builtInTemplate('sales');
    expect(stagesOf(stagesText(stages))).toEqual(stages);
    expect(stagesOf('opening, Hello, 20\nclosing, Bye, 90')).toBeNull();
    expect(stagesOf('opening, Hello, 60\nclosing, Bye, 50')).toBeNull();
    expect(stagesOf('lunch, Lunch, 100')).toBeNull();
    expect(stagesOf('')).toBeNull();
  });
});

describe('Turn Compass on automatically for', () => {
  it('is off for every type until chosen, and ignores what it does not know', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    });
    expect(getCompassAuto()).toEqual([]);
    setCompassAuto('sales', true);
    expect(setCompassAuto('general', true)).toEqual(['sales', 'general']);
    values.set('kite.compassAuto', 'sales,unknown,technical');
    // The first version's 'technical' is today's 'project'.
    expect(getCompassAuto()).toEqual(['sales', 'project']);
    for (const type of MEETING_TYPES) setCompassAuto(type, false);
    expect(getCompassAuto()).toEqual([]);
  });
});
