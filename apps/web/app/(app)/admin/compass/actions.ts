/**
 * File: apps/web/app/(app)/admin/compass/actions.ts
 * Purpose: Server actions behind Admin → Compass (ADR-0167): save the coach instruction as a new version (ADR-0182),
 *          save a company template (a new one, or the next version), and take one off the lists. Each checks the
 *          caller is an admin (layouts do not protect actions; src/server/compass/company.ts checks again) and
 *          returns why it failed, never throws to the UI.
 * Used by: app/(app)/admin/compass/page.tsx (passed to CompassAdminPage)
 * Depends on: src/server/guard.ts, src/server/compass/{coach,company}.ts, zod, @kite/shared (limits)
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 */
'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { COMPASS_LIMITS } from '@kite/shared';
import type { CompassActionResult } from '@/features/admin/compass/types';
import { saveCoachInstruction } from '@/server/compass/coach';
import {
  archiveCompanyTemplate,
  companyTemplateInput,
  saveCompanyTemplate,
} from '@/server/compass/company';
import { requireAdmin } from '@/server/guard';

/** The page these actions change; refreshed after a change. */
const PAGE_PATH = '/admin/compass';

/** The coach instruction and its note from the browser (ADR-0182: its own, longer limit). */
const instructionsSchema = z.object({
  text: z.string().max(COMPASS_LIMITS.coachInstruction),
  note: z.string().max(400),
});

/**
 * Turns a thrown error into the message to show; logs a code only (never text or ids).
 *
 * @param action Which action failed (logged).
 * @param error  What was thrown.
 * @returns The result to return.
 * Called from: every action below
 */
function failure(action: string, error: unknown): CompassActionResult {
  const code = error instanceof Error ? error.message : 'unknown';
  if (code === 'TABLES_MISSING') {
    return { ok: false, error: 'Run migration 0012 first: docs/deploy/compass-migration.md.' };
  }
  if (code === 'NOT_FOUND') return { ok: false, error: 'That template no longer exists.' };
  if (code === 'INVALID' || code === 'TOO_LONG') {
    return { ok: false, error: 'Some of the text is too long or missing.' };
  }
  console.error('admin action failed', {
    action,
    reason: code === 'FORBIDDEN' ? code : error instanceof Error ? error.name : 'unknown',
  });
  return { ok: false, error: 'Something went wrong. Please try again.' };
}

/**
 * Saves the Compass coach instruction (ADR-0182: its own table; the old company instructions are left alone).
 *
 * @param text The instruction (not blank).
 * @param note A short note, or ''.
 * @returns Whether it was saved, or why not.
 * Called from: CompanyInstructions.tsx
 */
export async function saveInstructionsAction(
  text: string,
  note: string,
): Promise<CompassActionResult> {
  const session = await requireAdmin();
  const parsed = instructionsSchema.safeParse({ text, note });
  if (!parsed.success) return failure('compass-instructions', new Error('TOO_LONG'));
  try {
    await saveCoachInstruction(session.user, parsed.data.text, parsed.data.note);
  } catch (error) {
    if (error instanceof Error && error.message === 'TABLES_MISSING') {
      return {
        ok: false,
        error: 'Run migration 0014 first (pnpm --filter web db:migrate --prod).',
      };
    }
    if (error instanceof Error && error.message === 'INVALID') {
      return { ok: false, error: 'The instruction cannot be empty. Use Reset to default instead.' };
    }
    return failure('compass-instructions', error);
  }
  revalidatePath(PAGE_PATH);
  return { ok: true };
}

/**
 * Saves a company template.
 *
 * @param input The template (checked here).
 * @returns Whether it was saved, or why not.
 * Called from: CompanyTemplates.tsx
 */
export async function saveTemplateAction(input: unknown): Promise<CompassActionResult> {
  const session = await requireAdmin();
  const parsed = companyTemplateInput.safeParse(input);
  if (!parsed.success) return failure('compass-template', new Error('INVALID'));
  try {
    await saveCompanyTemplate(session.user, parsed.data);
  } catch (error) {
    return failure('compass-template', error);
  }
  revalidatePath(PAGE_PATH);
  return { ok: true };
}

/**
 * Takes a company template off the lists.
 *
 * @param id The template.
 * @returns Whether it was done, or why not.
 * Called from: CompanyTemplates.tsx
 */
export async function archiveTemplateAction(id: string): Promise<CompassActionResult> {
  const session = await requireAdmin();
  try {
    await archiveCompanyTemplate(session.user, String(id));
  } catch (error) {
    return failure('compass-archive', error);
  }
  revalidatePath(PAGE_PATH);
  return { ok: true };
}
