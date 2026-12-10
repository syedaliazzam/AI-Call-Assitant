/**
 * File: apps/web/scripts/make-brand.ts
 * Purpose: Makes Paramount AI's brand files from the designer's two images, without changing their
 *          shapes, colours or proportions: the white around them is made transparent, then they are
 *          trimmed, scaled and placed. Sources (ADR-0183, 8 Dec 2026), both on white, no transparency:
 *          - apps/web/public/images/new-logo.webp: the wide logo (the "P" mark, "Paramount AI" and
 *            "CALL ASSISTANT"), for the app;
 *          - apps/web/public/images/newthumbnail.webp: the "P" on a black rounded square, for every icon.
 *          Outputs:
 *          - apps/web/public/images/new-logo.png and newthumbnail.png: the two sources with a transparent
 *            background (full size, for anyone who needs the logo);
 *          - apps/web/public/images/logo-lockup.png: the wide logo, transparent and trimmed, 192 px
 *            tall; the app shows it (src/ui/brand.ts BRAND_LOGO_SRC);
 *          - apps/web/public/brand/: logo-mark.png (the "P" mark alone, transparent), favicon.ico
 *            (16, 32, 48), favicon.svg (the 256 px icon embedded: there is no vector logo yet),
 *            apple-touch-icon.png (180, square: iOS rounds it), icon-16/32/48/256.png (previews);
 *          - apps/desktop/build/: icon.ico (16–256, Windows app, taskbar and tray), icon.png (256, the
 *            window icon and the Mac menu bar), icon-512.png and icon-1024.png (Mac app icon, on
 *            Apple's icon grid).
 *          Usage: pnpm --filter web make-brand (the outputs are committed; run again only when the
 *          logo changes: overwrite the two source files and run it).
 * Used by: the "make-brand" script in apps/web/package.json (by hand)
 * Depends on: sharp (already installed with Next.js for image optimisation; loaded from
 *             Next.js's own dependencies, so it is not a separate dependency of Kite), node:fs
 * Architecture: docs/design/kite-ui-theme.md §7 (brand assets); ADR-0183 (this logo)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** apps/web. */
const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The images folder (sources and the app's logo). */
const IMAGES = path.join(WEB_DIR, 'public', 'images');
/** The wide logo (source): 1568 × 445, on white. */
const LOGO_SRC = path.join(IMAGES, 'new-logo.webp');
/** The icon (source): 400 × 400, the "P" on a black rounded square filling the image, white corners. */
const ICON_SRC = path.join(IMAGES, 'newthumbnail.webp');
/** The logo as the app shows it (src/ui/brand.ts BRAND_LOGO_SRC). */
const LOCKUP_OUT = path.join(IMAGES, 'logo-lockup.png');
/**
 * Where the "P" mark ends and the words begin in the wide logo, in px from its left edge (measured
 * on the 1568 px source: the mark and its shadow reach about 300, "Paramount" starts about 370).
 */
const MARK_RIGHT = 335;
/**
 * The icon's rounded square: its corner radius as a share of its side (measured on the 400 px source:
 * the black square fills the image, its corners have a radius of about 92 px).
 */
const ICON_RADIUS = 92 / 400;
/** Web outputs. */
const WEB_OUT = path.join(WEB_DIR, 'public', 'brand');
/** Desktop outputs. */
const DESKTOP_OUT = path.join(WEB_DIR, '..', 'desktop', 'build');

/** The part of sharp used here (it is Next.js's dependency, so its types are not imported). */
interface SharpImage {
  /** Scales the image. */
  resize(options: Record<string, unknown>): SharpImage;
  /** Cuts out a rectangle. */
  extract(region: { left: number; top: number; width: number; height: number }): SharpImage;
  /** Removes the plain (here: transparent) border around the picture. */
  trim(options?: Record<string, unknown>): SharpImage;
  /** Places images on this one. */
  composite(layers: { input: Buffer; left?: number; top?: number; blend?: string }[]): SharpImage;
  /** Gaussian blur (used to soften the cut-out's edge). */
  blur(sigma: number): SharpImage;
  /** Keeps one channel. */
  extractChannel(channel: number): SharpImage;
  /** Adds an alpha channel when there is none. */
  ensureAlpha(): SharpImage;
  /** Raw pixel output. */
  raw(): SharpImage;
  /** Encodes as PNG. */
  png(options?: Record<string, unknown>): SharpImage;
  /** The encoded bytes. */
  toBuffer(): Promise<Buffer>;
  /** The bytes with their size and channel count. */
  toBuffer(options: { resolveWithObject: true }): Promise<{
    /** Pixels. */
    data: Buffer;
    /** The image's size and layout. */
    info: {
      /** Width, px. */
      width: number;
      /** Height, px. */
      height: number;
      /** Channels per pixel (3 = RGB, 4 = RGBA). */
      channels: number;
    };
  }>;
}

/** sharp's factory. */
type Sharp = (
  input?: Buffer | string | Record<string, unknown>,
  options?: Record<string, unknown>,
) => SharpImage;

/** sharp, from Next.js's dependencies. */
const sharp = createRequire(createRequire(import.meta.url).resolve('next/package.json'))(
  'sharp',
) as Sharp;

/**
 * The wide logo with a transparent background.
 *
 * The art has soft edges (a glow and drop shadow 10–20 px wide) and a white ribbon in the mark that is
 * almost the background's white, so "remove all white" would cut the ribbon out. Instead:
 * 1. The background is flood-filled from the image's edges over near-white pixels (all channels
 *    ≥ 250: this never reaches the ribbon, which the glow separates from the background).
 * 2. It grows a few px further into the faint glow (≥ 238), so no white rim is left; 7 px is too
 *    little to eat into the ribbon (a lower threshold without that limit does).
 * 3. That mask is softened by a small blur, so the cut-out's edge is smooth rather than stepped.
 * 4. Right of the mark (the words, which have no white in them) the alpha is "colour to alpha" against
 *    white instead, which keeps the letters' anti-aliased edges exact on any background.
 *
 * @returns PNG bytes, the source's size.
 * Called from: main()
 */
async function transparentLogo(): Promise<Buffer> {
  const { data, info } = await sharp(LOGO_SRC).raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H, channels: C } = info;
  const atLeast = (i: number, t: number) =>
    data[i * C]! >= t && data[i * C + 1]! >= t && data[i * C + 2]! >= t;
  // 1. Flood fill (0 = background) from every edge pixel, with an explicit stack (no recursion limit).
  const mask = Buffer.alloc(W * H, 255);
  const stack: number[] = [];
  for (let x = 0; x < W; x++) stack.push(x, (H - 1) * W + x);
  for (let y = 0; y < H; y++) stack.push(y * W, y * W + W - 1);
  while (stack.length > 0) {
    const i = stack.pop()!;
    if (mask[i] === 0 || !atLeast(i, 250)) continue;
    mask[i] = 0;
    const x = i % W;
    if (x > 0) stack.push(i - 1);
    if (x < W - 1) stack.push(i + 1);
    if (i >= W) stack.push(i - W);
    if (i < (H - 1) * W) stack.push(i + W);
  }
  // 2. Grow into the faint glow, 7 px at most.
  let front: number[] = [];
  for (let i = 0; i < W * H; i++) if (mask[i] === 0) front.push(i);
  for (let step = 0; step < 7; step++) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % W;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (j >= 0 && j < W * H && mask[j] === 255 && atLeast(j, 238)) {
          mask[j] = 0;
          next.push(j);
        }
      }
    }
    front = next;
  }
  // 3. Soften the edge (never more opaque than the hard mask, so no white creeps back in).
  const soft = await sharp(mask, { raw: { width: W, height: H, channels: 1 } })
    .blur(1)
    .extractChannel(0)
    .raw()
    .toBuffer();
  const out = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    let r = data[i * C]!;
    let g = data[i * C + 1]!;
    let b = data[i * C + 2]!;
    let a = Math.min(soft[i]!, mask[i]!);
    if (i % W >= MARK_RIGHT) {
      // 4. Colour to alpha against white: the alpha is how far the pixel is from white, and its
      // colour is what, laid over white at that alpha, gives the original pixel.
      const alpha = Math.max(255 - r, 255 - g, 255 - b) / 255;
      a = Math.round(alpha * 255);
      if (alpha > 0) {
        r = Math.round((r - 255 * (1 - alpha)) / alpha);
        g = Math.round((g - 255 * (1 - alpha)) / alpha);
        b = Math.round((b - 255 * (1 - alpha)) / alpha);
      }
    }
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = a;
  }
  return sharp(out, { raw: { width: W, height: H, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * A rounded-square mask (white inside, transparent outside), drawn as a vector so its curved edges
 * are smooth at every size.
 *
 * @param size The square's side, px.
 * @returns SVG bytes (sharp draws them).
 * Called from: roundedIcon()
 */
function roundedMask(size: number): Buffer {
  const r = (size * ICON_RADIUS).toFixed(2);
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${r}" ry="${r}" fill="#fff"/></svg>`,
  );
}

/**
 * The icon at one size: the thumbnail scaled (lanczos), its white corners made transparent by a
 * rounded-square mask drawn at that size (so the corners stay sharp even when the 400 px source is
 * enlarged).
 *
 * @param size The icon's side, px.
 * @returns PNG bytes.
 * Called from: main(), squareIcon(), macIcon()
 */
async function roundedIcon(size: number): Promise<Buffer> {
  const scaled = await sharp(ICON_SRC)
    .resize({ width: size, height: size, kernel: 'lanczos3' })
    .ensureAlpha()
    .png()
    .toBuffer();
  return sharp(scaled)
    .composite([{ input: roundedMask(size), blend: 'dest-in' }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * A full-bleed square icon (no transparent corners): the icon with its corners filled black.
 * For iOS, which rounds the icon itself and would fill transparency with black anyway.
 *
 * @param size The icon's side, px.
 * @returns PNG bytes.
 * Called from: main()
 */
async function squareIcon(size: number): Promise<Buffer> {
  return sharp({ create: { width: size, height: size, channels: 4, background: '#000000' } })
    .composite([{ input: await roundedIcon(size), left: 0, top: 0 }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * The Mac app icon: the rounded square on Apple's icon grid (an 824 px body centred on a 1024 px
 * transparent canvas), so it is the same size as other apps' icons in the Dock and Finder.
 *
 * @param size The canvas side, px (1024 or 512).
 * @returns PNG bytes.
 * Called from: main()
 */
async function macIcon(size: number): Promise<Buffer> {
  const body = Math.round((size * 824) / 1024);
  const offset = Math.round((size - body) / 2);
  return sharp({
    create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: await roundedIcon(body), left: offset, top: offset }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * Writes an .ico file holding PNG images (supported by Windows Vista and later and by every
 * current browser).
 *
 * @param images The PNGs with their sizes, smallest first.
 * @returns The .ico bytes.
 * Called from: main()
 */
function ico(images: { size: number; png: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);
  const entries: Buffer[] = [];
  let offset = 6 + 16 * images.length;
  for (const { size, png } of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0); // width (0 means 256)
    entry.writeUInt8(size >= 256 ? 0 : size, 1); // height
    entry.writeUInt8(0, 2); // no palette
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...images.map((image) => image.png)]);
}

/**
 * The box holding a transparent image's visible pixels (alpha at least minAlpha), so faint shadow
 * edges do not count when sizing and centring.
 *
 * @param png      A PNG with an alpha channel.
 * @param minAlpha The faintest alpha that counts (0–255).
 * @returns The box, px.
 * Called from: cutOut()
 */
async function visibleBox(
  png: Buffer,
  minAlpha: number,
): Promise<{ left: number; top: number; width: number; height: number }> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let left = info.width;
  let top = info.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * info.channels + 3]! >= minAlpha) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

/**
 * Cuts a region out of the transparent logo and trims it to its visible pixels.
 *
 * @param logo   The transparent wide logo (transparentLogo()).
 * @param region The part of the logo to look in.
 * @returns PNG bytes.
 * Called from: main()
 */
async function cutOut(
  logo: Buffer,
  region: { left: number; top: number; width: number; height: number },
): Promise<Buffer> {
  const part = await sharp(logo).extract(region).png().toBuffer();
  return sharp(part)
    .extract(await visibleBox(part, 32))
    .png()
    .toBuffer();
}

/**
 * The app's logo (ADR-0183 amendment): a horizontal lockup of the designer's own pieces, the "P"
 * mark beside the words "Paramount AI", with the words half the mark's height. The full artwork
 * draws the words at about a third of the mark's height with "CALL ASSISTANT" beneath, so at the
 * 32 px the sidebar shows, the words were about 13 px and the tagline about 5 px (unreadable). The
 * tagline is left out here, as product headers do at small sizes; the full artwork stays in
 * images/new-logo.png.
 *
 * @param mark   The "P" mark (cutOut()).
 * @param words  "Paramount AI" (cutOut()).
 * @param height The lockup's height, px (the mark's height).
 * @returns PNG bytes.
 * Called from: main()
 */
async function horizontalLockup(mark: Buffer, words: Buffer, height: number): Promise<Buffer> {
  const markImg = await sharp(mark)
    .resize({ height, kernel: 'lanczos3' })
    .png()
    .toBuffer({ resolveWithObject: true });
  const wordsHeight = Math.round(height * 0.5);
  const wordsImg = await sharp(words)
    .resize({ height: wordsHeight, kernel: 'lanczos3' })
    .png()
    .toBuffer({ resolveWithObject: true });
  const gap = Math.round(height * 0.26);
  const width = markImg.info.width + gap + wordsImg.info.width;
  return sharp({
    create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([
      { input: markImg.data, left: 0, top: 0 },
      // The words sit on the mark's centre line.
      {
        input: wordsImg.data,
        left: markImg.info.width + gap,
        top: Math.round((height - wordsHeight) / 2),
      },
    ])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * A browser-tab icon: the "P" mark alone, centred on a transparent square (no plate, so it sits on
 * the tab's own colour, light or dark).
 *
 * @param mark The "P" mark (cutOut()).
 * @param size The icon's side, px.
 * @returns PNG bytes.
 * Called from: main()
 */
async function tabIcon(mark: Buffer, size: number): Promise<Buffer> {
  // The mark is taller than wide: it fills the height, with a hair of room so it never touches the edge.
  const inner = Math.max(1, Math.round(size * (size <= 32 ? 1 : 0.94)));
  const scaled = await sharp(mark)
    .resize({
      width: inner,
      height: inner,
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
      kernel: 'lanczos3',
    })
    .png()
    .toBuffer();
  const offset = Math.floor((size - inner) / 2);
  return sharp({
    create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: scaled, left: offset, top: offset }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * Makes every brand file.
 *
 * @returns Nothing; prints what it wrote.
 * Called from: the bottom of this file
 */
async function main(): Promise<void> {
  mkdirSync(WEB_OUT, { recursive: true });
  mkdirSync(DESKTOP_OUT, { recursive: true });
  const written: string[] = [];
  const write = (file: string, bytes: Buffer | string) => {
    writeFileSync(file, bytes);
    written.push(`${path.relative(path.join(WEB_DIR, '..', '..'), file)} (${bytes.length} bytes)`);
  };

  // The two sources, transparent, full size.
  const logo = await transparentLogo();
  write(path.join(IMAGES, 'new-logo.png'), logo);
  write(path.join(IMAGES, 'newthumbnail.png'), await roundedIcon(400));

  // The designer's pieces: the "P" mark, and the words "Paramount AI" (above "CALL ASSISTANT",
  // which starts about y = 300 on the source).
  const mark = await cutOut(logo, { left: 0, top: 0, width: MARK_RIGHT, height: 445 });
  const words = await cutOut(logo, {
    left: MARK_RIGHT,
    top: 0,
    width: 1568 - MARK_RIGHT,
    height: 285,
  });
  // The logo the app shows: the horizontal lockup, 192 px tall (sharp at twice the largest size it is
  // shown at, the sign-in hero, and small enough to load with every page).
  write(LOCKUP_OUT, await horizontalLockup(mark, words, 192));
  // The "P" mark alone, transparent (brand/logo-mark.png, the name earlier releases used).
  write(path.join(WEB_OUT, 'logo-mark.png'), mark);

  // Browser tab icons: the "P" mark alone on transparency (a black plate looked heavy in a light tab).
  const tab = new Map<number, Buffer>();
  for (const size of [16, 32, 48, 256]) {
    tab.set(size, await tabIcon(mark, size));
    write(path.join(WEB_OUT, `icon-${size}.png`), tab.get(size)!);
  }
  write(
    path.join(WEB_OUT, 'favicon.ico'),
    ico([16, 32, 48].map((size) => ({ size, png: tab.get(size)! }))),
  );
  // An SVG favicon must be a vector to be sharp at every size; until the designer's vector
  // arrives it wraps the 256 px icon, which browsers scale down.
  write(
    path.join(WEB_OUT, 'favicon.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><image width="256" height="256" href="data:image/png;base64,${tab.get(256)!.toString('base64')}"/></svg>\n`,
  );
  // iOS home-screen icon: the designer's app icon, square (iOS rounds it itself).
  write(path.join(WEB_OUT, 'apple-touch-icon.png'), await squareIcon(180));

  // Desktop icons: the thumbnail (the "P" on black), its corners transparent.
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const icons = new Map<number, Buffer>();
  for (const size of sizes) icons.set(size, await roundedIcon(size));

  write(
    path.join(DESKTOP_OUT, 'icon.ico'),
    ico(sizes.map((size) => ({ size, png: icons.get(size)! }))),
  );
  write(path.join(DESKTOP_OUT, 'icon.png'), icons.get(256)!);
  write(path.join(DESKTOP_OUT, 'icon-512.png'), await macIcon(512));
  write(path.join(DESKTOP_OUT, 'icon-1024.png'), await macIcon(1024));
  console.log(
    `make-brand: sources ${path.basename(LOGO_SRC)} (${readFileSync(LOGO_SRC).length} bytes), ` +
      `${path.basename(ICON_SRC)} (${readFileSync(ICON_SRC).length} bytes)`,
  );
  for (const line of written) console.log(`  ${line}`);
}

main().catch((error: unknown) => {
  console.error(`make-brand: failed (${error instanceof Error ? error.message : 'unknown'})`);
  process.exitCode = 1;
});
