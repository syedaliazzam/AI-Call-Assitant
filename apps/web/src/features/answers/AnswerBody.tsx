/**
 * File: apps/web/src/features/answers/AnswerBody.tsx
 * Purpose: Shows an answer's text, as it streams, the same way everywhere: for the call, the answer
 *          line, bullets (or, in the "Read it out" format, spoken paragraphs: ADR-0156), code blocks with
 *          Copy, what to say and the private note (ADR-0156: never a Tip), with
 *          anything the claim check could not find underlined and a private "check before saying"
 *          line; for a private (Ask Kite) answer, paragraphs, lists and code blocks.
 * Used by: src/features/live/AnswerPanel.tsx, src/features/live/CompactView.tsx,
 *          src/features/review/ConversationSection.tsx, src/features/ask-kite/AskKitePage.tsx
 * Depends on: src/core/answer (format.ts, markdown.ts, claimCheck.ts), @kite/shared (AnswerTarget)
 * Architecture: docs/decisions/ADR-0030-ask-kite-and-adaptive-answers.md; ADR-0181 (the answer line is a bold
 *               opening sentence at body size, never a title; the private note is labelled "Note:" and comes last)
 *
 * Answer text is rendered as text, never as HTML, so nothing in an answer can become markup. It is
 * only rendered (and copied when the user asks); never logged.
 */
'use client';

import type { AnswerTarget } from '@kite/shared';
import { useState } from 'react';
import { claimSegments } from '@/core/answer/claimCheck';
import { labelOf, splitAnswer, type AnswerFormat } from '@/core/answer/format';
import { inlinePieces, markdownBlocks } from '@/core/answer/markdown';

/**
 * Text sizes for each place an answer is shown. ADR-0181: the answer line uses the body size in bold (it is the
 * opening sentence to say, not a title); headline is the size of a private answer's Markdown headings.
 */
const SIZES = {
  panel: { headline: 'text-[19px] font-bold', body: 'text-[15px]', small: 'text-[13px]' },
  overlay: { headline: 'text-[17px] font-bold', body: 'text-[16px]', small: 'text-[13px]' },
  review: { headline: 'text-[13px] font-semibold', body: 'text-[13px]', small: 'text-[13px]' },
  chat: { headline: 'text-[15px] font-semibold', body: 'text-[15px]', small: 'text-[13px]' },
} as const;

/** Why a claim is underlined. */
const CLAIM_TITLE = 'Not found in your documents or the call. Check before saying.';

/** Props for AnswerBody. */
export interface AnswerBodyProps {
  /** The answer's text so far. */
  text: string;
  /** True when no more text will come (v1.1.0): a short one-line answer can then be cut too. */
  finished?: boolean;
  /** Who it is for; 'kite' shows it as a private answer. Absent: for the call. */
  target?: AnswerTarget;
  /** Words the claim check could not find; each is underlined. */
  claims?: readonly string[];
  /** Where it is shown (sets the text sizes). */
  size: keyof typeof SIZES;
  /** The screen-reader name of the answer line (tests and assistive tools read it). */
  headlineLabel?: string;
  /**
   * Starts the answer line with a bold "Answer:" (v1.0.3, reference card): the words to say first
   * are marked as such. For the call only; a private answer has no answer line.
   */
  answerLabel?: boolean;
  /** Hides the placeholder before the first word (a failed answer has its own message). */
  hideEmptyHeadline?: boolean;
  /**
   * ADR-0121: the reply reached its output-token limit, so its end is missing: an "Answer cut off" line
   * follows the text (a code block left open still shows as a code block).
   */
  cutOff?: boolean;
  /** Puts text on the clipboard (tests pass a fake). */
  copy?: (text: string) => Promise<void>;
  /**
   * ADR-0156: the user's answer format for this answer, when known. 'paragraph' ("Read it out") shows spoken
   * paragraphs with no bullets; the others show an answer line and bullets. Absent: answer line and bullets.
   */
  format?: AnswerFormat;
}

/**
 * A line with its claims underlined.
 *
 * @param props.text   The line.
 * @param props.claims The words to underline.
 * @returns The line.
 * Rendered by: AnswerBody
 */
function ClaimText({
  text,
  claims,
}: {
  /** The line. */
  text: string;
  /** The words to underline. */
  claims: readonly string[];
}) {
  return (
    <>
      {claimSegments(text, claims).map((segment, i) =>
        segment.claim ? (
          <span
            key={i}
            data-claim
            title={CLAIM_TITLE}
            className="underline decoration-ui-warning decoration-dotted decoration-2 underline-offset-2"
          >
            {segment.text}
          </span>
        ) : (
          <span key={i}>{segment.text}</span>
        ),
      )}
    </>
  );
}

/**
 * ADR-0133: a line of an answer that gives several questions one line each: its short label in bold, then
 * its words (with their claims underlined). A line with no label is shown as it is.
 *
 * @param props.text   The line.
 * @param props.claims The words to underline.
 * @returns The line.
 * Rendered by: AnswerBody
 */
function LabelledText({
  text,
  claims,
}: {
  /** The line. */
  text: string;
  /** The words to underline. */
  claims: readonly string[];
}) {
  const parts = labelOf(text);
  if (!parts) return <ClaimText text={text} claims={claims} />;
  return (
    <>
      <span className="mr-1 font-semibold text-ui-heading">{parts.label}:</span>
      <ClaimText text={parts.text} claims={claims} />
    </>
  );
}

/** ADR-0133: what the "Also asked" line says after the questions, so the user knows to press again. */
export const ALSO_ASKED_HINT = 'press Answer again for these.';

/**
 * A code block with its own Copy button.
 *
 * @param props.language The language it names ('' when none).
 * @param props.text     The code.
 * @param props.copy     Puts text on the clipboard.
 * @returns The block.
 * Rendered by: AnswerBody
 */
function CodeBlock({
  language,
  text,
  copy,
}: {
  /** The language it names. */
  language: string;
  /** The code. */
  text: string;
  /** Puts text on the clipboard. */
  copy: (text: string) => Promise<void>;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <figure className="mt-2 border border-ui-border bg-ui-band">
      <figcaption className="flex items-center justify-between gap-2 border-b border-ui-border px-2 py-0.5 text-[13px] text-ui-muted">
        <span>{language || 'code'}</span>
        <button
          type="button"
          className="px-1 py-0.5 font-sans font-semibold hover:text-ui-text focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] pointer-coarse:min-h-11 [-webkit-app-region:no-drag]"
          onClick={() => {
            void copy(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1_500);
            });
          }}
        >
          {copied ? 'Copied' : 'Copy code'}
        </button>
      </figcaption>
      {/* tabIndex: a keyboard user can scroll long lines. */}
      <pre tabIndex={0} className="overflow-x-auto p-2 text-[13px] leading-5 text-ui-text">
        <code>{text}</code>
      </pre>
    </figure>
  );
}

/**
 * A private answer's line, with its bold and inline code.
 *
 * @param props.text The line.
 * @returns The line.
 * Rendered by: PrivateAnswer
 */
function InlineText({
  text,
}: {
  /** The line. */
  text: string;
}) {
  return (
    <>
      {inlinePieces(text).map((piece, i) =>
        piece.style === 'bold' ? (
          <strong key={i} className="font-semibold text-ui-heading">
            {piece.text}
          </strong>
        ) : piece.style === 'code' ? (
          <code key={i} className="rounded-control bg-ui-band px-1 text-[0.9em]">
            {piece.text}
          </code>
        ) : (
          <span key={i}>{piece.text}</span>
        ),
      )}
    </>
  );
}

/**
 * A private answer: free in shape, read by the user and not said.
 *
 * @param props See AnswerBodyProps.
 * @param props.copyText Puts text on the clipboard.
 * @returns The blocks.
 * Rendered by: AnswerBody
 */
function PrivateAnswer({
  text,
  size,
  copyText,
}: Pick<AnswerBodyProps, 'text' | 'size'> & {
  /** Puts text on the clipboard. */
  copyText: (text: string) => Promise<void>;
}) {
  const sizes = SIZES[size];
  return (
    <div
      aria-label="Private answer"
      className={`flex flex-col gap-2 leading-relaxed ${sizes.body}`}
    >
      {markdownBlocks(text).map((block, i) => {
        if (block.kind === 'code') {
          return <CodeBlock key={i} language={block.language} text={block.text} copy={copyText} />;
        }
        if (block.kind === 'heading') {
          return (
            <h3 key={i} className={`font-semibold text-ui-heading ${sizes.headline}`}>
              <InlineText text={block.text} />
            </h3>
          );
        }
        if (block.kind === 'list') {
          const List = block.ordered ? 'ol' : 'ul';
          return (
            <List
              key={i}
              className={`space-y-1 pl-5 ${block.ordered ? 'list-decimal' : 'list-disc'}`}
            >
              {block.items.map((item, j) => (
                <li key={j}>
                  <InlineText text={item} />
                </li>
              ))}
            </List>
          );
        }
        return (
          <p key={i}>
            <InlineText text={block.text} />
          </p>
        );
      })}
    </div>
  );
}

/** ADR-0121: the words of the cut-off line. */
export const ANSWER_CUT_OFF_TEXT =
  'Answer cut off: it reached its length limit, so the end is missing.';

/**
 * ADR-0121: the line under an answer whose reply reached its output-token limit.
 *
 * @param props.size Where it is shown (sets the text size).
 * @returns The line.
 * Rendered by: AnswerBody
 */
function CutOffLine({
  size,
}: {
  /** Where it is shown. */
  size: keyof typeof SIZES;
}) {
  return (
    <p
      role="note"
      aria-label="Answer cut off"
      className={`mt-2 text-ui-warning ${SIZES[size].small}`}
    >
      {ANSWER_CUT_OFF_TEXT}
    </p>
  );
}

/**
 * An answer's text.
 *
 * @param props See AnswerBodyProps.
 * @returns The answer.
 * Rendered by: AnswerPanel.tsx, CompactView.tsx, ConversationSection.tsx, AskKitePage.tsx
 */
export function AnswerBody(props: AnswerBodyProps) {
  const { text, size, claims = [] } = props;
  const copy = props.copy ?? ((value: string) => navigator.clipboard.writeText(value));
  const sizes = SIZES[size];
  if (props.target === 'kite') {
    return text.trim() ? (
      <>
        <PrivateAnswer text={text} size={size} copyText={copy} />
        {props.cutOff && <CutOffLine size={size} />}
      </>
    ) : (
      <p className={`text-ui-muted ${sizes.body}`}>…</p>
    );
  }
  const { headline, bullets, layout, keySteps, code, complexity, say, note, alsoAsked, labelled } =
    splitAnswer(text, props.finished ?? false, props.format);
  // ADR-0133: several questions, one labelled line each: the labels in bold.
  const Line = labelled ? LabelledText : ClaimText;
  return (
    <>
      {!(props.hideEmptyHeadline && !headline) && (
        <h2
          aria-label={props.headlineLabel ?? 'Answer headline'}
          // ADR-0181: the first line is the opening sentence to say aloud, never a title: it reads as a bold
          // sentence at the body's size in every layout, with no heading size of its own. It stays an h2 so
          // screen readers can jump to the start of the answer.
          className={`leading-snug font-bold text-ui-heading [text-wrap:pretty] ${sizes.body}`}
        >
          {props.answerLabel && <span className="mr-1.5 font-extrabold">Answer:</span>}
          {headline ? <Line text={headline} claims={claims} /> : '…'}
        </h2>
      )}
      {layout === 'paragraphs' && bullets.length > 0 && (
        // ADR-0156: "Read it out": the paragraphs after the first, as plain spoken text with no bullets.
        <div
          aria-label="Answer details"
          className={`mt-2 flex flex-col gap-2 leading-snug text-ui-text ${sizes.body}`}
        >
          {bullets.map((paragraph, i) => (
            <p key={i}>
              <ClaimText text={paragraph} claims={claims} />
            </p>
          ))}
        </div>
      )}
      {keySteps && bullets.length > 0 && (
        <p className={`mt-2 font-semibold text-ui-heading ${sizes.body}`}>Key steps</p>
      )}
      {layout === 'bullets' && bullets.length > 0 && (
        <ul
          aria-label="Answer details"
          className={`mt-2 list-disc space-y-1 pl-5 leading-snug text-ui-text marker:text-ui-muted ${sizes.body}`}
        >
          {bullets.map((bullet, i) => (
            <li key={i}>
              <Line text={bullet} claims={claims} />
            </li>
          ))}
        </ul>
      )}
      {code.map((block, i) => (
        <CodeBlock key={i} language={block.language} text={block.text} copy={copy} />
      ))}
      {complexity && (
        <p aria-label="Complexity" className={`mt-2 leading-relaxed text-ui-text ${sizes.body}`}>
          <span className="mr-1 font-semibold text-ui-heading">Complexity:</span>
          <ClaimText text={complexity} claims={claims} />
        </p>
      )}
      {say && (
        <p aria-label="How to say it" className={`mt-2 leading-relaxed text-ui-text ${sizes.body}`}>
          <ClaimText text={say} claims={claims} />
        </p>
      )}
      {alsoAsked && (
        // ADR-0133: the questions left for the next press: not words to say, so muted.
        <p aria-label="Also asked" className={`mt-2.5 leading-relaxed text-ui-muted ${sizes.body}`}>
          <span className="mr-1 font-medium">Also asked:</span>
          {alsoAsked} <span className="text-ui-muted">({ALSO_ASKED_HINT})</span>
        </p>
      )}
      {note && (
        // For the user only, not to be said: set apart, smaller and muted, after the words to say (ADR-0181:
        // labelled "Note:", and never the first line).
        <p
          aria-label="Private note"
          className={`mt-2 border-t border-ui-border pt-1.5 italic text-ui-muted ${sizes.small}`}
        >
          <span className="mr-1 text-[13px] font-medium not-italic">Note:</span>
          {note}
        </p>
      )}
      {claims.length > 0 && (
        <p aria-label="Check before saying" className={`mt-2 text-ui-muted ${sizes.small}`}>
          <span className="mr-1 text-[13px] font-medium text-ui-warning">Check before saying</span>
          {claims.join(', ')}: not found in your documents or the call.
        </p>
      )}
      {props.cutOff && <CutOffLine size={size} />}
    </>
  );
}
