/**
 * Tests src/core/compass/{plan,planSession,memory,signals}.ts and src/core/storage/compassHabits.ts (ADR-0170, ADR-0172):
 * quotes checked word for word against the documents, numbers and names checked against their source, where each goal
 * comes from, the cap, what earlier calls carry over, the user's habits, the plan a call starts with, and the learning
 * signals. All content is invented; the planner is a fake.
 */
import { builtInTemplate, type CompassPlanReply, type CompassSetup } from '@kite/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compassMemory, knownText } from '@/core/compass/memory';
import {
  assemblePlan,
  carryOverGoals,
  checkedKeyTerms,
  habitsText,
  NO_HABITS,
  NO_MEMORY,
  openItemGoal,
  planDocuments,
  planRequest,
  quoteIn,
  type PlanInput,
} from '@/core/compass/plan';
import { hasOwnPlan, planForCall } from '@/core/compass/planSession';
import { callSignals, removedGoal, signalsRequest } from '@/core/compass/signals';
import { emptyCompassState } from '@/core/compass/state';
import { getCompassHabits, noteCompassHabits } from '@/core/storage/compassHabits';
import type { Session, StoredCompassResults } from '@/core/storage/types';
import { goal, setup } from './helpers';

const OFFER = {
  name: 'offer.txt',
  text: 'Our pilot offer: six weeks, one warehouse, 18,000 dollars, support included.\nThe Harbour Lane site goes first.',
};

const INPUT: PlanInput = {
  template: builtInTemplate('sales'),
  ask: 'Agree on a paid pilot in March',
  company: 'Northwind Robotics',
  role: 'Warehouse pilot',
  description: '',
  instructions: '',
  documents: [OFFER],
  memory: NO_MEMORY,
  habits: NO_HABITS,
};

/**
 * A planner goal.
 *
 * @param over Fields to change.
 * @returns The goal as the planner writes it.
 */
const planned = (over: Partial<CompassPlanReply['goals'][number]>) => ({
  fromId: '',
  title: 'Pilot price',
  kind: 'say' as const,
  doneWhen: 'The user says the pilot costs 18,000 dollars.',
  completedBy: 'you' as const,
  notCount: [],
  questions: [],
  source: 'document' as const,
  file: 'offer.txt',
  quote: 'one warehouse, 18,000 dollars',
  ...over,
});

/**
 * A planner reply.
 *
 * @param over Fields to change.
 * @returns The reply.
 */
const reply = (over: Partial<CompassPlanReply> = {}): CompassPlanReply => ({
  goal: 'Agree on a paid pilot',
  goals: [],
  talkingPoints: [],
  keyTerms: [],
  ...over,
});

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('quotes from documents', () => {
  it('must be in the document word for word; only quote marks and spacing are forgiven', () => {
    expect(quoteIn('offer.txt', 'six weeks,  one warehouse', [OFFER])).toEqual({
      file: 'offer.txt',
      quote: 'six weeks, one warehouse',
    });
    expect(quoteIn('offer.txt', 'six weeks, two warehouses', [OFFER])).toBeNull();
    expect(quoteIn('offer.txt', 'Six weeks, one warehouse', [OFFER])).toBeNull();
    expect(quoteIn('offer.txt', '', [OFFER])).toBeNull();
  });

  it('are filed under the document that really holds them', () => {
    expect(quoteIn('wrong.txt', 'support included', [OFFER])?.file).toBe('offer.txt');
  });

  it('keep a document goal with its file and words, and drop one whose quote or numbers fail', () => {
    const plan = assemblePlan(
      reply({
        goals: [
          planned({}),
          planned({ title: 'Invented quote', quote: 'a free trial for everyone' }),
          planned({
            title: 'Wrong number',
            doneWhen: 'The user says the pilot costs 20,000 dollars.',
          }),
          planned({ title: 'Unknown name', doneWhen: 'The user says that Globex already has it.' }),
        ],
      }),
      INPUT,
    );
    const own = plan.goals.filter((one) => one.source.kind !== 'playbook');
    expect(own.map((one) => [one.title, one.source])).toEqual([
      [
        'Pilot price',
        { kind: 'document', file: 'offer.txt', quote: 'one warehouse, 18,000 dollars' },
      ],
    ]);
    expect(plan.dropped).toBe(3);
  });

  it('keep a talking point only with its quote, and only with numbers the quote holds', () => {
    const point = {
      kind: 'objection' as const,
      text: 'The pilot is 18,000 dollars with support included.',
      when: 'They say it is too expensive',
      file: 'offer.txt',
      quote: '18,000 dollars, support included',
    };
    const plan = assemblePlan(
      reply({
        talkingPoints: [
          point,
          { ...point, text: 'The pilot is 15,000 dollars.' },
          { ...point, quote: 'never said' },
        ],
      }),
      INPUT,
    );
    expect(plan.talkingPoints).toEqual([{ ...point, id: 'p1' }]);
  });

  it('keep only key terms that are in the documents as written', () => {
    expect(checkedKeyTerms(['Harbour Lane', 'harbour lane', 'Globex', 'a, b'], OFFER.text)).toEqual(
      ['Harbour Lane'],
    );
  });
});

describe('the plan', () => {
  it('has the playbook’s goals in its own words, whatever the planner says about them', () => {
    const plan = assemblePlan(
      reply({
        goals: [
          planned({
            fromId: 'timeline',
            title: 'Changed title',
            kind: 'say',
            source: 'playbook',
            questions: ['When could the pilot start?'],
          }),
        ],
      }),
      INPUT,
    );
    expect(plan.goals[0]).toMatchObject({
      id: 'timeline',
      title: 'Timeline',
      kind: 'learn',
      source: { kind: 'playbook' },
      questions: ['When could the pilot start?'],
    });
    expect(plan.goals.filter((one) => one.source.kind === 'playbook')).toHaveLength(
      INPUT.template.goals.length,
    );
  });

  it('labels the model’s own judgment "Suggested", and lets nothing specific in that nobody gave', () => {
    const own = planned({
      source: 'suggested',
      file: '',
      quote: '',
      kind: 'learn',
      title: 'Who runs the site',
      doneWhen: 'They name the person who runs the site day to day.',
      completedBy: 'them',
      questions: ['Who runs the site day to day?', 'Is it true that Globex has 40 sites?'],
    });
    const plan = assemblePlan(
      reply({
        goals: [own, { ...own, title: 'Numbers', doneWhen: 'They confirm they have 40 sites.' }],
      }),
      INPUT,
    );
    const suggested = plan.goals.filter((one) => one.source.kind === 'suggested');
    expect(suggested).toHaveLength(1);
    expect(suggested[0]!.questions).toEqual(['Who runs the site day to day?']);
    expect(plan.dropped).toBe(1);
  });

  it('falls back to the playbook’s sentence when the goal line says something nobody gave', () => {
    expect(assemblePlan(reply({ goal: 'Sell 40 licences to Globex' }), INPUT).goal).toBe(
      INPUT.template.goal,
    );
    expect(assemblePlan(reply({ goal: 'Agree on a paid pilot in March' }), INPUT).goal).toBe(
      'Agree on a paid pilot in March',
    );
  });

  it('never has more than ten active goals', () => {
    const many = Array.from({ length: 8 }, (_, index) =>
      planned({
        source: 'suggested',
        file: '',
        quote: '',
        kind: 'learn',
        title: `Own ${'abcdefgh'[index]}`,
        doneWhen: 'They say something clear about this topic.',
        completedBy: 'them',
      }),
    );
    const plan = assemblePlan(reply({ goals: many }), INPUT);
    expect(plan.goals.filter((one) => !one.nice)).toHaveLength(10);
    expect(plan.goals.filter((one) => one.nice).length).toBeGreaterThan(0);
  });

  it('without the planner is the playbook', () => {
    const plan = assemblePlan(null, INPUT);
    expect(plan.goals.map((one) => one.id)).toEqual(INPUT.template.goals.map((one) => one.id));
    expect(plan).toMatchObject({ talkingPoints: [], keyTerms: [], dropped: 0 });
  });

  it('moves a playbook goal the user keeps removing to "Nice to have"', () => {
    const plan = assemblePlan(null, {
      ...INPUT,
      habits: { removed: { 'current-tools': 2 }, added: {}, skipped: {} },
    });
    expect(plan.goals.find((one) => one.id === 'current-tools')!.nice).toBe(true);
  });

  it('sends the CV first, and cuts the documents to the limits', () => {
    const sent = planDocuments([
      { name: 'a', text: 'x'.repeat(70_000) },
      { name: 'cv', text: 'CV text', kind: 'resume' },
      { name: 'b', text: 'y'.repeat(70_000) },
      { name: 'c', text: 'z'.repeat(70_000) },
    ]);
    expect(sent[0]!.name).toBe('cv');
    expect(sent.reduce((sum, one) => sum + one.text.length, 0)).toBeLessThanOrEqual(160_000);
    expect(planRequest(INPUT)).toMatchObject({
      meetingType: 'sales',
      company: 'Northwind Robotics',
      ask: INPUT.ask,
      documents: [OFFER],
    });
  });
});

describe('earlier calls', () => {
  const row = (over: Partial<StoredCompassResults>): StoredCompassResults => ({
    callId: 'c1',
    sessionId: 's1',
    goals: [
      goal('budget', 'Budget', { priority: 0 }),
      goal('legal', 'Legal check', { priority: 1 }),
    ],
    results: {
      scorecard: [
        { goalId: 'budget', status: 'achieved', evidence: [], note: '' },
        { goalId: 'legal', status: 'partial', evidence: [], note: '' },
      ],
      facts: [{ key: 'Budget', value: 'about 20k', evidence: { lineId: '', quote: '' } }],
      missing: [],
      followUps: [],
      nextSteps: [],
      summary: '',
      practice: false,
      actions: [
        {
          text: 'Send the data sheet',
          owner: 'Sam',
          due: 'Friday',
          evidence: { lineId: '', quote: '' },
        },
      ],
    },
    log: [],
    minutesUsed: 20,
    createdAt: 1,
    ...over,
  });
  const sessions = [
    { id: 's1', company: 'Northwind Robotics' },
    { id: 's2', company: 'northwind robotics' },
    { id: 's3', company: 'Cedarline' },
  ];

  it('leave the open goals and actions of the newest call with the same company, and known facts', () => {
    const memory = compassMemory({ id: 's2', company: 'Northwind Robotics' }, sessions, [
      row({}),
      row({ callId: 'c0', createdAt: 0 }),
      row({ callId: 'x', sessionId: 's3', createdAt: 9 }),
    ]);
    expect(memory.open.map((item) => [item.kind, item.text])).toEqual([
      ['action', 'Send the data sheet'],
      ['goal', 'Legal check'],
    ]);
    expect(knownText(memory)).toBe('Known from earlier calls: Budget: about 20k');
    expect(compassMemory({ id: 's9', company: '' }, sessions, [row({})])).toEqual({
      open: [],
      facts: [],
    });
  });

  it('never carry a practice call into another session, only into the next call of its own', () => {
    const practice = row({ results: { ...row({}).results, practice: true } });
    expect(
      compassMemory({ id: 's2', company: 'Northwind Robotics' }, sessions, [practice]).open,
    ).toEqual([]);
    expect(
      compassMemory({ id: 's1', company: 'Northwind Robotics' }, sessions, [practice]).open,
    ).toHaveLength(2);
  });

  it('come into the next plan as "Last call" goals, once, inside the ten', () => {
    const memory = compassMemory({ id: 's1', company: '' }, sessions, [row({})]);
    const plan = assemblePlan(null, { ...INPUT, memory });
    const carried = plan.goals.filter((one) => one.source.kind === 'last-call');
    expect(carried.map((one) => one.title)).toEqual(['Done? Send the data sheet', 'Legal check']);
    expect(carried[0]).toMatchObject({ completedBy: 'either', kind: 'learn' });
    expect(plan.goals.filter((one) => !one.nice)).toHaveLength(10);
    // Again: nothing is added twice.
    expect(carryOverGoals(plan.goals, memory)).toEqual(plan.goals);
    expect(openItemGoal(memory.open[0]!).doneWhen).toContain('Sam, Friday');
  });
});

describe('the user’s habits', () => {
  it('are counted per meeting type, and tell when the same edit was made again', () => {
    const first = { removed: ['budget'], added: ['Pets'], skipped: [] };
    expect(noteCompassHabits('sales', first, 'plan-1')).toBe(false);
    // The same plan in its next call: its edits are not made again.
    expect(noteCompassHabits('sales', first, 'plan-1')).toBe(false);
    const second = { removed: [], added: ['pets '], skipped: ['need'] };
    expect(noteCompassHabits('sales', second, 'plan-2')).toBe(true);
    const habits = getCompassHabits('sales');
    expect(habits).toEqual({ removed: { budget: 1 }, added: { pets: 2 }, skipped: { need: 1 } });
    expect(getCompassHabits('finance')).toEqual(NO_HABITS);
    expect(habitsText({ ...habits, removed: { budget: 3 } }, builtInTemplate('sales'))).toBe(
      'The user usually removes: Budget\nThe user usually adds: pets',
    );
  });
});

describe('the plan a call starts with', () => {
  const session = (compass: CompassSetup) =>
    ({
      id: 's1',
      company: 'Northwind Robotics',
      role: '',
      description: '',
      instructions: '',
      compass,
    }) as unknown as Session;
  const memory = {
    open: [
      {
        id: 'last:1',
        kind: 'goal' as const,
        text: 'Legal check',
        detail: '',
        goalKind: 'learn' as const,
      },
    ],
    facts: [],
  };
  const deps = {
    memory: () => Promise.resolve(memory),
    company: () => Promise.resolve([]),
    personal: () => Promise.resolve([]),
    now: () => 5,
  };

  it('is the user’s saved plan as it is, confirmed or not, with no request; earlier open items only as "Nice to have" (ADR-0175)', async () => {
    const request = vi.fn();
    const ten = Array.from({ length: 10 }, (_, index) =>
      goal(`g${index}`, `Goal ${index}`, { priority: index }),
    );
    for (const confirmed of [true, false]) {
      const plan = await planForCall(
        session(
          setup(ten, {
            plan: {
              talkingPoints: [],
              keyTerms: [],
              confirmed,
              edits: { added: 0, removed: [], changed: [] },
              draftedAt: 3,
            },
          }),
        ),
        { ...deps, request },
      );
      expect(plan.drafting).toBeUndefined();
      // The user's ten stay active, in their order; the open item comes after them, as "Nice to have".
      expect(plan.setup.goals.filter((one) => !one.nice).map((one) => one.id)).toEqual(
        ten.map((one) => one.id),
      );
      expect(plan.setup.goals.filter((one) => one.nice).map((one) => one.title)).toEqual([
        'Legal check',
      ]);
    }
    expect(request).not.toHaveBeenCalled();
  });

  it('is drafted only when the session has no plan at all', async () => {
    expect(hasOwnPlan(setup([], {}))).toBe(false);
    expect(hasOwnPlan(setup([goal('budget', 'Budget')], {}))).toBe(true);
  });

  it('is the confirmed one, with the open items of earlier calls, and no request', async () => {
    const request = vi.fn();
    const plan = await planForCall(
      session(
        setup([goal('budget', 'Budget')], {
          plan: {
            talkingPoints: [],
            keyTerms: [],
            confirmed: true,
            edits: { added: 0, removed: [], changed: [] },
          },
        }),
      ),
      { ...deps, request },
    );
    expect(plan.drafting).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
    expect(plan.setup.goals.map((one) => one.title)).toEqual(['Budget', 'Legal check']);
  });

  it('is the playbook at once, and the drafted one when it is ready', async () => {
    const request = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        data: { plan: reply({ goal: 'Agree on a paid pilot' }), usage: {} as never, ms: 1 },
      }),
    );
    const plan = await planForCall(session(setup([], {})), { ...deps, request });
    expect(plan.setup.plan).toMatchObject({ confirmed: false });
    expect(plan.setup.goals.length).toBeGreaterThan(3);
    const made = await plan.drafting!;
    expect(made.failed).toBeNull();
    expect(made.setup).toMatchObject({
      goal: 'Agree on a paid pilot',
      plan: { draftedAt: 5, confirmed: false },
      playbook: { mode: 'lead' },
    });
  });

  it('stays the playbook when the planner cannot be reached', async () => {
    const plan = await planForCall(session(setup([], {})), {
      ...deps,
      request: () => Promise.resolve({ ok: false as const, code: 'retry_later' as const }),
    });
    const made = await plan.drafting!;
    expect(made.failed).toBe('retry_later');
    expect(made.setup.goals).toEqual(plan.setup.goals);
  });
});

describe('the learning signals', () => {
  it('are counts by playbook goal, or by where a goal came from, never words', () => {
    const plan = setup(
      [
        goal('budget', 'Budget'),
        goal('doc-pilot-price-18000', 'Pilot price', { source: { kind: 'document' } }),
        goal('need', 'Need', { source: { kind: 'user' } }),
      ],
      {
        plan: {
          talkingPoints: [],
          keyTerms: [],
          confirmed: true,
          edits: { added: 2, removed: ['timeline', 'doc-secret-words'], changed: ['need'] },
        },
      },
    );
    const state = {
      ...emptyCompassState('c', plan.goals),
      log: [
        { text: 'A?', goalId: 'budget', status: 'shown' as const, at: 1 },
        { text: 'B?', goalId: 'doc-pilot-price-18000', status: 'used' as const, at: 2 },
      ],
    };
    const signals = callSignals(
      plan,
      state,
      new Map([
        ['budget|skip', 2],
        ['doc-pilot-price-18000|used', 1],
        ['need|tick', 1],
      ]),
    );
    expect(signals).toEqual(
      expect.arrayContaining([
        { goal: 'budget', kind: 'skip', count: 2 },
        { goal: 'budget', kind: 'ignored', count: 1 },
        { goal: '(document)', kind: 'used', count: 1 },
        { goal: 'need', kind: 'tick', count: 1 },
        { goal: 'need', kind: 'plan-changed', count: 1 },
        { goal: 'timeline', kind: 'plan-removed', count: 1 },
        { goal: '(document)', kind: 'plan-removed', count: 1 },
        { goal: '(user)', kind: 'plan-added', count: 2 },
      ]),
    );
    expect(JSON.stringify(signals)).not.toMatch(/secret|18000|Pilot/);
    // A plan an earlier call already used: its edits do not count again.
    expect(
      callSignals(plan, state, new Map(), false).some((one) => one.kind.startsWith('plan-')),
    ).toBe(false);
    expect(removedGoal('own-anything')).toBe('(suggested)');
    expect(signalsRequest(plan, signals).playbook).toBe('built-in:sales');
    expect(signalsRequest({ ...plan, templateId: 'personal:1' }, []).playbook).toBe('personal');
  });
});
