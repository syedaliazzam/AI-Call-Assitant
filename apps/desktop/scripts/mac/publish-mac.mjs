/**
 * File: apps/desktop/scripts/mac/publish-mac.mjs
 * Purpose: Publishes a Mac build to the Mac app's own update channel (ADR-0109 §3): the fixed release tag
 *          `mac-latest` in Zainpak123/kite-releases, marked as a pre-release so it is never GitHub's
 *          "latest" release (the Windows updater and the download links read that one).
 *          Steps (ADR-0185, P-14: nothing is deleted until the new feed is proven and Macs had time to finish):
 *            1. checks the folder: latest-mac.yml, the zip it names (SHA-512 must match), its .blockmap and
 *               the .dmg of the same version;
 *            2. reads the live feed: which zip Macs update from now (the "previous" version) and the files;
 *            3. creates `mac-latest` if it does not exist yet;
 *            4. uploads the zip, the blockmap and the dmg (replacing files of the same name);
 *            5. uploads latest-mac.yml LAST, so the updater never sees a version whose zip is not there;
 *            6. safety check: the live feed names the new zip, which is in the release, fully uploaded, with
 *               the size the feed lists and the local size, and its blockmap is there. If not: nothing is
 *               deleted, and the script fails;
 *            7. waits the grace period (--grace-minutes, default 10), so a Mac that read the previous feed a
 *               moment ago can finish downloading the previous files;
 *            8. the safety check again, right before deleting;
 *            9. deletes the older files, KEEPING the previous version's zip and blockmap (a Mac on the
 *               previous version downloads only the changed blocks, and the previous version stays there to
 *               roll back to). Only versions before the previous one, and the previous dmg, go.
 *          Usage: node apps/desktop/scripts/mac/publish-mac.mjs <folder> [--dry-run] [--grace-minutes=<n>]
 *          --dry-run checks the folder, reads the live release when it can (public, no token needed) and
 *          prints every step it would take, in order, with the files it would keep and delete; it changes
 *          nothing.
 *          Only after the real-Mac test passes (docs/testing/mac-release-test.md).
 * Used by: .github/workflows/mac-build.yml (dry run and publish); the developer
 * Depends on: the GitHub CLI (gh; signed in as the releases repository's owner, or GH_TOKEN; on the developer's
 *             laptop at C:\Program Files\GitHub CLI\gh.exe, or set GH=<path>) for the writes; GitHub's public
 *             REST API (fetch) for the reads; node:child_process, node:fs, scripts/mac/lib.mjs
 * Architecture: docs/decisions/ADR-0109-macos-internal-release.md §3; ADR-0185
 *
 * Prints file names, sizes, the version and outcomes only. Never prints a token.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { feedCheck, planCleanup, readUpdateInfo, sha512Base64 } from './lib.mjs';

/** The releases-only repository the installed apps update from (ADR-0028). */
const REPO = 'Zainpak123/kite-releases';
/** The Mac channel's fixed tag (electron-builder.yml mac.publish, install-mac.sh). */
const TAG = 'mac-latest';
/** ADR-0185: the default wait between the new feed going live and deleting older files, minutes. */
const DEFAULT_GRACE_MINUTES = 10;

/**
 * The GitHub CLI to run: GH if set, else the Windows install path when it exists, else `gh` on PATH.
 *
 * @returns {string} The program.
 */
function ghProgram() {
  if (process.env.GH) return process.env.GH;
  const windows = 'C:\\Program Files\\GitHub CLI\\gh.exe';
  return existsSync(windows) ? windows : 'gh';
}

/**
 * Runs gh and returns what it printed.
 *
 * @param {string[]} args The arguments.
 * @returns {string} Its output.
 */
function gh(args) {
  return execFileSync(ghProgram(), args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/**
 * Reads from GitHub's REST API: through gh first (signed in on the laptop; GH_TOKEN in the workflow), and,
 * when gh cannot (no gh or no sign-in, as in the workflow's dry run), without a token (the releases
 * repository is public).
 *
 * @param {string} apiPath The path under https://api.github.com/.
 * @param {string} accept  The Accept header.
 * @returns {Promise<{ status: number, text: string }>} The HTTP status (200, or 404 when there is no such
 *          thing) and the body.
 * @throws Error when neither way could read it.
 */
async function apiGet(apiPath, accept) {
  try {
    return { status: 200, text: gh(['api', '-H', `Accept: ${accept}`, apiPath]) };
  } catch (error) {
    // gh prints "HTTP 404" for a missing release; anything else falls back to a read without a token.
    const stderr = String(/** @type {{ stderr?: unknown }} */ (error).stderr ?? '');
    if (/HTTP 404/.test(stderr)) return { status: 404, text: '' };
  }
  const response = await fetch(`https://api.github.com/${apiPath}`, {
    headers: { Accept: accept, 'User-Agent': 'kite-publish-mac' },
  });
  if (response.status !== 200 && response.status !== 404) {
    throw new Error(`reading ${apiPath}: HTTP ${response.status}`);
  }
  return { status: response.status, text: response.status === 200 ? await response.text() : '' };
}

/**
 * The release's files and live update file, read from GitHub's API (not a cached download address).
 *
 * @returns {Promise<{ exists: boolean, assets: { id: number, name: string, size: number, state: string }[],
 *          feed: { version: string, path: string, sha512: string, files: { url: string, sha512: string,
 *          size: number }[] } | null }>} Whether the release exists, its files, and its latest-mac.yml (null
 *          when it has none).
 * @throws Error when the release cannot be read.
 */
async function readRelease() {
  const response = await apiGet(
    `repos/${REPO}/releases/tags/${TAG}`,
    'application/vnd.github+json',
  );
  if (response.status === 404) return { exists: false, assets: [], feed: null };
  const release =
    /** @type {{ assets: { id: number, name: string, size: number, state: string }[] }} */ (
      JSON.parse(response.text)
    );
  const assets = release.assets.map(({ id, name, size, state }) => ({ id, name, size, state }));
  const yml = assets.find((asset) => asset.name === 'latest-mac.yml');
  if (!yml) return { exists: true, assets, feed: null };
  const file = await apiGet(`repos/${REPO}/releases/assets/${yml.id}`, 'application/octet-stream');
  if (file.status !== 200) throw new Error('reading latest-mac.yml: not found');
  return { exists: true, assets, feed: readUpdateInfo(file.text) };
}

/**
 * The safety check (ADR-0185): reads the release again and checks the live feed.
 *
 * @param {{ version: string, zipName: string, zipSize: number }} expected What was just published.
 * @returns {Promise<{ ok: true, assets: { name: string }[] } | { ok: false, reason: string }>} ok with the
 *          release's files, or the problem.
 */
async function checkLiveFeed(expected) {
  const live = await readRelease();
  if (!live.feed) return { ok: false, reason: 'the release has no latest-mac.yml' };
  const result = feedCheck(live.feed, live.assets, expected);
  return result.ok ? { ok: true, assets: live.assets } : result;
}

/**
 * Checks the build folder and returns the files to publish, in upload order.
 *
 * @param {string} folder The folder with the build.
 * @returns {Promise<{ version: string, uploads: string[], yml: string, zip: string }>} The version, the files to
 *          upload before the update file, the update file, and the zip.
 * @throws Error describing the first problem found.
 */
async function checkFolder(folder) {
  const yml = path.join(folder, 'latest-mac.yml');
  if (!existsSync(yml)) throw new Error('no latest-mac.yml in that folder');
  const info = readUpdateInfo(readFileSync(yml, 'utf8'));
  const zip = path.join(folder, info.path);
  if (!info.path.endsWith('.zip') || !existsSync(zip)) {
    throw new Error(`latest-mac.yml names ${info.path}, which is not a zip in that folder`);
  }
  if ((await sha512Base64(zip)) !== info.sha512) {
    throw new Error(`${info.path} does not match the SHA-512 in latest-mac.yml`);
  }
  const blockmap = `${zip}.blockmap`;
  if (!existsSync(blockmap)) throw new Error(`no ${path.basename(blockmap)}`);
  const dmg = path.join(folder, `Paramount-AI-${info.version}-universal.dmg`);
  if (!existsSync(dmg)) throw new Error(`no ${path.basename(dmg)}`);
  return { version: info.version, uploads: [zip, blockmap, dmg], yml, zip };
}

/**
 * Reads --grace-minutes=<n>.
 *
 * @param {string[]} args The command line.
 * @returns {number} The minutes (default DEFAULT_GRACE_MINUTES).
 * @throws Error for a value that is not a whole number from 0 to 60.
 */
function graceMinutes(args) {
  const arg = args.find((value) => value.startsWith('--grace-minutes='));
  if (!arg) return DEFAULT_GRACE_MINUTES;
  const minutes = Number(arg.slice('--grace-minutes='.length));
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 60) {
    throw new Error('--grace-minutes must be a whole number from 0 to 60');
  }
  return minutes;
}

/**
 * Checks, then publishes (or, with --dry-run, says what it would do, in order).
 *
 * @param {string[]} args The command line after the script's name.
 * @returns {Promise<number>} The exit code.
 */
async function main(args) {
  const folder = args.find((arg) => !arg.startsWith('--'));
  const dryRun = args.includes('--dry-run');
  if (!folder) {
    console.error(
      'usage: node publish-mac.mjs <folder with the Mac build> [--dry-run] [--grace-minutes=<n>]',
    );
    return 2;
  }
  const grace = graceMinutes(args);
  const { version, uploads, yml, zip } = await checkFolder(path.resolve(folder));
  console.log(`Paramount AI ${version} for Mac: checks passed`);
  for (const file of [...uploads, yml]) {
    console.log(`  ${path.basename(file)} (${statSync(file).size} bytes)`);
  }
  const newNames = [...uploads, yml].map((file) => path.basename(file));
  const expected = { version, zipName: path.basename(zip), zipSize: statSync(zip).size };

  // Step 2: the live feed before this publish names the previous version, whose zip and blockmap are kept.
  /** @type {Awaited<ReturnType<typeof readRelease>> | null} */
  let before = null;
  try {
    before = await readRelease();
  } catch (error) {
    if (!dryRun) throw error;
    console.log(
      `(could not read the live release: ${error instanceof Error ? error.message : error})`,
    );
  }
  const previousZip = before?.feed?.path ?? null;
  console.log(
    `live feed now: ${before?.feed ? `${before.feed.version} (${previousZip})` : 'none'}`,
  );

  if (dryRun) {
    // What the release would hold after step 5 (the new files replace any of the same name).
    const after = [...new Set([...(before?.assets.map((asset) => asset.name) ?? []), ...newNames])];
    const plan = planCleanup(
      after,
      newNames,
      previousZip === expected.zipName ? null : previousZip,
    );
    console.log('dry run: the steps, in order (nothing is changed):');
    console.log(
      `  1. ${before?.exists === false ? `create ${TAG} (pre-release)` : `${TAG} exists`}`,
    );
    console.log(`  2. upload ${newNames.filter((name) => name !== 'latest-mac.yml').join(', ')}`);
    console.log('  3. upload latest-mac.yml LAST (the update goes live for Macs here)');
    console.log(
      `  4. safety check: the feed names ${expected.zipName} (${expected.zipSize} bytes) and it is in the release with that size and its blockmap; otherwise stop and delete nothing`,
    );
    console.log(`  5. wait ${grace} minute(s) (grace period for Macs mid-download)`);
    console.log('  6. the safety check again');
    console.log(`  7. keep: ${plan.keep.join(', ') || 'none'}`);
    console.log(`     delete: ${plan.remove.join(', ') || 'nothing'}`);
    console.log('  8. set the release notes to the new version');
    return 0;
  }

  if (!before?.exists) {
    // A pre-release is never GitHub's "latest" release, which the Windows updater and download links use.
    gh([
      'release',
      'create',
      TAG,
      '-R',
      REPO,
      '--prerelease',
      '--title',
      'Paramount AI for Mac',
      '--notes',
      'The current Mac version. Install: see Paramount AI → Download for Mac.',
    ]);
    console.log(`created ${TAG} (pre-release)`);
  }
  gh(['release', 'upload', TAG, ...uploads, '-R', REPO, '--clobber']);
  console.log('uploaded the zip, blockmap and dmg');
  gh(['release', 'upload', TAG, yml, '-R', REPO, '--clobber']);
  console.log('uploaded latest-mac.yml (the update is now live for Macs)');

  const first = await checkLiveFeed(expected);
  if (!first.ok) {
    console.error(`SAFETY CHECK FAILED: ${first.reason}. Nothing was deleted.`);
    return 1;
  }
  console.log(
    `safety check passed: the feed names ${expected.zipName}, present with the right size`,
  );
  if (grace > 0) {
    console.log(`waiting ${grace} minute(s) before removing older files (Macs mid-download)`);
    await new Promise((done) => setTimeout(done, grace * 60_000));
  }
  const second = await checkLiveFeed(expected);
  if (!second.ok) {
    console.error(`SAFETY CHECK FAILED after the wait: ${second.reason}. Nothing was deleted.`);
    return 1;
  }
  const plan = planCleanup(
    second.assets.map((asset) => asset.name),
    newNames,
    previousZip === expected.zipName ? null : previousZip,
  );
  console.log(`keeping: ${plan.keep.join(', ')}`);
  for (const name of plan.remove) {
    gh(['release', 'delete-asset', TAG, name, '-R', REPO, '--yes']);
    console.log(`removed ${name}`);
  }
  gh([
    'release',
    'edit',
    TAG,
    '-R',
    REPO,
    '--notes',
    `Paramount AI ${version} for Mac (the current Mac version).`,
  ]);
  console.log('done');
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    console.error(`publish-mac: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  },
);
