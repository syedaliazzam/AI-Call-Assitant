/**
 * File: apps/web/src/features/compass/templates/TemplateEditor.tsx
 * Purpose: Edits one Compass template (ADR-0167): its name, kind of meeting, goal, both goal lists, playbook and
 *          suggested length. Used for the account's own templates (Settings) and the company's (Admin); the owner
 *          decides where it is saved.
 * Used by: src/features/settings/CompassSetting.tsx, src/features/admin/compass/CompanyTemplates.tsx
 * Depends on: src/features/compass/setup (draft.ts, GoalsEditor.tsx), src/ui (Button, Input, Select, Textarea)
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 */
'use client';

import { useState } from 'react';
import {
  builtInTemplate,
  COMPASS_LIMITS,
  MEETING_TYPE_LABELS,
  MEETING_TYPES,
  type CompassTemplate,
  type MeetingType,
} from '@kite/shared';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { Select } from '@/ui/Select';
import { Textarea } from '@/ui/Textarea';
import { cleanGoals, plannedMinutesOf, type TemplateContents } from '../setup/draft';
import { GoalsEditor } from '../setup/GoalsEditor';

/** Props for TemplateEditor. */
export interface TemplateEditorProps {
  /** The template to edit; null for a new one (it starts from the General template). */
  template: CompassTemplate | null;
  /**
   * Saves the contents.
   *
   * @returns Why it was not saved, or null when it was.
   */
  onSave: (contents: TemplateContents) => Promise<string | null>;
  /** Closes the editor without saving. */
  onCancel: () => void;
}

/**
 * The editor.
 *
 * @param props See TemplateEditorProps.
 * @returns The form.
 * Rendered by: CompassSetting.tsx, CompanyTemplates.tsx
 */
export function TemplateEditor({ template, onSave, onCancel }: TemplateEditorProps) {
  const start = template ?? builtInTemplate('general');
  const [name, setName] = useState(template?.name ?? '');
  const [meetingType, setMeetingType] = useState<MeetingType>(start.meetingType);
  const [goal, setGoal] = useState(start.goal);
  const [goals, setGoals] = useState(start.goals);
  const [playbook, setPlaybook] = useState(start.playbook);
  const [minutes, setMinutes] = useState(
    start.plannedMinutes === undefined ? '' : String(start.plannedMinutes),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const badMinutes = minutes.trim() !== '' && plannedMinutesOf(minutes) === undefined;

  /** Saves what was typed. */
  async function save() {
    setSaving(true);
    setError(null);
    const planned = plannedMinutesOf(minutes);
    const problem = await onSave({
      name: name.trim(),
      meetingType,
      goal: goal.trim(),
      goals: cleanGoals(goals),
      playbook: playbook.trim(),
      ...(planned !== undefined ? { plannedMinutes: planned } : {}),
    });
    setSaving(false);
    if (problem) setError(problem);
  }

  return (
    <div className="flex flex-col gap-5">
      <Input
        label="Template name"
        maxLength={COMPASS_LIMITS.templateName}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <Select<MeetingType>
        label="Meeting type"
        options={MEETING_TYPES.map((value) => ({ value, label: MEETING_TYPE_LABELS[value] }))}
        value={meetingType}
        onChange={setMeetingType}
      />
      <Textarea
        label="Meeting goal"
        rows={2}
        maxLength={COMPASS_LIMITS.goal}
        value={goal}
        onChange={(event) => setGoal(event.target.value)}
      />
      <GoalsEditor goals={goals} onChange={setGoals} />
      <Textarea
        label="Playbook"
        hint="How to steer this kind of meeting: what each goal means, what confirms it, and good question styles."
        rows={8}
        counter
        maxLength={COMPASS_LIMITS.playbook}
        value={playbook}
        onChange={(event) => setPlaybook(event.target.value)}
      />
      <Input
        label="Planned length (minutes)"
        inputMode="numeric"
        value={minutes}
        onChange={(event) => setMinutes(event.target.value)}
        {...(badMinutes
          ? {
              error: `Enter a whole number from ${COMPASS_LIMITS.minMinutes} to ${COMPASS_LIMITS.maxMinutes}, or leave it empty.`,
            }
          : {})}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={saving || name.trim() === '' || badMinutes} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save template'}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        {error && (
          <p role="alert" className="text-helper text-ui-danger">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
