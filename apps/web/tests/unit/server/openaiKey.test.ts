/**
 * Reads the source tree (apps/web/src, app and scripts) for ADR-0163: the OpenAI key and OpenAI's address appear
 * only in Compass's server code (src/server/compass), and no answer code imports anything from it, so no answer
 * path can call OpenAI. Comments naming ADRs are fine: only the key's name and the host are looked for.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** apps/web. */
const WEB = path.resolve(__dirname, '../../..');

/**
 * Every TypeScript or script file under a folder.
 *
 * @param folder The folder (missing: none).
 * @returns Paths relative to apps/web, with forward slashes.
 */
function filesUnder(folder: string): string[] {
  const root = path.join(WEB, folder);
  if (!existsSync(root)) return [];
  if (statSync(root).isFile()) return [folder];
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx|mts|mjs|js)$/.test(entry.name))
    .map((entry) =>
      path.relative(WEB, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'),
    );
}

/**
 * A file's text.
 *
 * @param file Its path relative to apps/web.
 * @returns The text.
 */
const textOf = (file: string) => readFileSync(path.join(WEB, file), 'utf8');

describe("OpenAI belongs to Compass's server code alone (ADR-0163)", () => {
  it('names the key and the host nowhere else', () => {
    const users = ['src', 'app', 'scripts']
      .flatMap(filesUnder)
      .filter((file) => !file.startsWith('src/server/compass/'))
      .filter((file) => /OPENAI_API_KEY|api\.openai\.com/.test(textOf(file)));
    expect(users).toEqual([]);
  });

  it('keeps every answer path free of Compass', () => {
    const answerFiles = [
      ...filesUnder('app/api/answer'),
      ...filesUnder('app/api/ask'),
      ...[
        'prompt',
        'claude',
        'gemini',
        'groq',
        'kite-chat',
        'ask',
        'modelAccess',
        'providerStream',
      ].map((name) => `src/server/${name}.ts`),
    ];
    expect(answerFiles.length).toBeGreaterThan(8);
    const importers = answerFiles.filter((file) =>
      /from\s+['"][^'"]*server\/compass|from\s+['"]\.{1,2}\/compass|import\(['"][^'"]*compass/.test(
        textOf(file),
      ),
    );
    expect(importers).toEqual([]);
  });
});
