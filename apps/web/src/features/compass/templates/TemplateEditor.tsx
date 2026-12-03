/**
 * File: apps/web/src/features/compass/templates/TemplateEditor.tsx
 * Purpose: Edits one Compass playbook or template (ADR-0167, ADR-0169): its name, kind of meeting, mode, goal, goals,
 *          playbook text, question style, talking-point triggers, stages, wrap-up cues and length. Used for the
 *          account's own templates (Settings) and the company's playbooks (Admin); the owner decides where it is saved.
 * Used by: src/features/settings/CompassSetting.tsx, src/features/admin/compass/CompanyTemplates.tsx
 * Depends on: src/features/compass/setup (draft.ts, GoalsEditor.tsx), src/ui (Button, Input, Select, Textarea)
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 */
'use client';

import { useState } from 'react';
import {
  builtInTemplate,
  COMPASS_LIMITS,
  COMPASS_STAGE_IDS,
  goalProblem,
  MEETING_TYPE_LABELS,
  MEETING_TYPES,
  type CompassMode,
  type CompassStage,
  type CompassTemplate,
  type MeetingType,
} from '@kite/shared';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { Select } from '@/ui/Select';
import { Textarea } from '@/ui/Textarea';
import { goalsOverCap, goalsToSave, plannedMinutesOf, type TemplateContents } from '../setup/draft';
import { GoalsEditor } from '../setup/GoalsEditor';

/** How Compass may behave, for the list. */
const MODES = [
  { value: 'lead', label: 'Lead' },
  { value: 'calm', label: 'Calm' },
  { value: 'tracker', label: 'Tracker' },
] as const;

/**
 * Stages as lines of text.
 *
 * @param stages The stages.
 * @returns For example "opening, Opening, 10".
 * Called from: TemplateEditor; tests
 */
export function stagesText(stages: readonly CompassStage[]): string {
  return stages
    .map((stage) => `${stage.id}, ${stage.title}, ${Math.round(stage.until * 100)}`)
    .join('\n');
}

/**
 * Lines of text as stages.
 *
 * @param text The lines.
 * @returns The stages, or null when a line cannot be read, the times do not grow, or the last is not 100.
 * Called from: TemplateEditor; tests
 */
export function stagesOf(text: string): CompassStage[] | null {
  const stages: CompassStage[] = [];
  for (const line of text.split('\n').filter((one) => one.trim() !== '')) {
    const [kind, title, percent] = line.split(',').map((part) => part.trim());
    const id = COMPASS_STAGE_IDS.find((known) => known === kind?.toLowerCase());
    const until = Number(percent?.replace('%', '')) / 100;
    if (!id || !title || !(until > (stages.at(-1)?.until ?? 0)) || until > 1) return null;
    stages.push({ id, title: title.slice(0, 40), until });
  }
  return stages.at(-1)?.until === 1 && stages.length <= COMPASS_STAGE_IDS.length ? stages : null;
}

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
  const [mode, setMode] = useState<CompassMode>(start.mode);
  const [goal, setGoal] = useState(start.goal);
  const [goals, setGoals] = useState(start.goals);
  const [playbook, setPlaybook] = useState(start.playbook);
  const [questionStyle, setQuestionStyle] = useState(start.questionStyle);
  const [triggers, setTriggers] = useState(start.triggers);
  const [stages, setStages] = useState(stagesText(start.stages));
  const [cues, setCues] = useState(start.wrapUpCues.join('\n'));
  const [closing, setClosing] = useState(start.closingGoalIds);
  const [minutes, setMinutes] = useState(
    start.plannedMinutes === undefined ? '' : String(start.plannedMinutes),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const badMinutes = minutes.trim() !== '' && plannedMinutesOf(minutes) === undefined;
  const readStages = stagesOf(stages);
  const kept = goalsToSave(goals);
  const bad = goals.find((one) => one.title.trim() !== '' && goalProblem(one));

  /** Saves what was typed. */
  async function save() {
    if (!readStages) return;
    setSaving(true);
    setError(null);
    const planned = plannedMinutesOf(minutes);
    const problem = await onSave({
      name: name.trim(),
      meetingType,
      mode,
      goal: goal.trim(),
      goals: kept,
      playbook: playbook.trim(),
      questionStyle: questionStyle.trim(),
      triggers: triggers.trim(),
      stages: readStages,
      wrapUpCues: cues
        .split('\n')
        .map((cue) => cue.trim().slice(0, COMPASS_LIMITS.cue))
        .filter(Boolean)
        .slice(0, COMPASS_LIMITS.cues),
      closingGoalIds: closing.filter((id) => kept.some((one) => one.id === id)),
      ...(template?.forType ? { forType: true } : {}),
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
      <Select<CompassMode>
        label="Mode"
        options={MODES}
        value={mode}
        onChange={setMode}
        hint="Lead suggests the next question, Calm stays quiet while the user answers, Tracker keeps a list per person."
      />
      <Textarea
        label="Meeting goal"
        rows={2}
        maxLength={COMPASS_LIMITS.goal}
        value={goal}
        onChange={(event) => setGoal(event.target.value)}
      />
      <GoalsEditor goals={goals} onChange={setGoals} />
      {kept.length > 0 && (
        <fieldset className="flex flex-col gap-1">
          <legend className="text-label text-ui-heading">First near the end</legend>
          {kept.map((one) => (
            <label key={one.id} className="flex items-center gap-2 text-[14px] text-ui-text">
              <input
                type="checkbox"
                checked={closing.includes(one.id)}
                onChange={(event) =>
                  setClosing(
                    event.target.checked
                      ? [...closing, one.id]
                      : closing.filter((id) => id !== one.id),
                  )
                }
              />
              {one.title}
            </label>
          ))}
        </fieldset>
      )}
      <Textarea
        label="Playbook"
        hint="How to steer this kind of meeting: what makes a goal only partly done, and what to do near the end."
        rows={6}
        counter
        maxLength={COMPASS_LIMITS.playbook}
        value={playbook}
        onChange={(event) => setPlaybook(event.target.value)}
      />
      <Textarea
        label="Question style"
        rows={2}
        maxLength={COMPASS_LIMITS.style}
        value={questionStyle}
        onChange={(event) => setQuestionStyle(event.target.value)}
      />
      <Textarea
        label="A talking point helps when"
        rows={2}
        maxLength={COMPASS_LIMITS.style}
        value={triggers}
        onChange={(event) => setTriggers(event.target.value)}
      />
      <Textarea
        label="Stages"
        hint="One per line: opening, discovery, pitch or closing, then its name and the percent of the time until which it lasts. For example: discovery, Questions, 55"
        rows={4}
        value={stages}
        onChange={(event) => setStages(event.target.value)}
      />
      {!readStages && (
        <p role="alert" className="text-helper text-ui-danger">
          Each stage needs its kind, a name and a percent, and the last one ends at 100.
        </p>
      )}
      <Textarea
        label="Wrap-up cues"
        hint="What people say when the meeting is ending, one per line."
        rows={4}
        value={cues}
        onChange={(event) => setCues(event.target.value)}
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
        <Button
          disabled={
            saving ||
            name.trim() === '' ||
            badMinutes ||
            !readStages ||
            bad !== undefined ||
            // ADR-0175: more than ten active goals: the user chooses which go to "Nice to have" first.
            goalsOverCap(goals) > 0
          }
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : template?.forType ? 'Save playbook' : 'Save template'}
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
