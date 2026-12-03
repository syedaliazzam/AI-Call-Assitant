/**
 * File: apps/web/src/features/compass/setup/FixIt.tsx
 * Purpose: "Fix it for me" (ADR-0176): one line where the user types what to change ("remove duplicates, add support
 *          included as a point"); the planner changes the plan, code checks it like a new plan, and the changes are
 *          shown (added, removed, changed, moved) until the user applies or cancels them. Nothing changes before Apply.
 * Used by: ./PlanStep.tsx (inside the plan card)
 * Depends on: src/core/compass/planSession.ts (types), src/core/compass/planEdit.ts (types), ./GoalsEditor.tsx,
 *             src/ui (Button, Input)
 * Architecture: docs/decisions/ADR-0176-compass-planner-v2-and-plan-states.md
 *
 * The instruction and the goals are the user's content: never logged.
 */
'use client';

import { Wand2 } from 'lucide-react';
import { useState } from 'react';
import { COMPASS_LIMITS, type CompassErrorCode, type CompassGoal } from '@kite/shared';
import type { CheckedEdit, PlanChange } from '@/core/compass/planEdit';
import type { EditedPlan } from '@/core/compass/planSession';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { KIND_LABELS } from './GoalsEditor';

/** Props for FixIt. */
export interface FixItProps {
  /** Asks the planner for the change (editPlan with the session's details). */
  run: (instruction: string) => Promise<EditedPlan>;
  /** Applies the change: the plan's goals after it. */
  onApply: (goals: CompassGoal[]) => void;
}

/**
 * Why there is no change to show, in words.
 *
 * @param code The failure's code.
 * @returns The message.
 * Called from: FixIt
 */
function failure(code: CompassErrorCode): string {
  if (code === 'limit') return 'Compass has reached its limit for today. Edit the plan by hand.';
  if (code === 'disabled') return 'Compass is not available right now. Edit the plan by hand.';
  return 'That did not work this time. Try again, or edit the plan by hand.';
}

/**
 * One change, in words.
 *
 * @param change The change.
 * @returns The sign, the words and (for a change) what it was.
 * Called from: FixIt; tests
 */
export function changeText(change: PlanChange): { sign: string; text: string; was?: string } {
  const { goal, before } = change;
  const kind = KIND_LABELS[goal.kind].label;
  if (change.kind === 'added') {
    return { sign: '+', text: `Add (${kind}) ${goal.title}. Done when: ${goal.doneWhen}` };
  }
  if (change.kind === 'removed') return { sign: '−', text: `Remove ${goal.title}` };
  if (change.kind === 'moved') {
    return {
      sign: '↕',
      text: `Move ${goal.title} to ${goal.nice ? 'Nice to have' : 'Must-have'}`,
    };
  }
  return {
    sign: '✎',
    text: `Change (${kind}) ${goal.title}. Done when: ${goal.doneWhen}`,
    was: `Was: ${before!.title}. Done when: ${before!.doneWhen}`,
  };
}

/**
 * The box and its preview.
 *
 * @param props See FixItProps.
 * @returns The section.
 * Rendered by: PlanStep.tsx
 */
export function FixIt({ run, onApply }: FixItProps) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [preview, setPreview] = useState<CheckedEdit | null>(null);

  /** Asks for the change and shows it. */
  const ask = async () => {
    if (busy || text.trim() === '') return;
    setBusy(true);
    setProblem(null);
    setPreview(null);
    const result = await run(text);
    setBusy(false);
    if (result.edit) setPreview(result.edit);
    else if (result.failed) setProblem(failure(result.failed));
  };

  return (
    <section aria-label="Fix it for me" className="flex flex-col gap-2">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Input
            label="Fix it for me"
            placeholder='For example: remove duplicates, add "support included" as a point'
            maxLength={COMPASS_LIMITS.instruction}
            value={text}
            disabled={busy}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void ask();
              }
            }}
          />
        </div>
        <Button
          variant="secondary"
          disabled={busy || text.trim() === ''}
          onClick={() => void ask()}
        >
          <Wand2 size={16} aria-hidden="true" />
          {busy ? 'Working…' : 'Show changes'}
        </Button>
      </div>
      {problem && (
        <p role="alert" className="text-helper text-ui-warning">
          {problem}
        </p>
      )}
      {preview && (
        <div
          role="region"
          aria-label="Changes to apply"
          className="flex flex-col gap-2 rounded-control border border-ui-border bg-ui-subtle p-3"
        >
          {preview.changes.length === 0 ? (
            <p className="text-[14px] text-ui-muted">Nothing to change.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {preview.changes.map((change) => {
                const words = changeText(change);
                return (
                  <li
                    key={`${change.kind}:${change.goal.id}`}
                    data-change={change.kind}
                    className="flex gap-2 text-[14px] leading-snug text-ui-text"
                  >
                    <span aria-hidden="true" className="w-4 shrink-0 text-center font-semibold">
                      {words.sign}
                    </span>
                    <span className="min-w-0">
                      {words.text}
                      {words.was && (
                        <span className="block text-helper text-ui-muted">{words.was}</span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {preview.dropped > 0 && (
            <p className="text-helper text-ui-muted">
              {preview.dropped === 1 ? 'One line was' : `${preview.dropped} lines were`} left as
              they were: they named something your documents do not, or broke a rule.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {preview.changes.length > 0 && (
              <Button
                onClick={() => {
                  onApply(preview.goals);
                  setPreview(null);
                  setText('');
                }}
              >
                Apply
              </Button>
            )}
            <Button variant="secondary" onClick={() => setPreview(null)}>
              {preview.changes.length > 0 ? 'Cancel' : 'Close'}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
