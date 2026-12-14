/**
 * File: apps/web/app/(app)/admin/usage/page.tsx
 * Purpose: The /admin/usage route (v1.0.2, ADR-0036): the daily limit, the deeper model's switch
 *          (v1.2.0) and each person's AI requests today and over the last 7 days (with how many went to
 *          Groq). ADR-0121: Groq's switch (ADR-0095) is no longer shown: Groq is hidden and its switch stays off. ADR-0099: the Gemini switch and counts too (ADR-0163: OpenAI's are gone). Counts only,
 *          never text. ADR-0188: the web search switch for live answers (default on). Kept thin: loads the
 *          data and passes it, with the server action, to the feature UI.
 * Used by: Next.js App Router (admins only, see ../layout.tsx)
 * Depends on: src/server/guard.ts, src/server/usage.ts, src/features/admin (UsageTable,
 *             DailyLimitForm), ./actions.ts, src/server/freshFacts.ts (FRESH_DAILY_SEARCHES, ADR-0188)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §5 (Admin); ADR-0036
 */
import { DailyLimitForm } from '@/features/admin/DailyLimitForm';
import { DeepModelSwitch } from '@/features/admin/DeepModelSwitch';
import { UsageTable } from '@/features/admin/UsageTable';
import { requireAdmin } from '@/server/guard';
import { getGeminiEnv } from '@/server/env';
import { FRESH_DAILY_SEARCHES } from '@/server/freshFacts';
import { getDeepModelEnabled, getProviderSwitch, getWebSearchEnabled } from '@/server/modelAccess';
import { DEFAULT_DAILY_LIMIT, getDailyLimit, usageReport } from '@/server/usage';
import { LinkButton } from '@/ui/LinkButton';
import { PageShell } from '@/ui/PageShell';
import {
  setDailyLimitAction,
  setDeepModelAction,
  setGeminiModelAction,
  setWebSearchAction,
} from './actions';

/**
 * ADR-0099: the hint under the Gemini switch.
 *
 * @param name       The provider's name, as shown.
 * @param keyName    Its key's variable name.
 * @param configured Whether the server has the key (never the key itself).
 * @returns The hint.
 * Called from: AdminUsagePage
 */
function providerHint(name: string, keyName: string, configured: boolean): string {
  return configured
    ? `Only for the accounts in KITE_ANSWER_MODELS_USERS. Live answers, voice questions and screenshots; an answer ${name} cannot start within 4 s is answered by Claude Haiku 5.5. Off: sessions set to it answer with Claude Haiku 5.5. Changes apply within a minute.`
    : `${keyName} is not set on the server, so ${name} is off whatever this says. Sessions set to it answer with Claude Haiku 5.5.`;
}

/** Next.js route setting: always show today's counts, never a cached page. */
export const dynamic = 'force-dynamic';

/**
 * Admin usage page.
 *
 * @returns The limit form and the usage table.
 */
export default async function AdminUsagePage() {
  // The layout already checked; cached per request.
  await requireAdmin();
  const [limit, rows, deepModel, gemini, webSearch] = await Promise.all([
    getDailyLimit(),
    usageReport(7),
    getDeepModelEnabled(),
    getProviderSwitch('gemini'),
    getWebSearchEnabled(),
  ]);
  return (
    <PageShell
      title="Usage"
      width="lg"
      description="AI requests per person: today and the last 7 days (UTC), with how many went to Groq and Gemini. Counts only."
      actions={
        <LinkButton href="/admin/users" variant="secondary">
          Users
        </LinkButton>
      }
    >
      <DailyLimitForm
        limit={limit}
        defaultLimit={DEFAULT_DAILY_LIMIT}
        action={setDailyLimitAction}
      />
      <DeepModelSwitch enabled={deepModel} action={setDeepModelAction} />
      {/* ADR-0121: no Groq switch: Groq is hidden from every model list, and its switch stays off. */}
      {/* ADR-0099: one switch per provider. */}
      <DeepModelSwitch
        enabled={gemini}
        action={setGeminiModelAction}
        label="Allow Gemini models in sessions"
        hint={providerHint('Gemini', 'GEMINI_API_KEY', getGeminiEnv() !== null)}
      />
      {/* ADR-0188: web search for live answers, on for everyone unless an admin turns it off. */}
      <DeepModelSwitch
        enabled={webSearch}
        action={setWebSearchAction}
        label="Web search for live answers"
        hint={`A question about the latest things (releases, news, who holds a role now, prices) is looked up on the web first, with only the question sentence, and the answer says when it checked. Up to ${FRESH_DAILY_SEARCHES} searches a person a day, not counted in the daily limit; about 1 cent each. Web search must also be on in Claude Console → Capabilities. Changes apply within a minute.`}
      />
      <UsageTable rows={rows} limit={limit} />
    </PageShell>
  );
}
