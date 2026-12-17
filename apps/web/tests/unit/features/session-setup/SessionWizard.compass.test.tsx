/**
 * Tests for apps/web/src/features/session-setup/SessionWizard.tsx with Compass (ADR-0167): an account that may not
 * use Compass sees two steps and saves a session with no Compass field; an allowed one gets the optional Meeting
 * goals step; Skip saves exactly the same session; turning it on saves the goals and puts the Compass documents in
 * their own store, never among the session's documents; editing turns it off again; the plan card is edited in place,
 * a goal dragged by its handle (3 Dec 2026 redesign). ADR-0199: with Compass on, the Goals field saves goals on the
 * session, they reach the side chat's request, and Edit shows them again. Runs the real wizard in
 * happy-dom on fake-indexeddb. All content is invented.
 *
 * @vitest-environment happy-dom
 */
import 'fake-indexeddb/auto';
import { COMPASS_MANUAL_MIGRATION, type CompassPlanRequest } from '@kite/shared';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildChatRequest } from '@/core/compass/chatRequest';
import { listCompassDocuments, saveCompassSetup } from '@/core/storage/compass';
import { listDocuments } from '@/core/storage/documents';
import { createSession, getSession, listSessions } from '@/core/storage/sessions';
import { emptyCompassDraft } from '@/features/compass/setup/draft';
import { resetDb, sessionInput } from '../../core/storage/helpers';

/** Whether the server lets this account use Compass, and where the wizard went. */
const fake = vi.hoisted(() => ({
  allowed: true,
  pushed: [] as string[],
  /** What the planner was asked. */
  plans: [] as CompassPlanRequest[],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: (path: string) => fake.pushed.push(path) }),
  usePathname: () => '/sessions/new',
}));
vi.mock('@/core/compass/client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchCompassAccess: async () => ({ allowed: fake.allowed, ready: fake.allowed }),
  fetchCompanyTemplates: async () => [],
  requestPlan: async (body: CompassPlanRequest) => {
    fake.plans.push(body);
    return { ok: false, code: 'retry_later' };
  },
}));

const { SessionWizard } = await import('@/features/session-setup/SessionWizard');

let root: Root | null = null;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await resetDb();
  fake.allowed = true;
  fake.pushed = [];
  fake.plans = [];
  localStorage.clear();
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 503 }));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

/**
 * Waits until a check passes (storage and effects settle in between).
 *
 * @param check Throws until it passes.
 * @returns When it passed.
 */
async function until(check: () => void | Promise<void>): Promise<void> {
  for (let tries = 0; ; tries += 1) {
    try {
      await check();
      return;
    } catch (error) {
      if (tries > 80) throw error;
      await act(async () => new Promise((resolve) => setTimeout(resolve, 25)));
    }
  }
}

/**
 * A button of the wizard.
 *
 * @param label Its words.
 * @returns The button.
 */
function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!found) throw new Error(`no button "${label}"`);
  return found;
}

/**
 * Presses a button.
 *
 * @param label Its words.
 */
async function press(label: string): Promise<void> {
  await act(async () => button(label).click());
}

/**
 * Types into the field with a label.
 *
 * @param label The label's start.
 * @param value The text.
 */
async function type(label: string, value: string): Promise<void> {
  const field = [...document.querySelectorAll('label')].find((one) =>
    one.textContent?.startsWith(label),
  );
  const input = document.getElementById(field?.htmlFor ?? '') as
    HTMLInputElement | HTMLTextAreaElement | null;
  if (!input) throw new Error(`no field "${label}"`);
  await act(async () => {
    const kind = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(kind.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/**
 * Renders the wizard, waits for it and fills in the required details.
 *
 * @param props The wizard's props.
 */
async function open(props: Parameters<typeof SessionWizard>[0]): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<SessionWizard {...props} />));
  await until(() => void button('Next'));
}

/** Fills in the company and the topic of a new session and goes to Preferences. */
async function toPreferences(): Promise<void> {
  await type('Company', 'Cedar Harbour');
  await type('Role', 'Lead engineer');
  await press('Next');
}

/**
 * Drags a goal of the plan card by its handle and drops it on another goal's row (happy-dom has no DataTransfer, so
 * the events carry a stand-in with what the card uses).
 *
 * @param id     The goal dragged.
 * @param target The goal it is dropped on.
 */
async function drag(id: string, target: string): Promise<void> {
  const event = (type: string) => {
    const one = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(one, 'dataTransfer', {
      value: { effectAllowed: '', setData: () => {}, setDragImage: () => {} },
    });
    return one;
  };
  const handle = document.querySelector(`[data-goal="${id}"] [data-drag]`)!;
  const row = document.querySelector(`[data-goal="${target}"]`)!;
  await act(async () => handle.dispatchEvent(event('dragstart')));
  await act(async () => row.dispatchEvent(event('dragover')));
  await act(async () => row.dispatchEvent(event('drop')));
  await act(async () => handle.dispatchEvent(event('dragend')));
}

if (!COMPASS_MANUAL_MIGRATION)
  describe('the Call plan step', () => {
    it('is not there for an account that may not use Compass', async () => {
      fake.allowed = false;
      await open({ mode: 'create' });
      await toPreferences();
      expect(document.body.textContent).not.toContain('Call plan');
      const create = [...document.querySelectorAll('button')].find((one) =>
        one.textContent?.startsWith('Create'),
      )!;
      await act(async () => create.click());
      await until(() => expect(fake.pushed).toEqual(['/']));
      expect((await listSessions())[0]).not.toHaveProperty('compass');
    });

    it('leaves the session exactly as today when it is skipped', async () => {
      await open({ mode: 'create' });
      await until(() => expect(document.body.textContent).toContain('Call plan'));
      await toPreferences();
      await press('Next');
      await press('Skip');
      await until(() => expect(fake.pushed).toEqual(['/']));
      expect((await listSessions())[0]).not.toHaveProperty('compass');
    });

    it('saves the goals when it is turned on', async () => {
      await open({ mode: 'create' });
      await until(() => expect(document.body.textContent).toContain('Call plan'));
      await toPreferences();
      await press('Next');
      const toggle = document.querySelector<HTMLButtonElement>('button[role="switch"]')!;
      await act(async () => toggle.click());
      // The plan is made by itself, once; the planner is not reachable here, so it is the playbook.
      await until(() => expect(document.body.textContent).toContain('Looks good'));
      expect(fake.plans).toHaveLength(1);
      expect(fake.plans[0]).toMatchObject({
        meetingType: 'interview-candidate',
        company: 'Cedar Harbour',
      });
      expect(document.body.textContent).toContain('this is the playbook alone');
      // The redesigned card (3 Dec 2026): the playbook's goals by section.
      expect(
        document.querySelector('[data-section="say"] [data-goal="relevant-work"]'),
      ).not.toBeNull();
      expect(
        document.querySelector('[data-section="learn"] [data-goal="next-steps"]'),
      ).not.toBeNull();
      await press('Looks good');
      const create = [...document.querySelectorAll('button')].find((one) =>
        one.textContent?.startsWith('Create'),
      )!;
      await act(async () => create.click());
      await until(() => expect(fake.pushed).toEqual(['/']));
      const session = (await listSessions())[0]!;
      expect(session.compass).toMatchObject({
        enabled: true,
        meetingType: 'interview-candidate',
        templateId: 'built-in:interview-candidate',
        plan: { confirmed: true, edits: { added: 0, removed: [], changed: [] } },
        playbook: { mode: 'calm' },
        plannedMinutes: 45,
      });
      expect(session.compass!.goals.length).toBeGreaterThan(3);
    });

    it('Edit adds, removes, changes and reorders goals, and the plan is then edited (ADR-0176)', async () => {
      await open({ mode: 'create' });
      await until(() => expect(document.body.textContent).toContain('Call plan'));
      await toPreferences();
      await press('Next');
      const toggle = document.querySelector<HTMLButtonElement>('button[role="switch"]')!;
      await act(async () => toggle.click());
      await until(() => expect(document.body.textContent).toContain('Looks good'));
      // ADR-0176: one screen: everything is edited on the card itself.
      const label = (name: string) =>
        document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
      await act(async () => label('Delete Why this role').click());
      // A drag inside "What we need to say": Proof for the top requirement goes above My most relevant project.
      await drag('top-requirement', 'relevant-work');
      await act(async () => label('Edit Title of My most relevant project').click());
      const title = document.querySelector<HTMLInputElement>(
        'input[aria-label="Title of My most relevant project"]',
      )!;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      await act(async () => {
        set.call(title, 'My payments project');
        title.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(document.body.textContent).toContain('My payments project');
      expect(document.querySelector('[aria-label="Plan state: Edited"]')).not.toBeNull();
      const create = [...document.querySelectorAll('button')].find((one) =>
        one.textContent?.startsWith('Create'),
      )!;
      await act(async () => create.click());
      await until(() => expect(fake.pushed).toEqual(['/']));
      const { compass } = (await listSessions())[0]!;
      expect(compass!.plan).toMatchObject({
        confirmed: false,
        state: 'edited',
        edits: { added: 0, removed: ['why-role'], changed: ['relevant-work'] },
      });
      expect(compass!.goals.map((one) => one.id)).not.toContain('why-role');
      // The changed line is the user's own now; the dragged one kept its kind and source.
      expect(compass!.goals.find((one) => one.id === 'relevant-work')!.source).toEqual({
        kind: 'user',
      });
      expect(compass!.goals.find((one) => one.id === 'top-requirement')).toMatchObject({
        kind: 'say',
        source: { kind: 'playbook' },
      });
      const order = compass!.goals.map((one) => one.id);
      expect(order.indexOf('top-requirement')).toBeLessThan(order.indexOf('relevant-work'));
    });

    it('asks "Replace my plan?" before another meeting type replaces a locked plan (ADR-0176)', async () => {
      await open({ mode: 'create' });
      await until(() => expect(document.body.textContent).toContain('Call plan'));
      await toPreferences();
      await press('Next');
      const toggle = document.querySelector<HTMLButtonElement>('button[role="switch"]')!;
      await act(async () => toggle.click());
      await until(() => expect(document.body.textContent).toContain('Looks good'));
      await press('Looks good');
      expect(fake.plans).toHaveLength(1);
      // happy-dom has no Popover API, which the list's window uses.
      const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
      proto.showPopover ??= () => undefined;
      proto.hidePopover ??= () => undefined;
      /**
       * Chooses a meeting type in the step's first list.
       *
       * @param label The type's name.
       */
      const choose = async (label: string) => {
        const list = document.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
        await act(async () => list.click());
        const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
          (one) => one.textContent?.trim() === label,
        )!;
        await act(async () => option.click());
      };
      await choose('Sales');
      expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
        'Replace my plan?',
      );
      await press('Keep my plan');
      // Nothing changed: the same plan, still locked, and no new draft.
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(document.body.textContent).toContain('My most relevant project');
      expect(fake.plans).toHaveLength(1);
      await choose('Sales');
      await press('Replace my plan');
      await until(() => expect(fake.plans).toHaveLength(2));
      expect(fake.plans[1]).toMatchObject({ meetingType: 'sales' });
    });

    it('turns a stored setup off from Edit, keeping it', async () => {
      const session = await createSession(sessionInput());
      const draft = emptyCompassDraft('sales');
      await saveCompassSetup(
        session.id,
        {
          enabled: true,
          meetingType: 'sales',
          goal: draft.goal,
          goals: draft.goals,
          docIds: [],
        },
        [],
        [{ name: 'Briefing.txt', text: 'Invented briefing.' }],
      );
      await open({ mode: 'edit', sessionId: session.id });
      await until(() => expect(document.body.textContent).toContain('Call plan'));
      await press('Next');
      await press('Next');
      expect(document.body.textContent).toContain('Changes apply from the next call.');
      // A setup from before version 2 holds the user's own goals: they are the plan, and no planner is asked.
      expect(fake.plans).toEqual([]);
      expect(document.body.textContent).toContain('Briefing.txt');
      await act(async () =>
        document.querySelector<HTMLButtonElement>('button[role="switch"]')!.click(),
      );
      await press('Save changes');
      await until(() => expect(fake.pushed).toEqual(['/']));
      const saved = (await getSession(session.id))!;
      expect(saved.compass?.enabled).toBe(false);
      expect(saved.compass?.docIds).toHaveLength(1);
      // The Compass document is in its own store, never among the session's documents.
      expect(await listDocuments(session.id)).toEqual([]);
      expect(await listCompassDocuments(session.id)).toMatchObject([{ name: 'Briefing.txt' }]);
    });
  });

if (COMPASS_MANUAL_MIGRATION) {
  describe('Compass migration', () => {
    it('does not render the retired Compass setup form', async () => {
      await open({ mode: 'create' });
      await until(() => expect(document.body.textContent).not.toContain('Call plan'));
      expect(document.body.textContent).not.toContain('Meeting goals');
    });

    it('the Goals field shows with Compass on, saves on the session and reaches the side chat', async () => {
      await open({ mode: 'create' });
      await toPreferences();
      const toggle = () =>
        document.querySelector<HTMLButtonElement>('[aria-label="Use Compass for this call"]')!;
      await until(() => expect(toggle()).not.toBeNull());
      expect(document.body.textContent).not.toContain('Goals (optional)');
      await act(async () => toggle().click());
      await type('Goals (optional)', 'Budget range\nWho signs off');
      const create = [...document.querySelectorAll('button')].find((one) =>
        one.textContent?.startsWith('Create'),
      )!;
      await act(async () => create.click());
      await until(() => expect(fake.pushed).toEqual(['/']));
      const session = (await listSessions())[0]!;
      const request = buildChatRequest({
        callId: 'c1',
        session,
        lines: [],
        callStartedAt: 0,
        history: [],
        question: 'Q?',
      });
      expect(request.brief.plan?.goals.map((goal) => goal.title)).toEqual([
        'Budget range',
        'Who signs off',
      ]);

      await act(async () => root?.unmount());
      document.body.innerHTML = '';
      await open({ mode: 'edit', sessionId: session.id });
      await press('Next');
      await until(() =>
        expect(document.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(
          'Budget range\nWho signs off',
        ),
      );
      await press('Save changes');
      await until(() => expect(fake.pushed).toHaveLength(2));
      expect((await getSession(session.id))?.compass).toEqual(session.compass);
    });
  });
}
