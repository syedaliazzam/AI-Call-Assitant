/**
 * File: apps/web/src/features/compass/setup/MeetingGoalsStep.tsx
 * Purpose: The optional "Meeting goals" step of the Create / Edit session wizard (ADR-0167): Compass on or off for
 *          the session, the kind of meeting, a template, the meeting goal, the two goal lists, "Draft goals for
 *          me", how Compass should help, its documents, the planned length, and "Save as my template".
 * Used by: src/features/session-setup/SessionWizard.tsx (only for accounts that may use Compass)
 * Depends on: src/core/compass/client.ts (draftGoals), src/core/documents/extract.ts, src/core/storage/compass.ts,
 *             src/core/storage/compassPrefs.ts, src/features/compass/templates/useCompassTemplates.ts, ./draft.ts,
 *             ./GoalsEditor.tsx, src/ui (Button, Input, Select, Textarea, Toggle)
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 *
 * Compass documents are kept apart from the session's documents and never reach the answers. Text is never
 * logged.
 */
'use client';

import { Plus, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  COMPASS_LIMITS,
  MEETING_TYPE_LABELS,
  MEETING_TYPES,
  type CompassErrorCode,
  type MeetingType,
} from '@kite/shared';
import { draftGoals } from '@/core/compass/client';
import { extractText } from '@/core/documents/extract';
import { saveCompassTemplate } from '@/core/storage/compass';
import { getCompassAuto } from '@/core/storage/compassPrefs';
import { UPLOAD_ACCEPT } from '@/features/library/useLibraryUpload';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { Select } from '@/ui/Select';
import { Textarea } from '@/ui/Textarea';
import { Toggle } from '@/ui/Toggle';
import { useCompassTemplates } from '../templates/useCompassTemplates';
import {
  documentsForDrafting,
  plannedMinutesOf,
  templateFromDraft,
  withCompassDocument,
  withDraftedGoals,
  withMeetingType,
  withTemplate,
  type CompassDraft,
} from './draft';
import { GoalsEditor } from './GoalsEditor';

/** The line under the switch. */
export const COMPASS_NOTE =
  'Compass runs in the desktop app. Its documents and the conversation are sent to OpenAI, never to the answer models.';

/** The kinds of meeting, for the list. */
const TYPE_OPTIONS = MEETING_TYPES.map((value) => ({ value, label: MEETING_TYPE_LABELS[value] }));

/** The tags that say where a template comes from. */
const SCOPE_TAGS = { 'built-in': 'Built-in', company: 'Company', personal: 'Mine' } as const;

/**
 * Why a draft of goals failed, in words.
 *
 * @param code The failure's code.
 * @returns The message.
 * Called from: MeetingGoalsStep
 */
function draftFailure(code: CompassErrorCode): string {
  if (code === 'disabled') return 'Compass is not available right now.';
  if (code === 'limit') return 'Compass has reached its limit for today.';
  return 'The goals could not be drafted just now. Try again.';
}

/** Props for MeetingGoalsStep. */
export interface MeetingGoalsStepProps {
  /** The step's draft. */
  draft: CompassDraft;
  /** Replaces the draft. */
  onChange: (draft: CompassDraft) => void;
  /** Company, role and description, for "Draft goals for me". */
  about: string;
  /** True when editing a session that exists. */
  editing: boolean;
}

/**
 * The step.
 *
 * @param props See MeetingGoalsStepProps.
 * @returns The step's fields.
 * Rendered by: SessionWizard.tsx
 */
export function MeetingGoalsStep({ draft, onChange, about, editing }: MeetingGoalsStepProps) {
  const { templates, reload } = useCompassTemplates();
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [reading, setReading] = useState(0);
  const [problems, setProblems] = useState<string[]>([]);
  const [templateName, setTemplateName] = useState('');
  const [templateNote, setTemplateNote] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  // The newest draft, for code that runs after a request or a file was read.
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  });

  const template = templates.find((candidate) => candidate.id === draft.templateId);
  const choices = templates.filter((candidate) => candidate.meetingType === draft.meetingType);

  /** Asks Compass for goals and takes them over. */
  async function draftForMe() {
    setDrafting(true);
    setDraftError(null);
    const reply = await draftGoals({
      meetingType: draft.meetingType,
      goal: draft.goal.trim(),
      templateGoals: template?.goals ?? [],
      about,
      documents: documentsForDrafting(draft.documents),
    });
    setDrafting(false);
    if (reply.ok) onChange(withDraftedGoals(latest.current, reply.data, templates));
    else setDraftError(draftFailure(reply.code));
  }

  /**
   * Reads chosen files and adds their text to the Compass documents.
   *
   * @param files The files.
   */
  async function addFiles(files: readonly File[]) {
    setProblems([]);
    setReading((count) => count + files.length);
    for (const file of files) {
      const result = await extractText(file);
      setReading((count) => count - 1);
      const added = result.ok
        ? withCompassDocument(
            latest.current,
            { name: result.document.name, text: result.document.text },
            crypto.randomUUID(),
          )
        : { ok: false as const, message: result.error.message };
      if (added.ok) {
        latest.current = added.draft;
        onChange(added.draft);
      } else {
        setProblems((current) => [...current, added.message]);
      }
    }
  }

  /** Saves the goals as one of the account's own templates. */
  async function saveAsTemplate() {
    const contents = templateFromDraft(draft, templateName, template);
    if (!contents) return;
    try {
      await saveCompassTemplate({ ...contents, id: '' });
      setTemplateName('');
      setTemplateNote('Saved to your templates.');
      reload();
    } catch {
      setTemplateNote('The template could not be saved on this computer.');
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4">
        <Toggle
          label="Use Compass for this call"
          hint={COMPASS_NOTE}
          checked={draft.enabled}
          onChange={(enabled) => onChange({ ...draft, enabled, switchedByUser: true })}
        />
        {editing && <p className="text-helper text-ui-muted">Changes apply from the next call.</p>}
        <Select<MeetingType>
          label="Meeting type"
          options={TYPE_OPTIONS}
          value={draft.meetingType}
          onChange={(type) =>
            onChange(withMeetingType(draft, type, templates, getCompassAuto().includes(type)))
          }
        />
      </div>

      {draft.enabled && (
        <>
          <Select
            label="Template"
            options={choices.map((choice) => ({
              value: choice.id,
              label: choice.name,
              tag: SCOPE_TAGS[choice.scope],
            }))}
            value={draft.templateId ?? ''}
            placeholder="Choose a template"
            hint="Choosing one replaces the goals below."
            onChange={(id) => {
              const chosen = templates.find((candidate) => candidate.id === id);
              if (chosen) onChange(withTemplate(draft, chosen));
            }}
          />
          <Textarea
            label="Meeting goal"
            rows={2}
            maxLength={COMPASS_LIMITS.goal}
            value={draft.goal}
            onChange={(event) => onChange({ ...draft, goal: event.target.value })}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" disabled={drafting} onClick={() => void draftForMe()}>
              <Sparkles size={16} aria-hidden="true" />
              {drafting ? 'Drafting…' : 'Draft goals for me'}
            </Button>
            {draftError && (
              <p role="alert" className="text-helper text-ui-danger">
                {draftError}
              </p>
            )}
          </div>
          <GoalsEditor goals={draft.goals} onChange={(goals) => onChange({ ...draft, goals })} />
          <Textarea
            label="How should Compass help?"
            hint="For example: keep questions short; warn me if we talk about price too early."
            rows={3}
            maxLength={COMPASS_LIMITS.instructions}
            value={draft.instructions}
            onChange={(event) => onChange({ ...draft, instructions: event.target.value })}
          />

          <section aria-label="Compass documents" className="flex flex-col gap-2">
            <h3 className="text-label text-ui-heading">Compass documents</h3>
            <p className="text-helper text-ui-muted">
              Only Compass reads these. They are never used for answers.
            </p>
            <ul className="flex flex-col gap-1">
              {draft.documents.map((document) => (
                <li
                  key={document.key}
                  className="flex items-center gap-2 rounded-control border border-ui-border px-3 py-1"
                >
                  <span className="min-w-0 flex-1 truncate text-[14px] text-ui-text">
                    {document.name}
                  </span>
                  <span className="text-helper text-ui-muted">
                    {document.chars.toLocaleString('en-US')} characters
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${document.name}`}
                    onClick={() =>
                      onChange({
                        ...draft,
                        documents: draft.documents.filter((item) => item.key !== document.key),
                      })
                    }
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
            <input
              ref={picker}
              type="file"
              multiple
              accept={UPLOAD_ACCEPT}
              aria-label="Add Compass documents"
              className="hidden"
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                // So the same file can be chosen again.
                event.target.value = '';
                void addFiles(files);
              }}
            />
            <div>
              <Button
                variant="secondary"
                size="sm"
                disabled={reading > 0 || draft.documents.length >= COMPASS_LIMITS.documents}
                onClick={() => picker.current?.click()}
              >
                <Plus size={16} aria-hidden="true" />
                {reading > 0 ? 'Reading…' : 'Add a document'}
              </Button>
            </div>
            {problems.map((problem) => (
              <p key={problem} role="alert" className="text-helper text-ui-danger">
                {problem}
              </p>
            ))}
          </section>

          <Input
            label="Planned length (minutes)"
            inputMode="numeric"
            value={draft.plannedMinutes}
            onChange={(event) => onChange({ ...draft, plannedMinutes: event.target.value })}
            {...(draft.plannedMinutes.trim() !== '' &&
            plannedMinutesOf(draft.plannedMinutes) === undefined
              ? {
                  error: `Enter a whole number from ${COMPASS_LIMITS.minMinutes} to ${COMPASS_LIMITS.maxMinutes}, or leave it empty.`,
                }
              : {})}
          />

          <section aria-label="Save as my template" className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1 basis-56">
              <Input
                label="Save as my template"
                placeholder="Template name"
                maxLength={COMPASS_LIMITS.templateName}
                value={templateName}
                onChange={(event) => {
                  setTemplateName(event.target.value);
                  setTemplateNote(null);
                }}
              />
            </div>
            <Button
              variant="secondary"
              disabled={templateName.trim() === ''}
              onClick={() => void saveAsTemplate()}
            >
              Save template
            </Button>
            {templateNote && (
              <p role="status" className="w-full text-helper text-ui-muted">
                {templateNote}
              </p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
