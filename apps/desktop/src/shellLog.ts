/**
 * File: apps/desktop/src/shellLog.ts
 * Purpose: The desktop app's own small log file (desktop Mac 1.8.4 / Windows 1.7.7, ADR-0149, F7 of the
 *          live-reliability investigation): what the shell does that the page cannot see, so a call that went wrong
 *          can be read afterwards: the app's start (version, system), the call's keys turned on and off (which were
 *          taken by another app, and which came free later), the call window navigating or reloading, a window's page
 *          crashing or hanging, the computer sleeping, waking, locking and unlocking, and quitting. One line per event:
 *          the time, the event's name and its fields as JSON. Codes, counts, accelerators and times only: never words,
 *          addresses, names or ids of people, sessions or calls. The file stays under MAX_LOG_BYTES (the older half
 *          goes to shell.1.log). The tray's "Show log file" opens its folder.
 * Used by: src/main.ts (createShellLog at start; events), src/hotkeys.ts (through installHotkeys' log), src/tray.ts
 *          ("Show log file")
 * Depends on: node:fs, node:path
 * Architecture: docs/decisions/ADR-0149-desktop-key-retry-and-shell-log.md
 */
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';

/** The log file's largest size before it is turned over, bytes (about 1 MB: weeks of calls). */
export const MAX_LOG_BYTES = 1_000_000;

/** The log file's name, in the app's logs folder. */
export const LOG_FILE_NAME = 'shell.log';

/** A field of a log event: a number, a short code or a flag (never words). */
export type ShellLogField = number | string | boolean | null;

/** The shell's log. */
export interface ShellLog {
  /**
   * Writes one event. Never throws: a log that cannot be written must not affect the app.
   *
   * @param event  The event's name ('hotkeys-on', 'suspend', 'render-gone', …).
   * @param fields Numbers, codes and flags only.
   */
  log(event: string, fields?: Record<string, ShellLogField>): void;
  /** The log file's path. */
  readonly file: string;
}

/** What createShellLog() needs (node:fs in the app; fakes in tests). */
export interface ShellLogDeps {
  /** Appends text to a file, creating it. */
  append: (file: string, text: string) => void;
  /** A file's size in bytes, or 0 when it does not exist. */
  size: (file: string) => number;
  /** Renames a file (replacing the target). */
  rename: (from: string, to: string) => void;
  /** Creates a folder and its parents. */
  mkdir: (dir: string) => void;
  /** The time, as an ISO string. */
  now: () => string;
}

/**
 * The real file system.
 *
 * @returns The dependencies.
 * Called from: createShellLog() (default argument)
 */
export function nodeShellLogDeps(): ShellLogDeps {
  return {
    append: (file, text) => appendFileSync(file, text, 'utf8'),
    size: (file) => {
      try {
        return statSync(file).size;
      } catch {
        return 0;
      }
    },
    rename: (from, to) => renameSync(from, to),
    mkdir: (dir) => mkdirSync(dir, { recursive: true }),
    now: () => new Date().toISOString(),
  };
}

/**
 * Creates the log in a folder.
 *
 * @param dir  The folder (app.getPath('logs') in the app).
 * @param deps The file system (tests pass a fake).
 * @param maxBytes The size at which the file is turned over (default MAX_LOG_BYTES).
 * @returns The log.
 * Called from: start() in main.ts; tests
 */
export function createShellLog(
  dir: string,
  deps: ShellLogDeps = nodeShellLogDeps(),
  maxBytes = MAX_LOG_BYTES,
): ShellLog {
  const file = path.join(dir, LOG_FILE_NAME);
  let ready = false;
  return {
    file,
    log(event, fields = {}) {
      try {
        if (!ready) {
          deps.mkdir(dir);
          ready = true;
        }
        // Turned over when full: the newest events are always in shell.log, the ones before in shell.1.log.
        if (deps.size(file) >= maxBytes) deps.rename(file, path.join(dir, 'shell.1.log'));
        deps.append(file, `${deps.now()} ${event} ${JSON.stringify(fields)}\n`);
      } catch {
        // A full disk or a locked file: the app goes on without its log.
      }
    },
  };
}
