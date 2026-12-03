/**
 * File: apps/web/src/features/compass/setup/PlanStep.tsx
 * Purpose: The optional "Call plan" step of the Create / Edit session wizard (ADR-0170): Compass on or off, the kind of
 *          meeting, one optional line, and the plan card made by itself from the playbook, the session's documents and
 *          details and earlier calls. ADR-0176: the card is the editor (everything edited in place, "Fix it for me"),
 *          "Looks good" locks the plan, and nothing replaces an edited or locked plan without "Replace my plan?".
 *          More documents are optional.
 * Used by: src/features/session-setup/SessionWizard.tsx (only for accounts that may use Compass)
 * Depends on: src/core/compass/planSession.ts (makePlan), src/core/documents/extract.ts,
 *             src/core/storage/compassPrefs.ts, src/features/compass/templates/useCompassTemplates.ts, ./draft.ts,
 *             ./PlanCard.tsx, ./FixIt.tsx, src/ui (Button, Input, Select, Toggle)
 * Architecture: docs/decisions/ADR-0170-compass-v2-planner-and-plan-card.md, ADR-0176
 *
 * Compass documents are kept apart from the session's documents and never reach the answers. Text is never logged.
 */
'use client';

import { Plus, Sparkles, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  COMPASS_LIMITS,
  MEETING_TYPE_LABELS,
  MEETING_TYPES,
  playbookFor,
  type CompassDocumentText,
  type CompassErrorCode,
  type MeetingType,
} from '@kite/shared';
import { editPlan, makePlan, type PlanSubject } from '@/core/compass/planSession';
import { extractText } from '@/core/documents/extract';
import { getCompassAuto } from '@/core/storage/compassPrefs';
import { UPLOAD_ACCEPT } from '@/features/library/useLibraryUpload';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { Select } from '@/ui/Select';
import { Toggle } from '@/ui/Toggle';
import { useCompassTemplates } from '../templates/useCompassTemplates';
import {
  draftPlanState,
  editedDraft,
  lockedDraft,
  needsReplaceConfirm,
  plannedMinutesOf,
  withCompassDocument,
  withMadePlan,
  withMeetingType,
  withTemplate,
  type CompassDraft,
} from './draft';
import { FixIt } from './FixIt';
import { PlanCard } from './PlanCard';

/** The line under the switch. */
export const COMPASS_NOTE =
  "Compass runs in the desktop app. To plan and follow the call, the session's details and documents and the conversation are sent to OpenAI, never to the answer models.";

/** The kinds of meeting, for the list. */
const TYPE_OPTIONS = MEETING_TYPES.map((value) => ({ value, label: MEETING_TYPE_LABELS[value] }));

/** The tags that say where a template comes from. */
const SCOPE_TAGS = { 'built-in': 'Playbook', company: 'Company', personal: 'Mine' } as const;

/**
 * Why the planner gave nothing, in words (the plan is then the playbook).
 *
 * @param code The failure's code.
 * @returns The message.
 * Called from: PlanStep
 */
function planFailure(code: CompassErrorCode): string {
  if (code === 'disabled') return 'Compass is not available right now: this is the playbook alone.';
  if (code === 'limit') {
    return 'Compass has reached its limit for today: this is the playbook alone.';
  }
  return 'The planner could not be reached: this is the playbook alone. Make the plan again later.';
}

/**
 * What a plan is made for, from the step's draft and the session's details.
 *
 * @param draft The step's draft.
 * @param about The session's details and documents.
 * @returns The subject for makePlan() and editPlan().
 * Called from: PlanStep (makeNow, "Fix it for me")
 */
function subjectOf(draft: CompassDraft, about: PlanAbout): PlanSubject {
  const minutes = plannedMinutesOf(draft.plannedMinutes);
  return {
    sessionId: about.sessionId,
    setup: {
      enabled: true,
      meetingType: draft.meetingType,
      templateId: draft.templateId,
      ask: draft.ask.trim().slice(0, COMPASS_LIMITS.ask),
      instructions: draft.instructions,
      docIds: [],
      goal: draft.goal,
      ...(minutes === undefined ? {} : { plannedMinutes: minutes }),
    },
    company: about.company,
    role: about.role,
    description: about.description,
    instructions: about.instructions,
    documents: [...about.documents, ...draft.documents.map(({ name, text }) => ({ name, text }))],
  };
}

/** What the plan is made from, besides the step's own fields. */
export interface PlanAbout {
  /** The session's id ('' for a new one). */
  sessionId: string;
  /** Company. */
  company: string;
  /** Role or topic. */
  role: string;
  /** Description. */
  description: string;
  /** AI instructions. */
  instructions: string;
  /** The session's documents. */
  documents: readonly CompassDocumentText[];
}

/** Props for PlanStep. */
export interface PlanStepProps {
  /** The step's draft. */
  draft: CompassDraft;
  /** Replaces the draft. */
  onChange: (draft: CompassDraft) => void;
  /** What the plan is made from. */
  about: PlanAbout;
  /** True when editing a session that exists. */
  editing: boolean;
}

/**
 * The step.
 *
 * @param props See PlanStepProps.
 * @returns The step's fields.
 * Rendered by: SessionWizard.tsx
 */
export function PlanStep({ draft, onChange, about, editing }: PlanStepProps) {
  const { templates, ready } = useCompassTemplates();
  const [making, setMaking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [reading, setReading] = useState(0);
  const [problems, setProblems] = useState<string[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  // The newest draft and details, for code that runs after a request or a file was read.
  const latest = useRef({ draft, about, onChange });
  useEffect(() => {
    latest.current = { draft, about, onChange };
  });
  // The newest request: an older one that answers late is dropped.
  const asked = useRef(0);

  // ADR-0176: what waits for "Replace my plan?" (an edited or locked plan is never replaced without it).
  const [replace, setReplace] = useState<{ what: string; run: () => void } | null>(null);

  /**
   * Runs a change that replaces the plan, after "Replace my plan?" when the plan is edited or locked.
   *
   * @param what What the user did, in words ("Changing the meeting type").
   * @param run  The change.
   */
  const guarded = (what: string, run: () => void) => {
    if (needsReplaceConfirm(latest.current.draft)) setReplace({ what, run });
    else run();
  };

  const makeNow = useCallback(async (replacing = false) => {
    const now = latest.current;
    const number = (asked.current += 1);
    setMaking(true);
    setProblem(null);
    const made = await makePlan(subjectOf(now.draft, now.about));
    if (number !== asked.current) return;
    setMaking(false);
    setProblem(made.failed ? planFailure(made.failed) : null);
    // ADR-0176: a draft that arrives after the user edited or locked a plan never replaces it, unless they asked for it.
    if (!replacing && needsReplaceConfirm(latest.current.draft)) return;
    latest.current.onChange(withMadePlan(latest.current.draft, made.setup));
  }, []);

  // The plan is made by itself, once, when Compass is on and there is none yet.
  const started = useRef('');
  const key = `${draft.meetingType}|${draft.templateId}`;
  const needed = draft.enabled && !draft.plan && ready;
  useEffect(() => {
    if (!needed || started.current === key) return;
    started.current = key;
    void makeNow();
  }, [needed, key, makeNow]);

  const choices = templates.filter((candidate) => candidate.meetingType === draft.meetingType);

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
            latest.current.draft,
            { name: result.document.name, text: result.document.text },
            crypto.randomUUID(),
          )
        : { ok: false as const, message: result.error.message };
      if (added.ok) {
        latest.current = { ...latest.current, draft: added.draft };
        onChange(added.draft);
      } else {
        setProblems((current) => [...current, added.message]);
      }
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
            guarded('Changing the meeting type', () =>
              latest.current.onChange(
                withMeetingType(
                  latest.current.draft,
                  playbookFor(type, templates),
                  getCompassAuto().includes(type),
                ),
              ),
            )
          }
        />
      </div>

      {draft.enabled && (
        <>
          {choices.length > 1 && (
            <Select
              label="Start from"
              options={choices.map((choice) => ({
                value: choice.id,
                label: choice.name,
                tag: choice.forType ? 'Playbook' : SCOPE_TAGS[choice.scope],
              }))}
              value={draft.templateId}
              placeholder="Choose a playbook"
              onChange={(id) => {
                const chosen = templates.find((candidate) => candidate.id === id);
                if (chosen) {
                  guarded('Starting from another playbook', () =>
                    latest.current.onChange(withTemplate(latest.current.draft, chosen)),
                  );
                }
              }}
            />
          )}
          <Input
            label="What do you want from this call? (optional)"
            placeholder="For example: agree on a paid pilot"
            maxLength={COMPASS_LIMITS.ask}
            value={draft.ask}
            onChange={(event) => onChange({ ...draft, ask: event.target.value })}
          />

          {making ? (
            <p role="status" className="text-[14px] text-ui-muted">
              Making your plan…
            </p>
          ) : (
            draft.plan && (
              // ADR-0176: one screen: the card is the editor.
              <PlanCard
                draft={draft}
                // ADR-0177: no session or Compass documents and no call goal: the plan is generic, and says so.
                generic={
                  about.documents.length === 0 &&
                  draft.documents.length === 0 &&
                  draft.ask.trim() === ''
                }
                onEdit={(changes) => onChange(editedDraft(latest.current.draft, changes))}
                onConfirm={() => onChange(lockedDraft(latest.current.draft))}
              >
                <FixIt
                  run={(instruction) =>
                    editPlan(
                      subjectOf(latest.current.draft, latest.current.about),
                      latest.current.draft.goals,
                      instruction,
                    )
                  }
                  onApply={(goals) =>
                    latest.current.onChange(editedDraft(latest.current.draft, { goals }))
                  }
                />
              </PlanCard>
            )
          )}
          {problem && (
            <p role="alert" className="text-helper text-ui-warning">
              {problem}
            </p>
          )}
          {replace && (
            <section
              role="alertdialog"
              aria-label="Replace my plan?"
              className="flex flex-col gap-2 rounded-card border border-ui-warning bg-ui-surface p-4"
            >
              <p className="text-[15px] font-semibold text-ui-heading">Replace my plan?</p>
              <p className="text-helper text-ui-muted">
                {replace.what} makes a new plan. Your{' '}
                {draftPlanState(draft) === 'locked' ? 'locked' : 'edited'} plan and its changes will
                be replaced.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => {
                    const run = replace.run;
                    setReplace(null);
                    run();
                  }}
                >
                  Replace my plan
                </Button>
                <Button variant="secondary" onClick={() => setReplace(null)}>
                  Keep my plan
                </Button>
              </div>
            </section>
          )}

          <section aria-label="Add more" className="flex flex-col gap-2">
            <p className="text-helper text-ui-muted">
              The plan uses this session&apos;s own documents. Add more only if Compass should read
              something else; these are never used for answers.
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
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={reading > 0 || draft.documents.length >= COMPASS_LIMITS.documents}
                onClick={() => picker.current?.click()}
              >
                <Plus size={16} aria-hidden="true" />
                {reading > 0 ? 'Reading…' : 'Add more'}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={making}
                onClick={() => guarded('Making the plan again', () => void makeNow(true))}
              >
                <Sparkles size={16} aria-hidden="true" />
                Make the plan again
              </Button>
            </div>
            {problems.map((text) => (
              <p key={text} role="alert" className="text-helper text-ui-danger">
                {text}
              </p>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
