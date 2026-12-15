/**
 * Tests liveSpeakersFor() in apps/web/src/server/liveSpeakers.ts (KITE_LIVE_SPEAKERS, 15 Dec 2026): unset or empty
 * means nobody; `*` means every account; otherwise the list's account ids or emails, in any case and with spaces,
 * name the accounts that get speaker labels. All ids and emails are invented.
 */
import { describe, expect, it } from 'vitest';
import { liveSpeakersFor } from '@/server/liveSpeakers';

/** An invented account. */
const USER = { id: 'Acc_123', email: 'Sam@Example.com' };

describe('liveSpeakersFor', () => {
  it('is off for everyone when the variable is unset or empty', () => {
    expect(liveSpeakersFor(USER, {})).toBe(false);
    expect(liveSpeakersFor(USER, { KITE_LIVE_SPEAKERS: '' })).toBe(false);
    expect(liveSpeakersFor(USER, { KITE_LIVE_SPEAKERS: ' , ' })).toBe(false);
  });

  it('is on for every account with *', () => {
    expect(liveSpeakersFor(USER, { KITE_LIVE_SPEAKERS: '*' })).toBe(true);
    expect(liveSpeakersFor(USER, { KITE_LIVE_SPEAKERS: 'other, *' })).toBe(true);
  });

  it('matches the account id or the email, in any case', () => {
    expect(liveSpeakersFor(USER, { KITE_LIVE_SPEAKERS: 'acc_123' })).toBe(true);
    expect(liveSpeakersFor(USER, { KITE_LIVE_SPEAKERS: 'x, sam@example.com ' })).toBe(true);
    expect(liveSpeakersFor(USER, { KITE_LIVE_SPEAKERS: 'acc_1234,someone@example.com' })).toBe(
      false,
    );
  });
});
