/**
 * File: apps/web/src/features/admin/compass/CompassAdminPage.tsx
 * Purpose: Admin → Compass (ADR-0167): whether Compass is on and for whom (read only: set in Vercel), the company's
 *          instructions (versions), its playbooks and templates, the learning signals, and Compass use per day and
 *          account. Read only, with a notice, until migration 0012 has run.
 * Used by: app/(app)/admin/compass/page.tsx
 * Depends on: ./CompanyInstructions.tsx, ./CompanyTemplates.tsx, ./CompassSignalsTable.tsx,
 *             ./CompassUsageTable.tsx, ./types.ts
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 */
'use client';

import { CompanyInstructions } from './CompanyInstructions';
import { COMPASS_MANUAL_MIGRATION } from '@kite/shared';
import { CompanyTemplates } from './CompanyTemplates';
import { CompassSignalsTable } from './CompassSignalsTable';
import { CompassUsageTable } from './CompassUsageTable';
import type { CompassAdminActions, CompassAdminData, CompassStatusView } from './types';

/** Who may use Compass, in words, by mode. */
const WHO = {
  admins: 'Admins only.',
  'admins+list': 'Admins, and the accounts listed in KITE_COMPASS_USERS',
  everyone: 'Every account (KITE_COMPASS_USERS is *).',
} as const;

/**
 * The status in words.
 *
 * @param status See CompassStatusView.
 * @returns One line.
 * Called from: CompassAdminPage; tests
 */
export function statusLine(status: CompassStatusView): string {
  if (!status.enabled) return 'Off: KITE_COMPASS_ENABLED is not set to true.';
  if (!status.ready)
    return 'On, but unavailable: the OpenAI key is missing or the provider is unknown.';
  return 'On.';
}

/**
 * The page's content.
 *
 * @param props.data    What to show.
 * @param props.actions The server actions.
 * @returns The sections.
 * Rendered by: app/(app)/admin/compass/page.tsx
 */
export function CompassAdminPage({
  data,
  actions,
}: {
  /** What to show. */
  data: CompassAdminData;
  /** The server actions. */
  actions: CompassAdminActions;
}) {
  const { status } = data;
  if (COMPASS_MANUAL_MIGRATION) {
    return (
      <CompanyInstructions
        versions={data.versions}
        readOnly={!data.tablesReady}
        onSave={actions.saveInstructions}
      />
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {!data.tablesReady && (
        <p
          role="alert"
          className="rounded-control border border-ui-warning bg-ui-warning-bg px-4 py-3 text-[14px] text-ui-text"
        >
          Run migration 0012 first: docs/deploy/compass-migration.md. Until then Compass works with
          its built-in templates and no company instructions, and nothing here can be changed.
        </p>
      )}

      <section
        aria-label="Status"
        className="rounded-card border border-ui-border bg-ui-surface p-6"
      >
        <h2 className="mb-3 text-[18px] font-semibold text-ui-heading">Status</h2>
        <dl className="grid gap-x-6 gap-y-2 text-[14px] sm:grid-cols-[10rem_1fr]">
          <dt className="text-ui-muted">Kill switch</dt>
          <dd className="text-ui-text">{statusLine(status)}</dd>
          <dt className="text-ui-muted">Who may use it</dt>
          <dd className="text-ui-text">
            {WHO[status.mode]}
            {status.mode === 'admins+list' && ` (${status.listed}).`}
          </dd>
          <dt className="text-ui-muted">Models</dt>
          <dd className="text-ui-text">
            {status.modelLive} in the call, {status.modelResults} after it
          </dd>
        </dl>
        <p className="mt-3 text-helper text-ui-muted">
          Set with the KITE_COMPASS_* variables in Vercel; a change needs a new deployment.
        </p>
      </section>

      <CompanyInstructions
        versions={data.versions}
        readOnly={!data.tablesReady}
        onSave={actions.saveInstructions}
      />
      <CompanyTemplates
        templates={data.templates}
        readOnly={!data.tablesReady}
        onSave={actions.saveTemplate}
        onArchive={actions.archiveTemplate}
      />
      <CompassSignalsTable rows={data.signals} templates={data.templates} />
      <CompassUsageTable rows={data.usage} unpriced={status.unpriced} />
    </div>
  );
}
