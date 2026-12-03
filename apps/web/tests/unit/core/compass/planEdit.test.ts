/**
 * Tests src/core/compass/planEdit.ts and editPlan() in src/core/compass/planSession.ts (ADR-0176, "Fix it for me"):
 * the plan after the user's change is checked like a new plan (unknown currencies and names left out, a playbook goal
 * keeps its kind, a new goal that repeats a kept one is left out, the side follows the kind), the changes are listed
 * for the preview (added, removed, changed, moved), an empty reply changes nothing, and the request carries the
 * instruction and the plan. All content is invented; the planner is a fake.
 */
import { builtInTemplate, type CompassPlanReply, type CompassPlanRequest } from '@kite/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_HABITS, NO_MEMORY, type PlanInput } from '@/core/compass/plan';
import { checkedEdit } from '@/core/compass/planEdit';
import { editPlan } from '@/core/compass/planSession';

const OFFER = {
  name: 'Northwind call notes.txt',
  text: 'Our offer: RoboPick pilot, 8 weeks, one warehouse, $18,000 fixed price.\nThe pilot includes setup, staff training and support at no extra cost.',
};

const INPUT: PlanInput = {
  template: builtInTemplate('sales'),
  ask: 'Agree a paid pilot',
  company: 'Northwind Robotics',
  role: 'Picking pilot',
  description: '',
  instructions: '',
  documents: [OFFER],
  memory: NO_MEMORY,
  habits: NO_HABITS,
};

/** The plan now: the playbook and a duplicate the user wants gone. */
const CURRENT = [
  ...INPUT.template.goals,
  {
    id: 'own-confirm-pilot-budget',
    title: 'Confirm pilot budget',
    kind: 'learn' as const,
    doneWhen: 'They give an amount for the pilot.',
    completedBy: 'them' as const,
    source: { kind: 'suggested' as const },
    priority: 9,
  },
];

/**
 * A goal as the planner writes it, from a goal of the plan or new.
 *
 * @param over Fields to change.
 * @returns The goal.
 */
const line = (over: Partial<CompassPlanReply['goals'][number]>) => ({
  fromId: '',
  title: '',
  kind: 'learn' as const,
  doneWhen: '',
  completedBy: 'them' as const,
  notCount: [],
  questions: [],
  source: 'playbook' as const,
  file: '',
  quote: '',
  sameAs: '',
  nice: false,
  ...over,
});

/**
 * The plan as it stands, written back by the planner (every goal kept as it is).
 *
 * @returns The lines.
 */
const unchanged = () =>
  CURRENT.map((goal) =>
    line({
      fromId: `id=${goal.id}`,
      title: goal.title,
      kind: goal.kind,
      doneWhen: goal.doneWhen,
      questions: goal.questions ?? [],
      nice: goal.nice === true,
    }),
  );

/**
 * A reply.
 *
 * @param goals The lines.
 * @returns The reply.
 */
const reply = (goals: CompassPlanReply['goals']): CompassPlanReply => ({
  goal: '',
  goals,
  talkingPoints: [],
  keyTerms: [],
});

describe('Fix it for me: the checked change', () => {
  it('removes a duplicate, adds a point to make, and lists both for the preview', () => {
    const lines = unchanged().filter((one) => one.fromId !== 'id=own-confirm-pilot-budget');
    lines.push(
      line({
        title: 'Support is included',
        kind: 'say',
        doneWhen: 'You state that setup, staff training and support cost nothing extra.',
        source: 'document',
        file: OFFER.name,
        quote: 'includes setup, staff training and support at no extra cost',
      }),
    );
    const edit = checkedEdit(
      reply(lines),
      INPUT,
      CURRENT,
      'remove duplicates, add support included as a point',
    )!;
    expect(edit.changes.map((change) => [change.kind, change.goal.title])).toEqual([
      ['added', 'Support is included'],
      ['removed', 'Confirm pilot budget'],
    ]);
    expect(edit.goals.find((one) => one.title === 'Support is included')).toMatchObject({
      kind: 'say',
      completedBy: 'you',
      source: { kind: 'document', file: OFFER.name },
    });
    // Every goal kept is still there, numbered, must-haves first.
    expect(edit.goals).toHaveLength(CURRENT.length);
    expect(edit.goals.map((one) => one.priority)).toEqual(edit.goals.map((_, index) => index));
  });

  it('keeps a playbook goal’s kind, and leaves words with an unknown currency as they were', () => {
    const lines = unchanged().map((one) =>
      one.fromId === 'id=pricing'
        ? { ...one, title: 'State the £18,000 price', kind: 'learn' as const }
        : one.fromId === 'id=budget'
          ? {
              ...one,
              title: 'Budget for the 8-week pilot',
              doneWhen: 'They give an amount for the 8-week pilot.',
            }
          : one,
    );
    const edit = checkedEdit(reply(lines), INPUT, CURRENT, 'make the price and budget specific')!;
    const pricing = edit.goals.find((one) => one.id === 'pricing')!;
    expect(pricing).toMatchObject({ title: 'Pricing', kind: 'say', completedBy: 'you' });
    expect(edit.dropped).toBe(1);
    expect(edit.goals.find((one) => one.id === 'budget')).toMatchObject({
      title: 'Budget for the 8-week pilot',
      source: { kind: 'playbook' },
    });
    expect(edit.changes.map((change) => [change.kind, change.goal.id])).toEqual([
      ['changed', 'budget'],
    ]);
  });

  it('takes the user’s words as theirs, leaves out a new goal that repeats a kept one, and moves goals', () => {
    const lines = unchanged().map((one) =>
      one.fromId === 'id=value' ? { ...one, nice: true } : one,
    );
    lines.push(
      line({
        title: 'Agree a start week for the pilot',
        kind: 'say',
        doneWhen: 'You state the start week of the pilot.',
        source: 'aim',
      }),
      line({ title: 'Next step', kind: 'agree', doneWhen: 'A next step with a date is agreed.' }),
    );
    const edit = checkedEdit(
      reply(lines),
      INPUT,
      CURRENT,
      'agree a start week, value is only nice',
    )!;
    expect(
      edit.goals.find((one) => one.title === 'Agree a start week for the pilot'),
    ).toMatchObject({
      kind: 'agree',
      completedBy: 'either',
      doneWhen: 'It is clearly agreed: Agree a start week for the pilot.',
      source: { kind: 'user' },
    });
    expect(edit.merged).toBe(1);
    expect(edit.changes.find((change) => change.goal.id === 'value')).toMatchObject({
      kind: 'moved',
    });
    expect(edit.goals.find((one) => one.id === 'value')!.nice).toBe(true);
  });

  it('changes nothing when the reply holds no plan', () => {
    expect(checkedEdit(reply([]), INPUT, CURRENT, 'remove everything')).toBeNull();
  });
});

describe('editPlan()', () => {
  let asked: CompassPlanRequest[] = [];
  beforeEach(() => {
    asked = [];
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  /**
   * The fakes: no company playbooks, no earlier calls.
   *
   * @param answer Whether the planner answers.
   * @returns The dependencies.
   */
  const deps = (answer: 'ok' | 'fail') => ({
    company: async () => [],
    personal: async () => [],
    memory: async () => NO_MEMORY,
    now: () => 1,
    request: async (body: CompassPlanRequest) => {
      asked.push(body);
      return answer === 'ok'
        ? {
            ok: true as const,
            data: {
              plan: reply(unchanged().slice(0, 3)),
              usage: {
                input_tokens: 0,
                output_tokens: 0,
                cache_creation_input_tokens: 0,
                cache_read_input_tokens: 0,
              },
              ms: 1,
            },
          }
        : { ok: false as const, code: 'limit' as const };
    },
  });
  const subject = {
    sessionId: 's1',
    setup: {
      enabled: true,
      meetingType: 'sales' as const,
      docIds: [],
      goal: 'Pilot',
      ask: 'Agree a paid pilot',
    },
    company: 'Northwind Robotics',
    role: '',
    description: '',
    instructions: '',
    documents: [OFFER],
  };

  it('sends the instruction and the plan, and returns the checked change', async () => {
    const result = await editPlan(subject, CURRENT, '  remove   duplicates ', deps('ok'));
    expect(asked[0]!.edit).toEqual({ instruction: 'remove duplicates', goals: CURRENT });
    expect(result.failed).toBeNull();
    expect(result.edit!.changes.filter((change) => change.kind === 'removed')).toHaveLength(
      CURRENT.length - 3,
    );
  });

  it('says why when the planner gives nothing, and asks nothing for an empty instruction', async () => {
    expect(await editPlan(subject, CURRENT, 'x', deps('fail'))).toEqual({
      edit: null,
      failed: 'limit',
    });
    expect(await editPlan(subject, CURRENT, '   ', deps('ok'))).toEqual({
      edit: null,
      failed: null,
    });
    expect(asked).toHaveLength(1);
  });
});
