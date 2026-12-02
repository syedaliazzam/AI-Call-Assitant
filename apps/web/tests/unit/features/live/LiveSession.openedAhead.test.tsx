/**
 * Tests for apps/web/src/features/live/LiveSession.tsx (ADR-0160): a live page the desktop app opened ahead of Connect
 * (?prepare=1) does nothing that costs money (no prompt-cache warm-up, no documents summary) until the Connect click,
 * and follows every change to the session until then; after it, only what a running call follows. A page opened the
 * usual way warms at once. Storage and the server are fakes; all content is invented.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session, StoredDocument } from '@/core/storage/types';

/** Fakes shared with the mocked modules. */
const h = vi.hoisted(() => ({
  warm: vi.fn(async () => undefined),
  summary: vi.fn(async () => undefined),
  shown: [] as { instructions: string }[],
  onStart: null as (() => void) | null,
  waiting: false,
  onChange: null as ((session: unknown, documents: unknown[]) => void) | null,
}));

vi.mock('@/core/answer/warm', () => ({ warmSession: h.warm }));
vi.mock('@/core/documents/summary', () => ({ ensureDocumentsSummary: h.summary }));
vi.mock('@/core/lessons/active', () => ({ loadActiveLessons: async () => [] }));
vi.mock('@/core/live/callStart', () => ({
  callStartWaiting: () => h.waiting,
  watchCallStart: (_id: string, _type: string, onStart: () => void) => {
    h.onStart = onStart;
    return () => undefined;
  },
}));
vi.mock('@/core/storage/documents', () => ({
  listDocuments: async () => [],
  watchSessionDocuments: (
    _id: string,
    onChange: (session: Session | null, documents: StoredDocument[]) => void,
  ) => {
    h.onChange = onChange as typeof h.onChange;
    return () => undefined;
  },
}));
vi.mock('@/core/storage/sessions', () => ({ getSession: async () => SESSION }));
vi.mock('@/core/storage/utterances', () => ({ listUtterances: async () => [] }));
vi.mock('@/core/stt/sessionHotwords', () => ({
  buildHotwords: () => [],
  buildKeyterms: () => [],
  withExtraKeyterms: (terms: readonly string[]) => terms,
  hotwordsText: () => '',
}));
vi.mock('@/platform', () => ({ getPlatform: () => ({ supportsLiveCalls: () => true }) }));
vi.mock('@/features/live/LivePage', () => ({
  /**
   * A stand-in that notes the session it was given.
   *
   * @param props The session.
   * @returns Nothing to show.
   */
  LivePage: (props: {
    /** The session the page was given. */
    session: Pick<Session, 'instructions'>;
  }) => {
    h.shown.push(props.session);
    return null;
  },
}));

/** An invented session. */
const SESSION = {
  id: 'session-1',
  type: 'interview',
  company: 'Quillstone Analytics',
  instructions: 'First.',
} as unknown as Session;

const { LiveSession } = await import('@/features/live/LiveSession');

let root: Root;

/**
 * Opens the page at an address.
 *
 * @param query The address's query.
 */
async function open(query: string): Promise<void> {
  window.history.replaceState(null, '', `/live/session-1${query}`);
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<LiveSession sessionId="session-1" cloudStt />));
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.warm.mockClear();
  h.summary.mockClear();
  h.shown.length = 0;
  h.onStart = null;
  h.onChange = null;
  h.waiting = false;
});

afterEach(async () => {
  await act(async () => root.unmount());
});

describe('LiveSession opened ahead of Connect (ADR-0160)', () => {
  it('waits for the Connect click before anything that costs money', async () => {
    await open('?prepare=1');
    expect(h.shown.length).toBeGreaterThan(0);
    expect(h.warm).not.toHaveBeenCalled();
    expect(h.summary).not.toHaveBeenCalled();
    await act(async () => h.onStart!());
    expect(h.warm).toHaveBeenCalledTimes(1);
    expect(h.summary).toHaveBeenCalledTimes(1);
  });

  it('a click made while the page was loading counts', async () => {
    h.waiting = true;
    await open('?prepare=1');
    expect(h.warm).toHaveBeenCalledTimes(1);
  });

  it('follows every change to the session until the click, and not after', async () => {
    await open('?prepare=1');
    await act(async () => h.onChange!({ ...SESSION, instructions: 'Second.' }, []));
    expect(h.shown.at(-1)!.instructions).toBe('Second.');
    await act(async () => h.onStart!());
    await act(async () => h.onChange!({ ...SESSION, instructions: 'Third.' }, []));
    expect(h.shown.at(-1)!.instructions).toBe('Second.');
  });

  it('a page opened the usual way warms at once', async () => {
    await open('');
    expect(h.warm).toHaveBeenCalledTimes(1);
    expect(h.onStart).toBeNull();
  });
});
