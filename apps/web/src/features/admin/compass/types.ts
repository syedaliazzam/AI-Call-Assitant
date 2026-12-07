/**
 * File: apps/web/src/features/admin/compass/types.ts
 * Purpose: The shapes Admin → Compass passes between its page, its server actions and its parts (ADR-0167). Plain
 *          copies of the server's types, so no client file imports server code.
 * Used by: app/(app)/admin/compass/{page,actions}.ts(x), the components beside this file
 * Depends on: @kite/shared (types)
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 */
import type { CompassTemplate } from '@kite/shared';

/** What a server action answers. */
export type CompassActionResult =
  | {
      /** Done. */
      ok: true;
    }
  | {
      /** Not done. */
      ok: false;
      /** Why, for the admin. */
      error: string;
    };

/** Who may use Compass now (set in Vercel; the key and the list's values never reach the page). */
export interface CompassStatusView {
  /** KITE_COMPASS_ENABLED. */
  enabled: boolean;
  /** The provider is known and its key is set. */
  ready: boolean;
  /** Admins only, admins and listed accounts, or every account. */
  mode: 'admins' | 'admins+list' | 'everyone';
  /** How many accounts are listed. */
  listed: number;
  /** The model of the live runs. */
  modelLive: string;
  /** The model of the results. */
  modelResults: string;
  /** Models whose price the estimate does not know (they count as $0). */
  unpriced: string[];
}

/** One version of the company's instructions. */
export interface InstructionsVersionView {
  /** Its id. */
  id: string;
  /** The text. */
  text: string;
  /** The admin's note, or null. */
  note: string | null;
  /** The author's name, or null when that account is gone. */
  authorName: string | null;
  /** When it was saved (ISO 8601). */
  createdAt: string;
}

/** One account's Compass use on one day. */
export interface CompassUsageRowView {
  /** 'YYYY-MM-DD' (UTC). */
  day: string;
  /** The account's name. */
  name: string;
  /** Its email. */
  email: string;
  /** Live runs. */
  liveRuns: number;
  /** Plans, digests and results. */
  otherRuns: number;
  /** Input tokens, cached ones left out. */
  inputTokens: number;
  /** Cached input tokens. */
  cachedTokens: number;
  /** Output tokens. */
  outputTokens: number;
  /** Estimated cost, dollars. */
  dollars: number;
}

/** One learning-signal counter (ADR-0173). */
export interface CompassSignalView {
  /** The playbook: 'built-in:<type>', 'company:<id>' or 'personal'. */
  playbook: string;
  /** The goal's id, or where it came from in brackets. */
  goal: string;
  /** What happened (COMPASS_SIGNAL_KINDS). */
  kind: string;
  /** How often. */
  count: number;
}

/** The page's server actions. */
export interface CompassAdminActions {
  /** Saves the coach instruction (ADR-0182). */
  saveInstructions: (text: string, note: string) => Promise<CompassActionResult>;
  /** Saves a company template. */
  saveTemplate: (input: unknown) => Promise<CompassActionResult>;
  /** Takes a company template off the lists. */
  archiveTemplate: (id: string) => Promise<CompassActionResult>;
}

/** Everything the page shows. */
export interface CompassAdminData {
  /** False until migration 0012 has run: everything is then read only. */
  tablesReady: boolean;
  /** ADR-0182: false until migration 0014 has run: the coach instruction is then read only (the default is used). */
  coachReady: boolean;
  /** Who may use Compass. */
  status: CompassStatusView;
  /** ADR-0182: the coach instruction's versions, newest (in force) first. */
  versions: InstructionsVersionView[];
  /** The company's templates. */
  templates: CompassTemplate[];
  /** Use per day and account, or null when the table cannot be read. */
  usage: CompassUsageRowView[] | null;
  /** The learning signals, or null until migration 0013 has run. */
  signals: CompassSignalView[] | null;
}
