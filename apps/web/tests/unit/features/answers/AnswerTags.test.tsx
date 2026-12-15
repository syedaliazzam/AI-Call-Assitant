/**
 * Tests for apps/web/src/features/answers/AnswerTags.tsx (ADR-0193), from its markup: a protocol v2 reply of type
 * "other" with a moment shows the moment's name ("Statement", "Invitation to comment") instead of "Other"; a reply
 * with no moment (protocol v1, or a saved answer) and a question type keep their usual labels.
 */
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AnswerTags } from '@/features/answers/AnswerTags';

describe('AnswerTags with a moment (ADR-0193)', () => {
  it('names the moment for a reply of type other', () => {
    const html = renderToString(
      <AnswerTags
        meta={{ type: 'other', target: 'call', source: 'general', moment: 'invite' }}
        sessionType="regular"
      />,
    );
    expect(html).toContain('Invitation to comment');
  });

  it('keeps the usual label with no moment, and for a question type', () => {
    const plain = renderToString(
      <AnswerTags
        meta={{ type: 'other', target: 'call', source: 'general' }}
        sessionType="regular"
      />,
    );
    expect(plain).not.toContain('Invitation to comment');
    expect(plain).not.toContain('Statement');
    const concept = renderToString(
      <AnswerTags
        meta={{ type: 'concept', target: 'call', source: 'general', moment: 'question' }}
        sessionType="regular"
      />,
    );
    expect(concept).not.toContain('Question to');
  });
});
