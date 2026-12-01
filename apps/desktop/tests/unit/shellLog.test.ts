/**
 * Tests for apps/desktop/src/shellLog.ts (ADR-0149): one line per event (time, name, JSON fields) in shell.log, the
 * folder made once, the file turned over to shell.1.log when full, and a write that fails never throwing.
 */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createShellLog, LOG_FILE_NAME, type ShellLogDeps } from '../../src/shellLog';

/**
 * A fake file system in memory.
 *
 * @returns The dependencies and the files.
 */
function memoryFs() {
  const files = new Map<string, string>();
  const made: string[] = [];
  const deps: ShellLogDeps = {
    append: (file, text) => files.set(file, (files.get(file) ?? '') + text),
    size: (file) => (files.get(file) ?? '').length,
    rename: (from, to) => {
      files.set(to, files.get(from) ?? '');
      files.delete(from);
    },
    mkdir: (dir) => made.push(dir),
    now: () => '2026-12-01T10:00:00.000Z',
  };
  return { deps, files, made };
}

describe('createShellLog', () => {
  it('writes one line per event with its fields, making the folder once', () => {
    const { deps, files, made } = memoryFs();
    const log = createShellLog('/logs', deps);
    log.log('hotkeys-on', { held: 24, taken: '' });
    log.log('suspend', { callActive: true });
    expect(log.file).toBe(path.join('/logs', LOG_FILE_NAME));
    expect(files.get(log.file)).toBe(
      '2026-12-01T10:00:00.000Z hotkeys-on {"held":24,"taken":""}\n' +
        '2026-12-01T10:00:00.000Z suspend {"callActive":true}\n',
    );
    expect(made).toEqual(['/logs']);
  });

  it('turns the file over when it is full: the newest lines stay in shell.log', () => {
    const { deps, files } = memoryFs();
    const log = createShellLog('/logs', deps, 40);
    log.log('start', { version: '1.8.4' });
    log.log('quit', {});
    const older = path.join('/logs', 'shell.1.log');
    expect(files.get(older)).toContain('start');
    expect(files.get(log.file)).toContain('quit');
    expect(files.get(log.file)).not.toContain('start');
  });

  it('never throws when the disk refuses the write', () => {
    const { deps } = memoryFs();
    const log = createShellLog('/logs', {
      ...deps,
      append: () => {
        throw new Error('disk full');
      },
    });
    expect(() => log.log('start', {})).not.toThrow();
  });
});
