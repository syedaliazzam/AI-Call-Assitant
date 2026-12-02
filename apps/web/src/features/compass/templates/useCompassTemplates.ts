/**
 * File: apps/web/src/features/compass/templates/useCompassTemplates.ts
 * Purpose: Every Compass template this account can start from (ADR-0167): the built-in ones at once, then the
 *          company's (from the server) and the account's own (from this device).
 * Used by: src/features/compass/setup/PlanStep.tsx, src/features/settings/CompassSetting.tsx
 * Depends on: src/core/compass/client.ts, src/core/storage/compass.ts, @kite/shared
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 */
'use client';

import { useCallback, useEffect, useState } from 'react';
import { BUILT_IN_COMPASS_TEMPLATES, type CompassTemplate } from '@kite/shared';
import { fetchCompanyTemplates } from '@/core/compass/client';
import { listCompassTemplates } from '@/core/storage/compass';
import type { StoredCompassTemplate } from '@/core/storage/types';

/** What useCompassTemplates() gives. */
export interface CompassTemplateList {
  /** Every template: built-in, company, then the account's own. */
  templates: CompassTemplate[];
  /** True once the company's were asked for (an answer, or none). */
  ready: boolean;
  /** The account's own ones. */
  personal: StoredCompassTemplate[];
  /** Reads the account's own ones again (after a save or a delete). */
  reload: () => void;
}

/**
 * The templates.
 *
 * @returns See CompassTemplateList.
 * Called from: PlanStep.tsx, CompassSetting.tsx
 */
export function useCompassTemplates(): CompassTemplateList {
  const [company, setCompany] = useState<CompassTemplate[]>([]);
  const [ready, setReady] = useState(false);
  const [personal, setPersonal] = useState<StoredCompassTemplate[]>([]);

  useEffect(() => {
    let cancelled = false;
    void fetchCompanyTemplates().then((list) => {
      if (cancelled) return;
      setCompany(list);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const reload = useCallback(() => {
    // Storage that cannot be opened shows no own templates; the others still work.
    listCompassTemplates()
      .then(setPersonal)
      .catch(() => undefined);
  }, []);
  useEffect(reload, [reload]);

  // A company playbook for a whole meeting type takes the built-in one's place.
  const replaced = new Set(company.filter((one) => one.forType).map((one) => one.meetingType));
  return {
    templates: [
      ...BUILT_IN_COMPASS_TEMPLATES.filter((one) => !replaced.has(one.meetingType)),
      ...company,
      ...personal,
    ],
    ready,
    personal,
    reload,
  };
}
