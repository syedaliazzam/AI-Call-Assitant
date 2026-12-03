/**
 * Tests for apps/web/src/core/storage/savedAnswers.ts (ADR-0178), on an in-memory IndexedDB (fake-indexeddb):
 * the default "Slide N" names; adding an answer once (saving it again updates its text, keeping name and place);
 * the list's ceiling; replacing a saved text only when saved; rename (trimmed, capped, empty ignored); moving
 * earlier and later (ends stay); delete; and changeSavedAnswers() writing the list on the stored session without
 * undoing another change to it, then readSavedAnswers() reading it back (as after a reconnect). All text is invented.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  changeSavedAnswers,
  MAX_SAVED_ANSWERS,
  MAX_SAVED_NAME,
  MAX_SAVED_TEXT,
  nextSlideName,
  readSavedAnswers,
  withMoved,
  withoutSaved,
  withRenamed,
  withSaved,
  withText,
} from '@/core/storage/savedAnswers';
import { createSession, getSession, updateSession } from '@/core/storage/sessions';
import type { SavedAnswer } from '@/core/storage/types';
import { resetDb, sessionInput } from './helpers';

beforeEach(resetDb);

/**
 * A list of invented saved answers.
 *
 * @param ids Their answer ids, in order.
 * @returns The list, named Slide 1, Slide 2, …
 */
function listOf(...ids: string[]): SavedAnswer[] {
  return ids.map((answerId, index) => ({
    answerId,
    name: `Slide ${index + 1}`,
    text: `Invented answer ${answerId}.`,
    savedAt: 1_000 + index,
  }));
}

describe('saved answer list changes', () => {
  it('names a new answer "Slide N", never repeating a number after a delete', () => {
    expect(nextSlideName([])).toBe('Slide 1');
    expect(nextSlideName(listOf('a', 'b'))).toBe('Slide 3');
    // Slide 1 deleted: the next is still Slide 3, not a second Slide 2.
    expect(nextSlideName(withoutSaved(listOf('a', 'b'), 'a'))).toBe('Slide 3');
    // A renamed slide does not count; the list's length still does.
    expect(nextSlideName([{ ...listOf('a')[0]!, name: 'Pricing' }])).toBe('Slide 2');
  });

  it('adds an answer once; saving it again updates its text and keeps its name and place', () => {
    const first = withSaved([], 'a', 'First text.', 5);
    expect(first).toEqual([{ answerId: 'a', name: 'Slide 1', text: 'First text.', savedAt: 5 }]);
    const both = withSaved(first, 'b', 'Other.', 6);
    const again = withSaved(both, 'a', 'Edited text.', 7);
    expect(again.map((item) => [item.answerId, item.name, item.text, item.savedAt])).toEqual([
      ['a', 'Slide 1', 'Edited text.', 5],
      ['b', 'Slide 2', 'Other.', 6],
    ]);
    expect(withSaved([], 'c', 'x'.repeat(MAX_SAVED_TEXT + 10), 1)[0]!.text).toHaveLength(
      MAX_SAVED_TEXT,
    );
  });

  it('adds nothing past the ceiling, but still updates a saved one', () => {
    const full = listOf(...Array.from({ length: MAX_SAVED_ANSWERS }, (_, index) => `a${index}`));
    expect(withSaved(full, 'new', 'More.', 1)).toHaveLength(MAX_SAVED_ANSWERS);
    expect(withSaved(full, 'a0', 'Changed.', 1)[0]!.text).toBe('Changed.');
  });

  it('replaces a text only when the answer is saved (Restore original)', () => {
    expect(withText(listOf('a'), 'a', 'Generated.')[0]!.text).toBe('Generated.');
    expect(withText(listOf('a'), 'zzz', 'Generated.')).toEqual(listOf('a'));
  });

  it('renames with a trimmed, capped name, and ignores an empty one', () => {
    expect(withRenamed(listOf('a'), 'a', '  Pricing  ')[0]!.name).toBe('Pricing');
    expect(withRenamed(listOf('a'), 'a', 'n'.repeat(200))[0]!.name).toHaveLength(MAX_SAVED_NAME);
    expect(withRenamed(listOf('a'), 'a', '   ')[0]!.name).toBe('Slide 1');
  });

  it('moves one place earlier or later; at either end it stays', () => {
    const ids = (list: SavedAnswer[]) => list.map((item) => item.answerId);
    expect(ids(withMoved(listOf('a', 'b', 'c'), 'b', -1))).toEqual(['b', 'a', 'c']);
    expect(ids(withMoved(listOf('a', 'b', 'c'), 'b', 1))).toEqual(['a', 'c', 'b']);
    expect(ids(withMoved(listOf('a', 'b', 'c'), 'a', -1))).toEqual(['a', 'b', 'c']);
    expect(ids(withMoved(listOf('a', 'b', 'c'), 'c', 1))).toEqual(['a', 'b', 'c']);
    expect(ids(withMoved(listOf('a', 'b'), 'zzz', 1))).toEqual(['a', 'b']);
  });

  it('deletes one saved answer', () => {
    expect(withoutSaved(listOf('a', 'b'), 'a').map((item) => item.answerId)).toEqual(['b']);
  });
});

describe('saved answers on the session', () => {
  it('stores the list on the session and reads it back (as after a reconnect)', async () => {
    const session = await createSession(sessionInput());
    expect(await readSavedAnswers(session.id)).toEqual([]);
    await changeSavedAnswers(session.id, (list) => withSaved(list, 'a', 'Saved text.', 9));
    await changeSavedAnswers(session.id, (list) => withRenamed(list, 'a', 'Pricing'));
    expect(await readSavedAnswers(session.id)).toEqual([
      { answerId: 'a', name: 'Pricing', text: 'Saved text.', savedAt: 9 },
    ]);
  });

  it('keeps another change made to the session', async () => {
    const session = await createSession(sessionInput());
    await updateSession(session.id, { contactName: 'Invented Person' });
    const stored = await changeSavedAnswers(session.id, (list) => withSaved(list, 'a', 'T.', 1));
    expect(stored).toHaveLength(1);
    const after = await getSession(session.id);
    expect(after?.contactName).toBe('Invented Person');
    expect(after?.savedAnswers).toHaveLength(1);
  });

  it('throws SESSION_NOT_FOUND for an unknown session, and reads [] for it', async () => {
    await expect(changeSavedAnswers('missing', (list) => [...list])).rejects.toThrow(
      'SESSION_NOT_FOUND',
    );
    expect(await readSavedAnswers('missing')).toEqual([]);
  });
});
