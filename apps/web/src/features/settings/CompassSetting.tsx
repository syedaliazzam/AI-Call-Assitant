/**
 * File: apps/web/src/features/settings/CompassSetting.tsx
 * Purpose: Settings → Compass (ADR-0167): "Turn Compass on automatically for" each kind of meeting (all off by
 *          default), and the account's own templates (edit, delete, add).
 * Used by: src/features/settings/Settings.tsx (only for accounts that may use Compass)
 * Depends on: src/core/storage (compass.ts, compassPrefs.ts), src/features/compass/templates, src/ui (Button,
 *             Dialog, Toggle), @kite/shared
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 */
'use client';

import { useState, useSyncExternalStore } from 'react';
import { MEETING_TYPE_LABELS, MEETING_TYPES, type MeetingType } from '@kite/shared';
import { deleteCompassTemplate, saveCompassTemplate } from '@/core/storage/compass';
import { getCompassAuto, setCompassAuto } from '@/core/storage/compassPrefs';
import type { StoredCompassTemplate } from '@/core/storage/types';
import { TemplateEditor } from '@/features/compass/templates/TemplateEditor';
import { useCompassTemplates } from '@/features/compass/templates/useCompassTemplates';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { Toggle } from '@/ui/Toggle';

/**
 * The setting never changes from outside this page, so nothing needs to be subscribed to.
 *
 * @returns An unsubscribe function that does nothing.
 * Called from: CompassSetting (useSyncExternalStore)
 */
const subscribeNever = () => () => undefined;

/**
 * The stored choice as text, so the snapshot is stable.
 *
 * @returns The kinds that are on, comma-separated.
 * Called from: CompassSetting (useSyncExternalStore)
 */
const autoText = () => getCompassAuto().join(',');

/**
 * The Compass settings.
 *
 * @returns The switches and the templates.
 * Rendered by: Settings.tsx
 */
export function CompassSetting() {
  const stored = useSyncExternalStore(subscribeNever, autoText, () => '');
  const [choice, setChoice] = useState<MeetingType[] | null>(null);
  const on = choice ?? stored.split(',');
  const { personal, reload } = useCompassTemplates();
  // The template open in the editor: a stored one, 'new', or null for none.
  const [editing, setEditing] = useState<StoredCompassTemplate | 'new' | null>(null);
  const [deleting, setDeleting] = useState<StoredCompassTemplate | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Deletes the template asked about. */
  async function remove() {
    if (!deleting) return;
    try {
      await deleteCompassTemplate(deleting.id);
      reload();
    } catch {
      setError('The template could not be deleted on this computer.');
    }
    setDeleting(null);
  }

  return (
    <div className="flex flex-col gap-6">
      <section aria-label="Turn Compass on automatically" className="flex flex-col gap-3">
        <h3 className="text-label text-ui-heading">Turn Compass on automatically for</h3>
        <p className="text-helper text-ui-muted">
          New sessions of these kinds start with Compass on; each session can turn it off. Existing
          sessions keep theirs. Saved on this computer.
        </p>
        {MEETING_TYPES.map((type) => (
          <Toggle
            key={type}
            label={MEETING_TYPE_LABELS[type]}
            checked={on.includes(type)}
            onChange={(next) => setChoice(setCompassAuto(type, next))}
          />
        ))}
      </section>

      <section aria-label="My Compass templates" className="flex flex-col gap-3">
        <h3 className="text-label text-ui-heading">My Compass templates</h3>
        {error && (
          <p role="alert" className="text-helper text-ui-danger">
            {error}
          </p>
        )}
        {editing ? (
          <TemplateEditor
            key={editing === 'new' ? 'new' : editing.id}
            template={editing === 'new' ? null : editing}
            onCancel={() => setEditing(null)}
            onSave={async (contents) => {
              try {
                await saveCompassTemplate({
                  ...contents,
                  id: editing === 'new' ? '' : editing.id,
                });
              } catch {
                return 'The template could not be saved on this computer.';
              }
              reload();
              setEditing(null);
              return null;
            }}
          />
        ) : (
          <>
            {personal.length === 0 ? (
              <p className="text-[13px] text-ui-muted">
                None yet. Save one from a session&apos;s Meeting goals step, or add one here.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {personal.map((template) => (
                  <li
                    key={template.id}
                    className="flex flex-wrap items-center gap-3 rounded-control border border-ui-border px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-label text-ui-heading">{template.name}</p>
                      <p className="text-helper text-ui-muted">
                        {MEETING_TYPE_LABELS[template.meetingType]}, {template.goals.length} goals
                      </p>
                    </div>
                    <Button variant="secondary" size="sm" onClick={() => setEditing(template)}>
                      Edit
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setDeleting(template)}>
                      Delete
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div>
              <Button variant="secondary" onClick={() => setEditing('new')}>
                Add a template
              </Button>
            </div>
          </>
        )}
      </section>

      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Delete this template?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void remove()}>
              Delete
            </Button>
          </>
        }
      >
        Sessions made from it keep their goals.
      </Dialog>
    </div>
  );
}
