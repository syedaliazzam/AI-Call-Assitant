/**
 * File: apps/web/src/features/admin/compass/CompanyTemplates.tsx
 * Purpose: Admin → Compass's playbooks and templates (ADR-0167, ADR-0169): one playbook per meeting type (the built-in
 *          one, or the company's version of it), extra templates, an editor for a new one or the next version of one,
 *          and Remove / Reset to built-in (off the lists; nothing is deleted).
 * Used by: ./CompassAdminPage.tsx
 * Depends on: src/features/compass/templates/TemplateEditor.tsx, ./types.ts, src/ui/Button.tsx, @kite/shared
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 */
'use client';

import { useState } from 'react';
import {
  BUILT_IN_COMPASS_TEMPLATES,
  MEETING_TYPE_LABELS,
  type CompassTemplate,
} from '@kite/shared';
import { TemplateEditor } from '@/features/compass/templates/TemplateEditor';
import { Button } from '@/ui/Button';
import type { CompassAdminActions } from './types';

/** Props for CompanyTemplates. */
export interface CompanyTemplatesProps {
  /** The company's templates. */
  templates: readonly CompassTemplate[];
  /** True until migration 0012 has run. */
  readOnly: boolean;
  /** Saves a template. */
  onSave: CompassAdminActions['saveTemplate'];
  /** Takes a template off the lists. */
  onArchive: CompassAdminActions['archiveTemplate'];
}

/** What the editor holds: the template to start from, and the id it is saved under (absent for a new one). */
interface Editing {
  /** Where the editor starts; null for an empty new one. */
  from: CompassTemplate | null;
  /** The company template's id, when it is the next version of one. */
  id?: string;
}

/**
 * The templates section.
 *
 * @param props See CompanyTemplatesProps.
 * @returns The list or the editor.
 * Rendered by: CompassAdminPage.tsx
 */
export function CompanyTemplates({
  templates,
  readOnly,
  onSave,
  onArchive,
}: CompanyTemplatesProps) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [error, setError] = useState<string | null>(null);

  /**
   * Takes a template off the lists.
   *
   * @param id The template.
   */
  async function archive(id: string) {
    const result = await onArchive(id);
    setError(result.ok ? null : result.error);
  }

  return (
    <section
      aria-label="Playbooks and templates"
      className="flex flex-col gap-4 rounded-card border border-ui-border bg-ui-surface p-6"
    >
      <h2 className="text-[18px] font-semibold text-ui-heading">Playbooks and templates</h2>
      <p className="text-helper text-ui-muted">
        One playbook per meeting type; edit it, or reset it to the built-in one. Extra templates can
        be chosen in a session. A saved change is a new version; sessions already set up keep
        theirs.
      </p>
      {error && (
        <p role="alert" className="text-helper text-ui-danger">
          {error}
        </p>
      )}
      {editing ? (
        <TemplateEditor
          key={editing.id ?? editing.from?.id ?? 'new'}
          template={editing.from}
          onCancel={() => setEditing(null)}
          onSave={async (contents) => {
            const result = await onSave({ ...contents, ...(editing.id ? { id: editing.id } : {}) });
            if (!result.ok) return result.error;
            setEditing(null);
            return null;
          }}
        />
      ) : (
        <>
          <ul className="flex flex-col gap-2">
            {[
              ...BUILT_IN_COMPASS_TEMPLATES.map(
                (one) =>
                  templates.find(
                    (other) => other.forType && other.meetingType === one.meetingType,
                  ) ?? one,
              ),
              ...templates.filter((one) => !one.forType),
            ].map((template) => {
              const company = template.scope === 'company';
              const playbook = !company || template.forType === true;
              return (
                <li
                  key={template.id}
                  className="flex flex-wrap items-center gap-3 rounded-control border border-ui-border px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-label text-ui-heading">{template.name}</p>
                    <p className="text-helper text-ui-muted">
                      {MEETING_TYPE_LABELS[template.meetingType]}, {template.mode},{' '}
                      {template.goals.length} goals,{' '}
                      {company ? `version ${template.version}` : 'built-in'}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={readOnly}
                    onClick={() =>
                      setEditing({
                        // An edited built-in playbook is saved as the company's for that meeting type.
                        from: playbook ? { ...template, forType: true } : template,
                        ...(company ? { id: template.id } : {}),
                      })
                    }
                  >
                    Edit
                  </Button>
                  {company && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={readOnly}
                      onClick={() => void archive(template.id)}
                    >
                      {playbook ? 'Reset to built-in' : 'Remove'}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <div>
            <Button
              variant="secondary"
              disabled={readOnly}
              onClick={() => setEditing({ from: null })}
            >
              Add a template
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
