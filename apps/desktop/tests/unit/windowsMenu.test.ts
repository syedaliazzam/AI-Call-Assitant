/**
 * Tests for apps/desktop/src/windowsMenu.ts (ADR-0198): the Windows application menu is Electron's default one without
 * a zoom item, by role or by shortcut; its other items are all still there.
 */
import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it } from 'vitest';
import { windowsMenuTemplate } from '../../src/windowsMenu';

/**
 * Every item of a menu template, submenus included.
 *
 * @param items The template.
 * @returns The items.
 */
function every(items: readonly MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return items.flatMap((item) => [
    item,
    ...(Array.isArray(item.submenu) ? every(item.submenu) : []),
  ]);
}

describe('windowsMenuTemplate', () => {
  const items = every(windowsMenuTemplate());
  const roles = items.map((item) => item.role?.toLowerCase());

  it('has no zoom: no zoom role, no role that brings one, no zoom shortcut', () => {
    for (const role of ['resetzoom', 'zoomin', 'zoomout', 'viewmenu', 'zoom', 'windowmenu']) {
      expect(roles).not.toContain(role);
    }
    for (const item of items) expect(item.accelerator).toBeUndefined();
  });

  it('keeps every other item of Electron’s default menu', () => {
    expect(roles).toEqual(
      expect.arrayContaining([
        'filemenu',
        'editmenu',
        'reload',
        'forcereload',
        'toggledevtools',
        'togglefullscreen',
        'minimize',
        'close',
        'help',
      ]),
    );
  });
});
