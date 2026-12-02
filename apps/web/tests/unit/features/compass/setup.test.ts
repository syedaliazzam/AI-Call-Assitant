/**
 * Tests for packages/shared/src/compassTemplates.ts, apps/web/src/features/compass/setup/draft.ts and
 * apps/web/src/core/storage/compassPrefs.ts (ADR-0167): the built-in templates keep the limits and hold both kinds
 * of goal; the Meeting goals draft (templates, meeting type, drafted goals, add / edit / delete / move, documents,
 * what is saved); and "Turn Compass on automatically for" (all off by default). Invented content only.
 */
import {
  BUILT_IN_COMPASS_TEMPLATES,
  builtInTemplate,
  COMPASS_LIMITS,
  MEETING_TYPES,
  type CompassGoal,
} from '@kite/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCompassAuto, setCompassAuto } from '@/core/storage/compassPrefs';
import {
  addGoal,
  cleanGoals,
  compassDraftFromSetup,
  compassToSave,
  defaultMeetingType,
  documentsForDrafting,
  editGoal,
  emptyCompassDraft,
  goalsOfKind,
  moveGoal,
  plannedMinutesOf,
  removeGoal,
  templateFromDraft,
  withCompassDocument,
  withDraftedGoals,
  withMeetingType,
  withTemplate,
} from '@/features/compass/setup/draft';

/** Every known template in these tests. */
const TEMPLATES = BUILT_IN_COMPASS_TEMPLATES;

/**
 * An invented goal.
 *
 * @param id    Its id.
 * @param kind  Its kind.
 * @param label Its label (default the id).
 * @returns The goal.
 */
function goal(id: string, kind: CompassGoal['kind'], label = id): CompassGoal {
  return { id, kind, label, priority: 0 };
}

describe('built-in templates', () => {
  it('has one for each kind of meeting, with unique ids', () => {
    expect(TEMPLATES.map((template) => template.meetingType)).toEqual([...MEETING_TYPES]);
    expect(new Set(TEMPLATES.map((template) => template.id)).size).toBe(TEMPLATES.length);
    for (const type of MEETING_TYPES) expect(builtInTemplate(type).id).toBe(`built-in:${type}`);
  });

  it('keeps the limits, with 4 to 6 goals of both kinds', () => {
    for (const template of TEMPLATES) {
      expect(template.goals.length).toBeGreaterThanOrEqual(4);
      expect(template.goals.length).toBeLessThanOrEqual(6);
      expect(new Set(template.goals.map((one) => one.id)).size).toBe(template.goals.length);
      expect(template.goals.map((one) => one.kind)).toEqual(
        expect.arrayContaining(['learn', 'say']),
      );
      expect(template.playbook.length).toBeLessThanOrEqual(COMPASS_LIMITS.playbook);
      expect(template.goal.length).toBeLessThanOrEqual(COMPASS_LIMITS.goal);
      for (const one of template.goals) {
        expect(one.label.length).toBeLessThanOrEqual(COMPASS_LIMITS.label);
        expect(one.description!.length).toBeLessThanOrEqual(COMPASS_LIMITS.description);
        expect(one.signals!.length).toBeLessThanOrEqual(COMPASS_LIMITS.signals);
      }
    }
  });
});

describe('the draft', () => {
  it('starts off, from the built-in template of the session type', () => {
    const draft = emptyCompassDraft(defaultMeetingType('regular'));
    expect(draft.enabled).toBe(false);
    expect(draft.templateId).toBe('built-in:general');
    expect(defaultMeetingType('interview')).toBe('interview-candidate');
  });

  it('follows the meeting type while the goals are untouched, and keeps typed goals', () => {
    const start = emptyCompassDraft('general');
    expect(withMeetingType(start, 'sales', TEMPLATES, false).templateId).toBe('built-in:sales');
    const edited = { ...start, goals: editGoal(start.goals, 'purpose', { label: 'My own' }) };
    const moved = withMeetingType(edited, 'sales', TEMPLATES, false);
    expect(moved.meetingType).toBe('sales');
    expect(moved.goals).toEqual(edited.goals);
  });

  it("turns on by itself for a type chosen in Settings, until the user's own choice", () => {
    const start = emptyCompassDraft('general');
    expect(withMeetingType(start, 'sales', TEMPLATES, true).enabled).toBe(true);
    expect(
      withMeetingType({ ...start, switchedByUser: true }, 'sales', TEMPLATES, true).enabled,
    ).toBe(false);
  });

  it('adds, edits, deletes and moves goals within their list', () => {
    let goals = [goal('a', 'learn'), { ...goal('b', 'learn'), priority: 1 }, goal('s', 'say')];
    goals = addGoal(goals, 'learn', 'c');
    expect(goalsOfKind(goals, 'learn').map((one) => one.id)).toEqual(['a', 'b', 'c']);
    goals = moveGoal(goals, 'c', 0);
    expect(goalsOfKind(goals, 'learn').map((one) => [one.id, one.priority])).toEqual([
      ['c', 0],
      ['a', 1],
      ['b', 2],
    ]);
    goals = editGoal(goals, 'c', { label: 'Deadline', description: '' });
    expect(goals.find((one) => one.id === 'c')).not.toHaveProperty('description');
    goals = removeGoal(goals, 'a');
    expect(goalsOfKind(goals, 'learn').map((one) => one.priority)).toEqual([0, 1]);
    expect(goalsOfKind(goals, 'say')).toHaveLength(1);
    const full = Array.from({ length: COMPASS_LIMITS.goals }, (_, i) => goal(`g${i}`, 'learn'));
    expect(addGoal(full, 'say')).toHaveLength(COMPASS_LIMITS.goals);
  });

  it('takes drafted goals in place of untouched ones, else after the typed ones', () => {
    const start = emptyCompassDraft('general');
    const reply = {
      goal: 'Agree a pilot',
      goals: [goal('x', 'learn', 'Budget'), goal('y', 'say', 'Our offer')],
    };
    const taken = withDraftedGoals(start, reply, TEMPLATES);
    expect(taken.goal).toBe('Agree a pilot');
    expect(taken.goals.map((one) => one.label)).toEqual(['Budget', 'Our offer']);
    const typed = { ...start, goal: 'Mine', goals: [goal('x', 'learn', 'budget')] };
    const merged = withDraftedGoals(typed, reply, TEMPLATES);
    expect(merged.goal).toBe('Mine');
    expect(merged.goals.map((one) => one.label)).toEqual(['budget', 'Our offer']);
  });

  it('keeps Compass documents within the limits', () => {
    let draft = emptyCompassDraft('sales');
    const long = withCompassDocument(
      draft,
      { name: 'Long.txt', text: 'x'.repeat(COMPASS_LIMITS.documentChars + 1) },
      'k',
    );
    expect(long.ok).toBe(false);
    for (let i = 0; i < COMPASS_LIMITS.documents; i += 1) {
      const added = withCompassDocument(draft, { name: `D${i}.txt`, text: 'Brief' }, `k${i}`);
      if (added.ok) draft = added.draft;
    }
    expect(draft.documents).toHaveLength(COMPASS_LIMITS.documents);
    expect(withCompassDocument(draft, { name: 'More.txt', text: 'x' }, 'm').ok).toBe(false);
    expect(documentsForDrafting(draft.documents).length).toBeLessThanOrEqual(COMPASS_LIMITS.digest);
  });

  it('saves nothing while off on a session that never had Compass', () => {
    expect(compassToSave(emptyCompassDraft('sales'))).toBeNull();
  });

  it('saves the setup when on, and the switch-off of a stored one', () => {
    const draft = {
      ...emptyCompassDraft('sales'),
      enabled: true,
      plannedMinutes: '25',
      instructions: '  Short questions ',
      goals: [goal('a', 'learn', ' Budget '), goal('b', 'learn', '  ')],
    };
    const saved = compassToSave(draft)!;
    expect(saved.setup).toMatchObject({
      enabled: true,
      meetingType: 'sales',
      plannedMinutes: 25,
      instructions: 'Short questions',
      docIds: [],
    });
    expect(saved.setup.goals.map((one) => one.label)).toEqual(['Budget']);
    const stored = compassDraftFromSetup(saved.setup, []);
    expect(compassToSave({ ...stored, enabled: false })?.setup.enabled).toBe(false);
  });

  it('reads the planned length and cleans goals', () => {
    expect(plannedMinutesOf('30')).toBe(30);
    expect(plannedMinutesOf('2')).toBeUndefined();
    expect(plannedMinutesOf('abc')).toBeUndefined();
    expect(cleanGoals([goal('a', 'say', 'x'.repeat(400))])[0]!.label).toHaveLength(
      COMPASS_LIMITS.label,
    );
  });

  it('becomes a template that keeps its playbook', () => {
    const template = builtInTemplate('finance');
    const draft = withTemplate(emptyCompassDraft('general'), template);
    expect(templateFromDraft(draft, '  ', template)).toBeNull();
    expect(templateFromDraft(draft, 'My review', template)).toMatchObject({
      name: 'My review',
      meetingType: 'finance',
      playbook: template.playbook,
    });
  });
});

describe('turn Compass on automatically', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is off for every kind by default, and remembers a choice', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    });
    expect(getCompassAuto()).toEqual([]);
    expect(setCompassAuto('sales', true)).toEqual(['sales']);
    setCompassAuto('general', true);
    expect(getCompassAuto()).toEqual(['sales', 'general']);
    setCompassAuto('sales', false);
    setCompassAuto('general', false);
    expect(values.size).toBe(0);
  });

  it('reads as off when storage is blocked, without throwing', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
    });
    expect(getCompassAuto()).toEqual([]);
    expect(() => setCompassAuto('sales', true)).not.toThrow();
  });
});
