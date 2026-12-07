/**
 * File: apps/web/src/features/session-setup/SessionWizard.tsx
 * Purpose: The Create / Edit session wizard (spec S4, S5): a modal, about 760 × 600 and full screen on a
 *          phone, with a left rail (title, stepper, View tutorial and Mock presets) and the two steps:
 *          Details, then Preferences; ADR-0167: an account that may use Compass gets an optional third step,
 *          Call plan, which can be skipped (the session is then exactly as without Compass). It keeps what was typed when moving between steps, checks the
 *          required fields, asks before throwing typed work away, and saves the session with its own
 *          copy of its documents in one go.
 * Used by: app/(app)/sessions/new/page.tsx, app/(app)/sessions/[id]/edit/page.tsx
 * Depends on: lucide-react, src/core/storage (sessions, documents, settings, persist),
 *             src/core/documents/limits.ts, ./DetailsStep.tsx, ./PreferencesStep.tsx, ./draft.ts,
 *             ./MockPresetsDialog.tsx, src/core/compass/client.ts (access), src/core/storage/compass.ts,
 *             src/features/compass/setup, src/ui (Button, Dialog, Modal, Stepper, Tooltip)
 * Architecture: docs/design/paramount-ai-ui-spec.md §3 (S4, S5), §5;
 *               docs/architecture/kite-architecture-v3.1.md §2 (F2, F3), §5, §7.4
 *
 * Session details and document text are the user's content: kept on this device and never
 * logged.
 */
'use client';

import { Bot, Video } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { fetchCompassAccess } from '@/core/compass/client';
import { COMPASS_MANUAL_MIGRATION } from '@kite/shared';
import { fitsInSession, overSessionLimit } from '@/core/documents/limits';
import { listCompassDocuments, saveCompassSetup } from '@/core/storage/compass';
import { getCompassAuto } from '@/core/storage/compassPrefs';
import { listDocuments } from '@/core/storage/documents';
import { requestPersistentStorage } from '@/core/storage/persist';
import {
  createSessionWithDocuments,
  getSession,
  updateSessionWithDocuments,
} from '@/core/storage/sessions';
import { getSessionDefaults } from '@/core/storage/settings';
import { SESSION_TYPES, type LibraryItem, type SessionType } from '@/core/storage/types';
import {
  compassDraftFromSetup,
  compassToSave,
  defaultMeetingType,
  emptyCompassDraft,
  goalsOverCap,
  type CompassDraft,
} from '@/features/compass/setup/draft';
import { PlanStep } from '@/features/compass/setup/PlanStep';
import { Button } from '@/ui/Button';
import { SOON_TOOLTIP } from '@/ui/Chip';
import { Dialog } from '@/ui/Dialog';
import { Modal } from '@/ui/Modal';
import { Stepper } from '@/ui/Stepper';
import { Tooltip } from '@/ui/Tooltip';
import { DetailsStep } from './DetailsStep';
import {
  draftChars,
  draftFromSession,
  draftToInput,
  emptyDraft,
  newDocuments,
  validateDetails,
  withLibraryItem,
  withoutDocument,
  type SessionDraft,
} from './draft';
import { createSessionLabel } from './labels';
import { MockPresetsDialog } from './MockPresetsDialog';
import { PreferencesStep } from './PreferencesStep';

/** Props for SessionWizard. */
export interface SessionWizardProps {
  /** 'create' for a new session, 'edit' to change an existing one. */
  mode: 'create' | 'edit';
  /** The session to edit (edit mode only). */
  sessionId?: string;
  /** The type to start with, from the split button's menu (create mode; anything unknown is ignored). */
  initialType?: string;
}

/** Where loading the wizard's starting point stands. */
type LoadState = 'loading' | 'ready' | 'not-found' | 'failed';

/** The steps' names, in order. */
const STEPS = ['Details', 'Preferences'] as const;

/** ADR-0167, ADR-0170: the steps for an account that may use Compass. */
const COMPASS_STEPS = [...STEPS, 'Call plan'] as const;

/**
 * ADR-0167: the Compass draft a wizard starts with: the session's own setup, or an untouched one for its type
 * (on already when Settings turns Compass on for that kind of meeting).
 *
 * @param type      The session's type.
 * @param sessionId The session being edited, or undefined for a new one.
 * @returns The draft.
 * Called from: SessionWizard (when the account may use Compass)
 */
async function startingCompass(
  type: SessionType,
  sessionId: string | undefined,
): Promise<CompassDraft> {
  const session = sessionId ? await getSession(sessionId) : null;
  if (session?.compass) {
    return compassDraftFromSetup(session.compass, await listCompassDocuments(session.id));
  }
  const meetingType = defaultMeetingType(type);
  const draft = emptyCompassDraft(meetingType);
  // Only a new session starts on by itself: an existing one was set up without Compass.
  return sessionId ? draft : { ...draft, enabled: getCompassAuto().includes(meetingType) };
}

/**
 * The Create / Edit session wizard.
 *
 * @param props See SessionWizardProps.
 * @returns The modal.
 * Rendered by: app/(app)/sessions/new/page.tsx, app/(app)/sessions/[id]/edit/page.tsx
 */
export function SessionWizard({ mode, sessionId, initialType }: SessionWizardProps) {
  const router = useRouter();
  const [load, setLoad] = useState<LoadState>('loading');
  const [draft, setDraft] = useState<SessionDraft | null>(null);
  // The latest draft, for code that runs after an await (state updates are not visible there).
  const draftRef = useRef<SessionDraft | null>(null);
  // What the draft started as, to tell whether anything was typed.
  const startRef = useRef('');
  const [step, setStep] = useState<1 | 2 | 3>(1);
  // ADR-0167: the Call plan step's draft; null until the server says this account may use Compass.
  const [compass, setCompass] = useState<CompassDraft | null>(null);
  const compassRef = useRef<CompassDraft | null>(null);
  const compassStart = useRef('');
  // The session saved by a first try whose Compass part failed, so a second try does not create it again.
  const savedId = useRef<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [readingCount, setReadingCount] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [presets, setPresets] = useState(false);

  // Load the starting point: the defaults from Settings (create) or the stored session (edit).
  useEffect(() => {
    let cancelled = false;
    const type = SESSION_TYPES.find((known: SessionType) => known === initialType);
    const start =
      mode === 'create'
        ? getSessionDefaults().then((defaults) => emptyDraft(defaults, type))
        : getSession(sessionId ?? '').then(async (session) =>
            session ? draftFromSession(session, await listDocuments(session.id)) : null,
          );
    start
      .then((initial) => {
        if (cancelled) return;
        draftRef.current = initial;
        startRef.current = JSON.stringify(initial);
        setDraft(initial);
        setLoad(initial ? 'ready' : 'not-found');
      })
      .catch(() => {
        if (!cancelled) setLoad('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [mode, sessionId, initialType]);

  // ADR-0167: the optional third step, only for an account that may use Compass.
  const loadedType = draft?.type;
  const compassAsked = useRef(false);
  useEffect(() => {
    if (COMPASS_MANUAL_MIGRATION) return;
    if (!loadedType || compassAsked.current) return;
    compassAsked.current = true;
    void fetchCompassAccess().then(async (access) => {
      if (!access.allowed) return;
      try {
        const start = await startingCompass(
          draftRef.current?.type ?? loadedType,
          mode === 'edit' ? sessionId : undefined,
        );
        compassStart.current = JSON.stringify(start);
        compassRef.current = start;
        setCompass(start);
      } catch {
        // The setup could not be read: the session can still be edited without it.
      }
    });
  }, [loadedType, mode, sessionId]);

  /**
   * ADR-0167: replaces the Call plan step's draft.
   *
   * @param next The draft.
   */
  function changeCompass(next: CompassDraft) {
    compassRef.current = next;
    setCompass(next);
  }

  /**
   * Applies changes to the draft (state and ref together).
   *
   * @param changes Fields to change.
   */
  function change(changes: Partial<SessionDraft>) {
    if (!draftRef.current) return;
    const next = { ...draftRef.current, ...changes };
    draftRef.current = next;
    setDraft(next);
    // ADR-0167: an untouched Call plan step follows the type chosen on Details.
    const current = compassRef.current;
    if (
      changes.type &&
      mode === 'create' &&
      current &&
      JSON.stringify(current) === compassStart.current
    ) {
      void startingCompass(changes.type, undefined).then((start) => {
        compassStart.current = JSON.stringify(start);
        changeCompass(start);
      });
    }
  }

  /**
   * Chooses a library item for the session, if it fits. A resume replaces the current one, so the
   * current one's size does not count against it.
   *
   * @param item The library item.
   * @returns Why it does not fit, or null when it was added.
   */
  function pick(item: LibraryItem): string | null {
    const current = draftRef.current;
    if (!current) return null;
    const replaced =
      item.kind === 'resume'
        ? current.documents
            .filter((document) => document.kind === 'resume')
            .reduce((sum, document) => sum + document.chars, 0)
        : 0;
    const fit = fitsInSession(item.chars, draftChars(current) - replaced);
    if (!fit.ok) return fit.message;
    change(withLibraryItem(current, item, crypto.randomUUID()));
    return null;
  }

  /**
   * Removes a document from the draft (a stored one is deleted when the wizard saves).
   *
   * @param key The document's list key.
   */
  function removeDocument(key: string) {
    if (draftRef.current) change(withoutDocument(draftRef.current, key));
  }

  /** Goes to step 2 when the required details are filled in. */
  function next() {
    if (!draftRef.current) return;
    if (Object.keys(validateDetails(draftRef.current)).length > 0) {
      setShowErrors(true);
      return;
    }
    setStep(2);
  }

  /** Leaves the wizard for the sessions page. */
  function leave() {
    router.push('/');
  }

  /** Closes the wizard, asking first when something was typed. */
  function close() {
    if (
      (draftRef.current && JSON.stringify(draftRef.current) !== startRef.current) ||
      (compassRef.current && JSON.stringify(compassRef.current) !== compassStart.current)
    ) {
      setConfirmingClose(true);
      return;
    }
    leave();
  }

  /**
   * Saves the session (and its documents), then returns to the sessions page.
   *
   * @param withCompass ADR-0167: false for Skip: the Call plan step is left out.
   */
  async function save(withCompass = true) {
    const current = draftRef.current;
    if (!current) return;
    if (Object.keys(validateDetails(current)).length > 0) {
      setShowErrors(true);
      setStep(1);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const compassDraft = withCompass ? compassRef.current : null;
      const compassSave = compassDraft ? compassToSave(compassDraft) : null;
      let id = mode === 'create' ? savedId.current : (sessionId ?? '');
      if (mode === 'create') {
        if (id === null) {
          const session = await createSessionWithDocuments(
            draftToInput(current),
            newDocuments(current),
          );
          id = session.id;
          savedId.current = id;
        }
        // Ask the browser to keep the app's data; the answer only affects eviction under disk
        // pressure, so it is not waited for or shown.
        void requestPersistentStorage();
      } else {
        await updateSessionWithDocuments(
          sessionId ?? '',
          draftToInput(current),
          newDocuments(current),
          current.removedIds,
        );
      }
      // ADR-0167: the goals and the Compass documents (their own store, never the session's documents).
      if (compassSave && id) {
        await saveCompassSetup(id, compassSave.setup, compassSave.keepIds, compassSave.add);
      }
      leave();
    } catch {
      setSaveError(
        'The session could not be saved on this computer. Check that the disk is not full, then try again.',
      );
      setSaving(false);
    }
  }

  const title = mode === 'create' ? 'Create session' : 'Edit session';

  if (load !== 'ready' || !draft) {
    return (
      <Modal
        open
        onClose={leave}
        title={title}
        footer={
          load !== 'loading' && (
            <Button size="lg" onClick={leave}>
              Back to Call Sessions
            </Button>
          )
        }
      >
        {load === 'loading' && 'Loading…'}
        {load === 'not-found' &&
          'This session does not exist on this computer. Sessions are saved per browser and per desktop app, so a session created elsewhere does not appear here.'}
        {load === 'failed' &&
          'Paramount AI could not open its local storage. Reload the page to try again.'}
      </Modal>
    );
  }

  const errors = showErrors ? validateDetails(draft) : {};
  // ADR-0117: over the 500,000-character limit the server would refuse every answer for this
  // session, so the wizard does not go on until documents are removed (step 1 says so).
  const overLimit = overSessionLimit(draftChars(draft));
  // ADR-0175: more than ten active Compass goals: the plan card asks which go to "Nice to have" before saving (stored
  // goals are capped when read, which would move the user's own goals without asking).
  const compassOver = compass !== null && compass.enabled && goalsOverCap(compass.goals) > 0;
  return (
    <>
      <Modal
        open
        onClose={close}
        title={title}
        subtitle="Add the call details and choose what the AI can use."
        width={760}
        height={600}
        fullScreenOnPhone
        closeOnBackdrop={false}
        rail={
          <>
            <Stepper steps={compass ? COMPASS_STEPS : STEPS} current={step - 1} />
            <div className="mt-auto flex flex-col gap-2 max-sm:hidden">
              <Tooltip content={SOON_TOOLTIP} className="w-full">
                <Button variant="secondary" disabled className="w-full">
                  <Video aria-hidden="true" size={16} />
                  View tutorial
                </Button>
              </Tooltip>
              <Button variant="secondary" className="w-full" onClick={() => setPresets(true)}>
                <Bot aria-hidden="true" size={16} />
                Mock presets
              </Button>
            </div>
          </>
        }
        footer={
          <>
            {saveError && (
              <p role="alert" className="mr-auto self-center text-helper text-ui-danger">
                {saveError}
              </p>
            )}
            {step === 1 ? (
              <>
                <Button variant="ghost" size="lg" onClick={close}>
                  Cancel
                </Button>
                <Button size="lg" onClick={next} disabled={readingCount > 0 || overLimit}>
                  Next
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="ghost"
                  size="lg"
                  onClick={() => setStep(step === 3 ? 2 : 1)}
                  disabled={saving}
                >
                  Back
                </Button>
                {step === 3 && mode === 'create' && (
                  <Button
                    variant="ghost"
                    size="lg"
                    onClick={() => void save(false)}
                    disabled={saving || overLimit}
                  >
                    Skip
                  </Button>
                )}
                {step === 2 && compass ? (
                  <Button size="lg" onClick={() => setStep(3)} disabled={overLimit}>
                    Next
                  </Button>
                ) : (
                  <Button
                    size="lg"
                    onClick={() => void save()}
                    disabled={saving || overLimit || (step === 3 && compassOver)}
                  >
                    {saving
                      ? 'Saving…'
                      : mode === 'create'
                        ? createSessionLabel(draft.type)
                        : 'Save changes'}
                  </Button>
                )}
              </>
            )}
          </>
        }
      >
        {step === 1 ? (
          <DetailsStep
            draft={draft}
            errors={errors}
            onChange={change}
            onPick={pick}
            onRemoveDocument={removeDocument}
            onBusy={(delta) => setReadingCount((n) => n + delta)}
          />
        ) : step === 3 && compass ? (
          <PlanStep
            draft={compass}
            onChange={changeCompass}
            about={{
              sessionId: mode === 'edit' ? (sessionId ?? '') : '',
              company: draft.company.trim(),
              role: draft.role.trim(),
              description: draft.description.trim(),
              instructions: draft.instructions.trim(),
              documents: draft.documents.map(({ name, text, kind }) => ({
                name,
                text,
                ...(kind === 'resume' ? { kind: 'resume' as const } : {}),
              })),
            }}
            editing={mode === 'edit'}
          />
        ) : (
          <PreferencesStep draft={draft} onChange={change} />
        )}
        <MockPresetsDialog
          open={presets}
          onClose={() => setPresets(false)}
          onPreset={(changes) => {
            change(changes);
            setStep(1);
          }}
        />
        <Dialog
          open={confirmingClose}
          onClose={() => setConfirmingClose(false)}
          title="Discard this session?"
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmingClose(false)}>
                Keep editing
              </Button>
              <Button variant="danger" onClick={leave}>
                Discard
              </Button>
            </>
          }
        >
          What you typed here will be lost.
        </Dialog>
      </Modal>
    </>
  );
}
