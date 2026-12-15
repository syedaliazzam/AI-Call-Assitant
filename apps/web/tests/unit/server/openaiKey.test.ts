/**
 * Reads the source tree (apps/web/src, app and scripts) for ADR-0163: Compass's OpenAI key appears only in Compass's
 * server code (src/server/compass), and no answer code imports anything from it. ADR-0191: the live answers' own key
 * (OPENAI_LIVE_API_KEY) is read only in src/server/env.ts, OpenAI's address appears only in Compass and
 * src/server/openaiLive.ts, and the two never import each other. Comments naming ADRs are fine: only the keys'
 * names and the host are looked for.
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

describe("Compass's OpenAI key is Compass's alone (ADR-0163, ADR-0191)", () => {
  /**
   * Every source file the guard reads.
   *
   * @returns Paths relative to apps/web.
   */
  const sources = () => ['src', 'app', 'scripts'].flatMap(filesUnder);

  it("names Compass's key nowhere else", () => {
    const users = sources()
      .filter((file) => !file.startsWith('src/server/compass/'))
      .filter((file) => /OPENAI_API_KEY/.test(textOf(file)));
    expect(users).toEqual([]);
  });

  it('ADR-0191: reads the live key in server/env.ts only, and names the host only in Compass and openaiLive.ts', () => {
    expect(sources().filter((file) => /OPENAI_LIVE_API_KEY/.test(textOf(file)))).toEqual([
      'src/server/env.ts',
    ]);
    const hosts = sources()
      .filter((file) => !file.startsWith('src/server/compass/'))
      .filter((file) => /api\.openai\.com/.test(textOf(file)));
    expect(hosts).toEqual(['src/server/openaiLive.ts']);
  });

  it('ADR-0191: keeps Compass and the live OpenAI provider apart', () => {
    expect(textOf('src/server/openaiLive.ts')).not.toMatch(/from\s+['"][^'"]*compass/);
    const compassImporters = filesUnder('src/server/compass').filter((file) =>
      /from\s+['"][^'"]*openaiLive/.test(textOf(file)),
    );
    expect(compassImporters).toEqual([]);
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
        'openaiLive',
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
