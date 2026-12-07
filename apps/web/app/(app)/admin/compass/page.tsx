/**
 * File: apps/web/app/(app)/admin/compass/page.tsx
 * Purpose: The /admin/compass route (ADR-0167): Compass's status, company instructions, company templates and
 *          usage. Kept thin: loads the data (admins only) and passes it, with the server actions, to the feature
 *          UI. Never passes the key or the allowed list's values.
 * Used by: Next.js App Router (admins only, see ../layout.tsx)
 * Depends on: src/server/guard.ts, src/server/compass/{access,coach,company,env,usage}.ts,
 *             src/server/compass/{prices,signals}.ts, src/features/admin/compass/CompassAdminPage.tsx, ./actions.ts, src/ui/PageShell.tsx
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 */
import { CompassAdminPage } from '@/features/admin/compass/CompassAdminPage';
import { compassAllowedSummary } from '@/server/compass/access';
import { coachTableReady, listCoachInstructionVersions } from '@/server/compass/coach';
import { compassTablesReady, listCompanyTemplates } from '@/server/compass/company';
import { getCompassEnv } from '@/server/compass/env';
import { isPriced } from '@/server/compass/prices';
import { signalReport } from '@/server/compass/signals';
import { compassUsageReport } from '@/server/compass/usage';
import { requireAdmin } from '@/server/guard';
import { PageShell } from '@/ui/PageShell';
import { archiveTemplateAction, saveInstructionsAction, saveTemplateAction } from './actions';

/** Next.js route setting: always show what is in force now, never a cached page. */
export const dynamic = 'force-dynamic';

/**
 * Admin Compass page.
 *
 * @returns The page.
 */
export default async function AdminCompassPage() {
  // The layout already checked; cached per request.
  await requireAdmin();
  // ADR-0182: the instruction shown and saved here is the coach's own (migration 0014), not the company's.
  const [tablesReady, coachReady, versions, templates, usage, signals] = await Promise.all([
    compassTablesReady(),
    coachTableReady(),
    listCoachInstructionVersions(),
    listCompanyTemplates(),
    compassUsageReport(7),
    signalReport(),
  ]);
  const { modelLive, modelResults } = getCompassEnv();
  return (
    <PageShell title="Compass" width="lg">
      <CompassAdminPage
        data={{
          tablesReady,
          coachReady,
          status: {
            ...compassAllowedSummary(),
            modelLive,
            modelResults,
            unpriced: [...new Set([modelLive, modelResults])].filter((model) => !isPriced(model)),
          },
          versions,
          templates,
          usage,
          signals,
        }}
        actions={{
          saveInstructions: saveInstructionsAction,
          saveTemplate: saveTemplateAction,
          archiveTemplate: archiveTemplateAction,
        }}
      />
    </PageShell>
  );
}
