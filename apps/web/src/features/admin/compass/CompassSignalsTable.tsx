/**
 * File: apps/web/src/features/admin/compass/CompassSignalsTable.tsx
 * Purpose: Admin → Compass's learning signals (ADR-0173): per playbook and goal, how often people edited the plan,
 *          ticked or unticked by hand, skipped a suggestion, used one or let it pass, so admins can tune the
 *          playbooks. Counts only, never text.
 * Used by: ./CompassAdminPage.tsx
 * Depends on: ./types.ts, @kite/shared
 * Architecture: docs/decisions/ADR-0173-compass-v2-fixes.md
 */
import {
  BUILT_IN_COMPASS_TEMPLATES,
  COMPASS_SIGNAL_KINDS,
  type CompassSignalKind,
  type CompassTemplate,
} from '@kite/shared';
import type { CompassSignalView } from './types';

/** Props for CompassSignalsTable. */
export interface CompassSignalsTableProps {
  /** The counters, or null until migration 0013 has run. */
  rows: readonly CompassSignalView[] | null;
  /** The company's playbooks and templates (their names and goals). */
  templates: readonly CompassTemplate[];
}

/** The columns' headings. */
const HEADINGS: Readonly<Record<CompassSignalKind, string>> = {
  'plan-added': 'Added',
  'plan-removed': 'Removed',
  'plan-changed': 'Changed',
  tick: 'Ticked',
  untick: 'Unticked',
  skip: 'Skipped',
  used: 'Used',
  ignored: 'Not used',
};

/** Goals that are not a playbook's own. */
const OTHERS: Readonly<Record<string, string>> = {
  '(document)': 'From documents',
  '(last-call)': 'From the last call',
  '(suggested)': 'Suggested',
  '(user)': "People's own goals",
  '(new)': 'Found in calls',
};

/**
 * The learning signals.
 *
 * @param props See CompassSignalsTableProps.
 * @returns The section.
 * Rendered by: CompassAdminPage.tsx
 */
export function CompassSignalsTable({ rows, templates }: CompassSignalsTableProps) {
  const known = [...BUILT_IN_COMPASS_TEMPLATES, ...templates];
  const grouped = new Map<string, Map<string, number>>();
  for (const row of rows ?? []) {
    const key = `${row.playbook}|${row.goal}`;
    const counts = grouped.get(key) ?? new Map<string, number>();
    counts.set(row.kind, row.count);
    grouped.set(key, counts);
  }
  return (
    <section aria-label="Learning signals" className="flex flex-col gap-3">
      <h2 className="text-[18px] font-semibold text-ui-heading">Learning signals</h2>
      <p className="text-helper text-ui-muted">
        What people do with each playbook goal and its suggestions. Counts only: no text is kept.
      </p>
      {rows === null ? (
        <p className="text-[13px] text-ui-muted">
          Counted once migration 0013 has run (docs/deploy/compass-migration.md).
        </p>
      ) : grouped.size === 0 ? (
        <p className="text-[13px] text-ui-muted">Nothing yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-card border border-ui-border bg-ui-surface shadow-card">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-ui-border bg-ui-band text-ui-muted">
              <tr>
                <th className="px-4 py-3 font-semibold">Playbook</th>
                <th className="px-4 py-3 font-semibold">Goal</th>
                {COMPASS_SIGNAL_KINDS.map((kind) => (
                  <th key={kind} className="px-3 py-3 text-right font-semibold">
                    {HEADINGS[kind]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-ui-border">
              {[...grouped].map(([key, counts]) => {
                const at = key.indexOf('|');
                const playbook = known.find((one) => one.id === key.slice(0, at));
                const goal = key.slice(at + 1);
                return (
                  <tr key={key} className="tabular-nums text-ui-text">
                    <td className="px-4 py-2">
                      {playbook?.name ?? (key.startsWith('personal') ? 'Own templates' : 'Removed')}
                    </td>
                    <td className="px-4 py-2">
                      {OTHERS[goal] ??
                        playbook?.goals.find((one) => one.id === goal)?.title ??
                        goal}
                    </td>
                    {COMPASS_SIGNAL_KINDS.map((kind) => (
                      <td key={kind} className="px-3 py-2 text-right">
                        {counts.get(kind) ?? 0}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
