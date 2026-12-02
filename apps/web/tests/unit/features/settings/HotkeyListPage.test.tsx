/**
 * Tests the rendered Settings → Hotkeys list in apps/web/src/features/settings/HotkeyList.tsx (ADR-0139): one real
 * heading per group, in order, each followed by a list of rows; each row has its icon (hidden from screen readers),
 * its name, its one-line description and its keys as separate key-cap chips, which screen readers skip in favour of
 * words ("Control, Enter" / "Command, Enter"); the note that hotkeys work only during a call; the Mac / Windows
 * switch. The server render shows the Windows set (the computer is known only after hydration); the Mac chips are
 * rendered through KeyChips with the Mac's set. Clicking the switch is covered in tests/e2e-prod (Node has no DOM).
 */
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/platform', () => ({
  getPlatform: () => ({
    kind: 'browser',
    hotkeyModifier: () => 'Ctrl+',
    recording: null,
    checkHotkeys: () => Promise.resolve(null),
  }),
  isMacComputer: () => false,
}));
const { HotkeyList, KeyChips } = await import('@/features/settings/HotkeyList');

/**
 * The text of the HTML, without tags.
 *
 * @param html The markup.
 * @returns Its text.
 */
const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

describe('Settings → Hotkeys, rendered (ADR-0139)', () => {
  const html = renderToString(<HotkeyList />);

  it('has a heading per group, in order, each labelling its section and followed by a list', () => {
    const headings = [...html.matchAll(/<h3 id="([^"]+)"[^>]*>([^<]+)<\/h3>/g)];
    expect(headings.map((match) => match[2])).toEqual([
      'Answers',
      'Chat',
      'Overlay &amp; window',
      'Screenshots',
      'Click-through',
      'Transcript',
      'Recording',
    ]);
    for (const [, id] of headings) {
      expect(html).toMatch(new RegExp(`<section aria-labelledby="${id}"[^>]*>`));
      expect(html).toMatch(new RegExp(`id="${id}"[^>]*>[^<]+</h3><ul role="list"`));
    }
  });

  it('shows each row’s icon, name, description and where it works', () => {
    const answer = /<li data-hotkey-row="answer"[\s\S]*?<\/li>/.exec(html)![0];
    expect(answer).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(textOf(answer)).toContain('Answer');
    expect(textOf(answer)).toContain('On a call, their newest question; on your own, your own.');
    expect(textOf(answer)).toContain('· Paramount AI in front');
    const showHide = /<li data-hotkey-row="show-hide"[\s\S]*?<\/li>/.exec(html)![0];
    expect(textOf(showHide)).toContain('Desktop app only');
  });

  it('draws the keys as separate chips that screen readers skip, and says them in words', () => {
    const answer = /<li data-hotkey-row="answer"[\s\S]*?<\/li>/.exec(html)![0];
    expect(answer).toContain('<span class="sr-only">Control, Enter</span>');
    expect([...answer.matchAll(/<kbd data-key-chip="([^"]+)"/g)].map((match) => match[1])).toEqual([
      'Ctrl',
      '↵',
    ]);
    expect(answer).toMatch(/<span aria-hidden="true"[^>]*><kbd/);
    const prevNext = /<li data-hotkey-row="prev-next"[\s\S]*?<\/li>/.exec(html)![0];
    expect(prevNext).toContain(
      '<span class="sr-only">Control, Alt, Left arrow or Control, Alt, Right arrow</span>',
    );
    expect(prevNext.match(/<kbd /g)).toHaveLength(6);
    // ADR-0162: a default kept on purpose says so plainly; none warns.
    expect(answer).toContain('data-meeting-clash="kept"');
    expect(html).not.toContain('data-meeting-clash="warning"');
    // The moved ones are marked, with what they were (ADR-0174: previous / next and move; ADR-0162: the other two).
    expect(textOf(prevNext)).toContain('Changed Was Ctrl+Alt+, / .');
    const move = /<li data-hotkey-row="move"[\s\S]*?<\/li>/.exec(html)![0];
    expect(textOf(move)).toContain('Changed Was Ctrl+Alt+Home / End / PgUp / PgDn');
    expect(html.match(/data-changed/g)).toHaveLength(4);
    // ADR-0174: a note on the two rows only.
    expect(textOf(prevNext)).toContain('Some graphics drivers rotate the screen');
    expect(textOf(move)).toContain('Ctrl+Shift + arrows select text in other apps.');
    expect(html.match(/data-hotkey-note/g)).toHaveLength(2);
  });

  it('says the keys work only during a call, and keeps the Mac / Windows switch', () => {
    expect(textOf(html)).toContain('Hotkeys work only during a call.');
    expect(textOf(html)).toContain('Open Ask AI is the one exception');
    expect(html).toContain('data-key-set="windows"');
    expect(textOf(html)).toContain('Keys for');
    expect(textOf(html)).toMatch(/Mac.*Windows/);
  });

  it('draws the Mac’s chips with ⌘ and says “Command”', () => {
    const mac = renderToString(<KeyChips keys="Command+Shift+Arrows" mac />);
    expect(mac).toContain('<span class="sr-only">Command, Shift, arrow keys</span>');
    expect([...mac.matchAll(/<kbd data-key-chip="([^"]+)"/g)].map((match) => match[1])).toEqual([
      '⌘',
      '⇧',
      'Arrows',
    ]);
    expect(textOf(mac)).toContain('← → ↑ ↓');
    const zoom = renderToString(<KeyChips keys="Command+= / - / 0" mac />);
    expect(zoom).toContain('Command, Equals or Command, Minus or Command, 0');
    const older = renderToString(<KeyChips keys="Control+Enter" mac />);
    expect(older).toContain('Control, Enter');
    expect(older).toContain('data-key-chip="⌃"');
  });
});
