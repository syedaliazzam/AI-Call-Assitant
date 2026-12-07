/**
 * File: apps/web/src/features/admin/compass/CompanyInstructions.tsx
 * Purpose: Admin → Compass's company instructions (ADR-0167): the text in force, an editor that saves a new
 *          version, and the earlier versions (each can be put back into the editor and saved again).
 * Used by: ./CompassAdminPage.tsx
 * Depends on: ./types.ts, src/ui (Button, Input, Textarea), @kite/shared (limits)
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 */
'use client';

import { useState, useTransition } from 'react';
import { COMPASS_LIMITS, DEFAULT_COMPASS_CHAT_INSTRUCTION } from '@kite/shared';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { Textarea } from '@/ui/Textarea';
import type { CompassAdminActions, InstructionsVersionView } from './types';

/** Props for CompanyInstructions. */
export interface CompanyInstructionsProps {
  /** The versions, newest (in force) first. */
  versions: readonly InstructionsVersionView[];
  /** True until migration 0012 has run. */
  readOnly: boolean;
  /** Saves a new version. */
  onSave: CompassAdminActions['saveInstructions'];
}

/**
 * The instructions section.
 *
 * @param props See CompanyInstructionsProps.
 * @returns The editor and the versions.
 * Rendered by: CompassAdminPage.tsx
 */
export function CompanyInstructions({ versions, readOnly, onSave }: CompanyInstructionsProps) {
  const inForce = versions[0]?.text ?? DEFAULT_COMPASS_CHAT_INSTRUCTION;
  const [text, setText] = useState(inForce);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  /** Saves what is in the box as a new version. */
  function save() {
    setMessage(null);
    startTransition(async () => {
      const result = await onSave(text, note);
      setMessage(result.ok ? 'Saved. It applies within a minute.' : result.error);
      if (result.ok) setNote('');
    });
  }

  return (
    <section
      aria-label="Compass AI instruction"
      className="flex flex-col gap-4 rounded-card border border-ui-border bg-ui-surface p-6"
    >
      <h2 className="text-[18px] font-semibold text-ui-heading">Compass AI instruction</h2>
      <p className="text-helper text-ui-muted">
        Sent to Compass with every private chat. It applies to the next message without a redeploy
        and never reaches the Answer assistant.
      </p>
      <Textarea
        label="Instructions"
        rows={6}
        counter
        maxLength={COMPASS_LIMITS.companyInstructions}
        value={text}
        disabled={readOnly}
        onChange={(event) => setText(event.target.value)}
      />
      <Input
        label="Note about this version (optional)"
        maxLength={200}
        value={note}
        disabled={readOnly}
        onChange={(event) => setNote(event.target.value)}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} disabled={readOnly || pending || text.trim() === inForce.trim()}>
          {pending ? 'Saving…' : 'Save new version'}
        </Button>
        <Button
          variant="secondary"
          disabled={readOnly || pending || text === DEFAULT_COMPASS_CHAT_INSTRUCTION}
          onClick={() => {
            setMessage(null);
            startTransition(async () => {
              const result = await onSave(
                DEFAULT_COMPASS_CHAT_INSTRUCTION,
                'Reset to built-in default',
              );
              setMessage(result.ok ? 'Reset to the built-in default.' : result.error);
              if (result.ok) setText(DEFAULT_COMPASS_CHAT_INSTRUCTION);
            });
          }}
        >
          Reset to default
        </Button>
        {message && (
          <p role="status" className="text-helper text-ui-muted">
            {message}
          </p>
        )}
      </div>
      {versions.length > 0 && (
        <ol aria-label="Versions" className="flex flex-col divide-y divide-ui-border text-[13px]">
          {versions.map((version, index) => (
            <li key={version.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="min-w-0 flex-1 text-ui-text">
                {version.createdAt.slice(0, 16).replace('T', ' ')} UTC
                {version.authorName ? `, ${version.authorName}` : ''}
                {version.note ? `: ${version.note}` : ''}
                {index === 0 ? ' (in force)' : ''}
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={readOnly || version.text === text}
                onClick={() => setText(version.text)}
              >
                Put in the editor
              </Button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
