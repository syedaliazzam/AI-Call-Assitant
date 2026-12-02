/**
 * File: apps/web/src/features/admin/compass/CompassUsageTable.tsx
 * Purpose: Admin → Compass's usage table (ADR-0167): runs, tokens and estimated cost per day and account. Counts
 *          only, never text.
 * Used by: ./CompassAdminPage.tsx
 * Depends on: ./types.ts
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 */
import type { CompassUsageRowView } from './types';

/** Props for CompassUsageTable. */
export interface CompassUsageTableProps {
  /** The rows, newest day first, or null when the table cannot be read. */
  rows: readonly CompassUsageRowView[] | null;
  /** Models whose price is not known (they count as $0). */
  unpriced: readonly string[];
}

/** The columns' headings. */
const COLUMNS = [
  'Day (UTC)',
  'Account',
  'Live runs',
  'Other runs',
  'Input tokens',
  'Cached',
  'Output tokens',
  'Estimated cost',
] as const;

/**
 * The usage table.
 *
 * @param props See CompassUsageTableProps.
 * @returns The section.
 * Rendered by: CompassAdminPage.tsx
 */
export function CompassUsageTable({ rows, unpriced }: CompassUsageTableProps) {
  return (
    <section aria-label="Compass usage" className="flex flex-col gap-3">
      <h2 className="text-[18px] font-semibold text-ui-heading">Usage, last 7 days</h2>
      {rows === null ? (
        <p className="text-[13px] text-ui-muted">Counted once migration 0012 has run.</p>
      ) : (
        <div className="overflow-x-auto rounded-card border border-ui-border bg-ui-surface shadow-card">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-ui-border bg-ui-band text-ui-muted">
              <tr>
                {COLUMNS.map((column, index) => (
                  <th
                    key={column}
                    className={`px-4 py-3 font-semibold ${index > 1 ? 'text-right' : ''}`}
                  >
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-ui-border">
              {rows.length === 0 && (
                <tr>
                  <td colSpan={COLUMNS.length} className="px-4 py-3 text-ui-muted">
                    Compass has not been used in the last 7 days.
                  </td>
                </tr>
              )}
              {rows.map((row) => (
                <tr key={`${row.day}|${row.email}`} className="tabular-nums text-ui-text">
                  <td className="px-4 py-3">{row.day}</td>
                  <td className="px-4 py-3">
                    {row.name} <span className="text-ui-muted">{row.email}</span>
                  </td>
                  {[
                    row.liveRuns,
                    row.otherRuns,
                    row.inputTokens,
                    row.cachedTokens,
                    row.outputTokens,
                  ].map((count, index) => (
                    <td key={COLUMNS[index + 2]} className="px-4 py-3 text-right">
                      {count.toLocaleString('en-US')}
                    </td>
                  ))}
                  <td className="px-4 py-3 text-right">${row.dollars.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {unpriced.length > 0 && (
        <p className="text-helper text-ui-muted">
          The estimate leaves out {unpriced.join(', ')}: its price is not set in the app.
        </p>
      )}
    </section>
  );
}
