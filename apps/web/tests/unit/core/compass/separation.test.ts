/**
 * Reads the sources for ADR-0164's separation: the answer path imports nothing of Compass (so Compass documents can
 * never reach it), and Compass's server code imports no Anthropic or answer-model code (ADR-0196: except
 * src/server/claude.ts, the one Claude client, for the side chat).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { toSessionContext } from '@/core/answer/warm';
import type { Session } from '@/core/storage/types';

/** apps/web. */
const WEB = path.resolve(__dirname, '../../../..');

/**
 * The TypeScript files under a path.
 *
 * @param from A folder or a file.
 * @returns Paths.
 */
function files(from: string): string[] {
  const root = path.join(WEB, from);
  if (!existsSync(root)) return [];
  if (statSync(root).isFile()) return [root];
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/**
 * What a file imports.
 *
 * @param file The file.
 * @returns The module names.
 */
const imports = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/from '([^']+)'|import\('([^']+)'\)/g)].map(
    (match) => match[1] ?? match[2] ?? '',
  );

describe('the answer path', () => {
  const answerFiles = [
    'src/core/answer',
    'src/core/documents',
    'src/core/storage/documents.ts',
    'src/core/notes/generate.ts',
    'src/core/review/ask.ts',
    'src/core/screenshot',
    'src/features/live/useLiveAnswers.ts',
    'src/features/live/useAutoAnswer.ts',
    'app/api/answer',
    'app/api/summary',
    'app/api/memory',
    'app/api/notes',
    'app/api/ask',
    'src/server/prompt.ts',
    'src/server/claude.ts',
    'src/server/gemini.ts',
    'src/server/groq.ts',
    'src/server/kite-chat.ts',
    'src/server/summary.ts',
    'src/server/notes.ts',
    'src/server/validate.ts',
    'src/server/prompts',
  ].flatMap(files);

  it('imports nothing of Compass', () => {
    expect(answerFiles.length).toBeGreaterThan(30);
    const found = answerFiles.flatMap((file) =>
      imports(file)
        .filter((name) => /compass/i.test(name))
        .map((name) => `${path.relative(WEB, file)} -> ${name}`),
    );
    expect(found).toEqual([]);
  });

  it('never reads the Compass stores', () => {
    const found = answerFiles.filter((file) =>
      /compass(Documents|States|Results|Templates|Digest)/.test(readFileSync(file, 'utf8')),
    );
    expect(found).toEqual([]);
  });

  it('sends nothing of a session’s Compass setup with an answer', () => {
    const session = {
      id: 's',
      type: 'regular',
      company: 'Northwind',
      role: 'Pilot',
      description: '',
      instructions: '',
      preferences: {
        language: 'en',
        model: 'fast',
        style: { format: 'bullets', length: 'short', tone: 'simple' },
        keyTerms: '',
      },
      compass: {
        enabled: true,
        meetingType: 'sales',
        goal: 'COMPASS GOAL',
        ask: 'COMPASS WISH',
        goals: [
          {
            id: 'g',
            title: 'COMPASS TITLE',
            kind: 'learn',
            doneWhen: 'COMPASS DONE WHEN, in some words.',
            completedBy: 'them',
            source: { kind: 'document', file: 'COMPASS FILE', quote: 'COMPASS QUOTE' },
            priority: 0,
          },
        ],
        plan: {
          talkingPoints: [],
          keyTerms: ['COMPASS TERM'],
          confirmed: true,
          edits: { added: 0, removed: [], changed: [] },
        },
        instructions: 'COMPASS HELP',
        docIds: ['COMPASS DOC'],
      },
      compassDigest: { fingerprint: 'f', text: 'COMPASS DIGEST', createdAt: 1 },
    } as unknown as Session;
    expect(JSON.stringify(toSessionContext(session, []))).not.toContain('COMPASS');
  });
});

describe("Compass's server code", () => {
  it('imports no answer model and no Anthropic code', () => {
    const found = [...files('src/server/compass'), ...files('app/api/compass')].flatMap((file) =>
      imports(file)
        .filter((name) =>
          /anthropic|\/claude$|\/gemini$|\/groq$|\/prompt$|providerStream|\/prompts\/|modelAccess/.test(
            name,
          ),
        )
        // Its own prompt file.
        .filter((name) => name !== './prompt' && name !== '@/server/compass/prompt')
        // ADR-0196: the side chat calls Claude, only through the one Claude client (never the answers' prompts,
        // models, model access or provider code).
        .filter((name) => name !== '@/server/claude')
        .map((name) => `${path.relative(WEB, file)} -> ${name}`),
    );
    expect(found).toEqual([]);
  });
});
