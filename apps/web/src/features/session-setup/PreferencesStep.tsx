/**
 * File: apps/web/src/features/session-setup/PreferencesStep.tsx
 * Purpose: Step 2 of the Create/Edit session wizard (spec S5), as rows with an icon, a title, a line and
 *          a control. Session: Language (a list with a search box), Select model (v1.3.0: was Model), Answer preferences and AI
 *          instructions (each its own window). Extra: Auto answer and Save transcript. ADR-0199: with Compass on, an
 *          optional Goals field, one goal per line.
 * Used by: src/features/session-setup/SessionWizard.tsx
 * Depends on: lucide-react, src/core/session/modelAccess.ts, src/core/storage/types.ts, src/ui (Button,
 *             Select, Textarea, Toggle), src/core/compass (access, goalsField.ts), ./AiInstructionsDialog.tsx, ./AnswerPreferencesDialog.tsx, ./draft.ts,
 *             ./labels.ts
 * Architecture: docs/design/paramount-ai-ui-spec.md §3 (S5), §6
 */
'use client';

import {
  Cpu,
  Languages,
  Mail,
  MessagesSquare,
  MessageSquareText,
  Plus,
  Settings,
  Sparkles,
  Zap,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { fetchCompassAccess } from '@/core/compass/client';
import { goalsFieldProblem } from '@/core/compass/goalsField';
import {
  answerModelAccess,
  DEFAULT_MODEL_ACCESS,
  type AnswerModelAccess,
} from '@/core/session/modelAccess';
import { chosenModel, modelOff } from '@/core/session/modelChoices';
import { ANSWER_LANGUAGES, type AnswerModel } from '@/core/storage/types';
import { parseAddressList } from '@/core/drive/addresses';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { Select } from '@/ui/Select';
import { Textarea } from '@/ui/Textarea';
import { Switch } from '@/ui/Toggle';
import { AiInstructionsDialog } from './AiInstructionsDialog';
import { AnswerPreferencesDialog } from './AnswerPreferencesDialog';
import { type SessionDraft } from './draft';
import { modelOptions } from './labels';

/** Props for PreferencesStep. */
export interface PreferencesStepProps {
  /** The wizard's draft. */
  draft: SessionDraft;
  /** Applies changes to the draft. */
  onChange: (changes: Partial<SessionDraft>) => void;
}

/** The rows' icons (spec S5: 20 px). */
const ICON = { size: 20, strokeWidth: 1.75, 'aria-hidden': true } as const;

/** How much of the instructions a row shows (spec S5). */
const INSTRUCTIONS_PREVIEW_CHARS = 40;

/**
 * One row: an icon, what the setting is, one line about it, and its control.
 *
 * @param props.icon     The icon.
 * @param props.title    What it is.
 * @param props.subtitle One line about it.
 * @param props.control  The control at the right.
 * @returns The row.
 * Rendered by: PreferencesStep
 */
function Row({
  icon,
  title,
  subtitle,
  control,
}: {
  /** The icon. */
  icon: ReactNode;
  /** What it is. */
  title: string;
  /** One line about it. */
  subtitle: string;
  /** The control at the right. */
  control: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
      <span className="shrink-0 text-ui-muted">{icon}</span>
      <div className="min-w-0 flex-1 basis-40">
        <p className="text-label text-ui-heading">{title}</p>
        <p className="truncate text-helper text-ui-muted">{subtitle}</p>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

/**
 * Step 2: preferences.
 *
 * @param props See PreferencesStepProps.
 * @returns The step's rows and windows.
 * Rendered by: SessionWizard.tsx (step 2)
 */
export function PreferencesStep({ draft, onChange }: PreferencesStepProps) {
  const { preferences } = draft;
  const [window, setWindow] = useState<'answers' | 'instructions' | null>(null);
  // ADR-0095: Groq starts unavailable until the server says it has it. ADR-0099: the Gemini models
  // too, and the list is the classic one until the server says this account is in their rollout.
  const [access, setAccess] = useState<AnswerModelAccess>(DEFAULT_MODEL_ACCESS);
  const [compassAllowed, setCompassAllowed] = useState(false);
  const instructions = draft.instructions.trim();

  // An admin can turn the deeper model, or Groq, off. The server enforces it either way: this only says so.
  useEffect(() => {
    let cancelled = false;
    void answerModelAccess().then((next) => {
      if (!cancelled) setAccess(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // ADR-0180: the new manual side chat is enabled per session, but only accounts
  // allowed by the server may see this control. Migration mode intentionally does
  // not affect this row; it only hides the legacy Call plan UI.
  useEffect(() => {
    let cancelled = false;
    void fetchCompassAccess().then((result) => {
      if (!cancelled) setCompassAllowed(result.allowed);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex flex-col gap-6">
      <section aria-label="Session" className="flex flex-col gap-1">
        <h2 className="text-section text-ui-muted">Session</h2>
        <Row
          icon={<Languages {...ICON} />}
          title="Language"
          subtitle="Language of the answers"
          control={
            <div className="w-40">
              <Select
                label="Language"
                hideLabel
                align="end"
                searchable
                searchPlaceholder="Search language"
                options={ANSWER_LANGUAGES}
                value={preferences.language}
                onChange={(language) => onChange({ preferences: { ...preferences, language } })}
              />
            </div>
          }
        />
        {compassAllowed && (
          <Row
            icon={<Sparkles {...ICON} />}
            title="Use Compass for this call"
            subtitle="Open the private manual Compass side chat"
            control={
              <Switch
                checked={draft.compass?.enabled === true}
                ariaLabel="Use Compass for this call"
                onChange={(enabled) =>
                  onChange({
                    compass: enabled
                      ? {
                          ...(draft.compass ?? {
                            meetingType: 'general',
                            goal: '',
                            goals: [],
                            docIds: [],
                          }),
                          enabled: true,
                        }
                      : draft.compass
                        ? { ...draft.compass, enabled: false }
                        : undefined,
                  })
                }
              />
            }
          />
        )}
        {compassAllowed && draft.compass?.enabled && (
          <div className="pb-2">
            <Textarea
              label="Goals (optional)"
              value={draft.compassGoals}
              onChange={(event) => onChange({ compassGoals: event.target.value })}
              placeholder={'Learn their budget range\nFind out who signs off\nAgree a start date'}
              rows={4}
              hint="One goal per line, up to about 4. Compass uses them in every reply, above all in Goal check."
              error={goalsFieldProblem(draft.compass, draft.compassGoals)}
            />
          </div>
        )}
        <Row
          icon={<Cpu {...ICON} />}
          title="Select model"
          subtitle="Speed or depth"
          control={
            // ADR-0099: the rollout's names are longer, so its list is wider.
            <div className="w-72">
              <Select<AnswerModel>
                label="Select model"
                hideLabel
                align="end"
                options={modelOptions(access.moreModels, access.openai, access.openModels).map(
                  (option) => ({
                    ...option,
                    icon: <Sparkles aria-hidden="true" size={16} className="text-ui-muted" />,
                    // ADR-0099: any choice that is off for this account (modelOff()).
                    ...(modelOff(option.value, access)
                      ? { disabled: true, tag: 'Turned off' }
                      : {}),
                  }),
                )}
                // ADR-0195: a saved choice the list no longer offers shows as the default (GPT-6 Luna).
                value={chosenModel(preferences.model, access)}
                onChange={(model) => onChange({ preferences: { ...preferences, model } })}
              />
            </div>
          }
        />
        <Row
          icon={<MessageSquareText {...ICON} />}
          title="Answer preferences"
          subtitle="How answers look"
          control={
            <Button variant="secondary" onClick={() => setWindow('answers')}>
              <Settings aria-hidden="true" size={16} />
              Configure
            </Button>
          }
        />
        <Row
          icon={<Sparkles {...ICON} />}
          title="AI instructions"
          subtitle={
            instructions
              ? instructions.length > INSTRUCTIONS_PREVIEW_CHARS
                ? `${instructions.slice(0, INSTRUCTIONS_PREVIEW_CHARS)}…`
                : instructions
              : 'Extra guidance for this call'
          }
          control={
            <Button variant="secondary" onClick={() => setWindow('instructions')}>
              {!instructions && <Plus aria-hidden="true" size={16} />}
              {instructions ? 'Edit' : 'Add'}
            </Button>
          }
        />
      </section>

      <section aria-label="Extra" className="flex flex-col gap-1">
        <h2 className="text-section text-ui-muted">Extra</h2>
        <Row
          icon={<Zap {...ICON} />}
          title="Auto answer"
          subtitle="Answer questions automatically"
          control={
            <Switch
              ariaLabel="Auto answer"
              checked={draft.autoAnswer}
              onChange={(autoAnswer) => onChange({ autoAnswer })}
            />
          }
        />
        <Row
          icon={<MessagesSquare {...ICON} />}
          title="Save transcript"
          subtitle="Others may need to agree to recording"
          control={
            <Switch
              ariaLabel="Save transcript"
              checked={draft.saveTranscript}
              onChange={(saveTranscript) => onChange({ saveTranscript })}
            />
          }
        />
        <AlsoNotifyRow
          value={draft.driveAlsoNotify}
          onChange={(driveAlsoNotify) => onChange({ driveAlsoNotify })}
        />
      </section>

      <AnswerPreferencesDialog
        open={window === 'answers'}
        onClose={() => setWindow(null)}
        style={preferences.style}
        onApply={(style) => onChange({ preferences: { ...preferences, style } })}
      />
      <AiInstructionsDialog
        open={window === 'instructions'}
        onClose={() => setWindow(null)}
        value={draft.instructions}
        onSave={(next) => onChange({ instructions: next })}
      />
    </div>
  );
}

/**
 * 1.6.0 (ADR-0072): who else gets this session's "saved to Google Drive" email. Empty: the list in
 * Settings. Entries that are not email addresses are named under the field and not saved.
 *
 * @param props.value    The typed list.
 * @param props.onChange Called with the new text.
 * @returns The row.
 * Rendered by: PreferencesStep
 */
function AlsoNotifyRow({
  value,
  onChange,
}: {
  /** The typed list. */
  value: string;
  /** Called with the new text. */
  onChange: (value: string) => void;
}) {
  const parsed = parseAddressList(value);
  return (
    <div className="flex flex-col gap-1 py-2">
      <div className="flex items-center gap-3">
        <span className="shrink-0 text-ui-muted">
          <Mail {...ICON} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-label text-ui-heading">Also notify</p>
          <p className="text-helper text-ui-muted">
            Who else gets the email when this session is saved to Google Drive. Empty: the list in
            Settings.
          </p>
        </div>
      </div>
      <Input
        label="Also notify for this session"
        hideLabel
        type="text"
        inputMode="email"
        placeholder="name@company.com, teammate@company.com"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        error={
          parsed.invalid.length > 0
            ? `Not an email address (not saved): ${parsed.invalid.join(', ')}`
            : parsed.tooMany
              ? 'At most 20 addresses; the rest are not saved.'
              : undefined
        }
      />
    </div>
  );
}
