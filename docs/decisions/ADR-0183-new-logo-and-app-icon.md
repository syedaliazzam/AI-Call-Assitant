# ADR-0183: New logo and app icon

- **Status:** Accepted
- **Date:** 2026-12-08
- **Architecture reference:** `docs/design/kite-ui-theme.md` §7 (brand assets); `docs/design/paramount-ai-ui-spec.md` §0 (logo)
- **Supersedes / superseded by:** supersedes the logo part of ADR-0060 (green parrot logo)

## Context

The developer supplied two new brand images, both WebP on a white background with no transparency:

- `apps/web/public/images/new-logo.webp` (1568 × 445): the green and white "P" mark, "Paramount AI" and "CALL ASSISTANT", for the web app;
- `apps/web/public/images/newthumbnail.webp` (400 × 400): the "P" on a black rounded square, for the desktop app icon (Mac and Windows) and the browser icon.

They asked for both to be made transparent and shipped on the website and in the Mac and Windows apps, as the only change in the release.

## Decision

`apps/web/scripts/make-brand.ts` now takes these two files as its sources and builds every brand file from them:

- **Wide logo, transparent:** the background is flood-filled from the image's edges (near-white only, so the mark's white ribbon is kept), grown a few pixels into the soft glow, and feathered. The words use "colour to alpha" against white. Output: `images/new-logo.png` (full size) and `images/logo-lockup.png` (192 px tall, the file the app shows; `BRAND_LOGO_SRC`).
- **Icon, transparent corners:** the thumbnail is scaled, and a rounded-square mask (radius 23 % of the side, measured on the source) drawn at each size cuts its white corners away. Outputs: favicons (`brand/`), `desktop/build/icon.ico` (Windows, 16–256), `icon.png` (window icon, Mac menu bar), and `icon-1024.png` / `icon-512.png` (Mac app icon, placed on Apple's 824/1024 icon grid). The Apple touch icon stays square with black corners, because iOS rounds it itself.
- The old sources `images/green-logo.png` and `green-logo-lockup.png` are removed.

No code paths change except the logo file name in `src/ui/brand.ts` (and the three integration tests that serve it).

## Consequences

- Website, Windows app (1.7.22) and Mac app (1.8.18) show the new logo and icon.
- The icon source is 400 px, so the Mac 1024 px icon is an enlargement (the rounded corners are redrawn sharply, the "P" inside is a little soft on Retina Dock sizes). A 1024 px source can replace `newthumbnail.webp` later. Run `pnpm --filter web make-brand` again and that's all.
- The wide logo keeps a faint light rim around the mark's soft shadow on dark backgrounds. The app only shows it on light surfaces or on its white tile (dark theme), where the rim can't be seen.

## Alternatives considered

- **Removing all near-white pixels:** cuts the white ribbon out of the "P".
- **Keeping the images on white:** the user asked for transparent images, and the icon's white corners would show around the rounded square in the Dock and taskbar.

## Validation

A contact sheet of the lockup on white, grey and dark, and the icons at 1024, 256, 48, 32 and 16 px on light and dark, was checked by eye. Then lint, typecheck and unit tests. Then the packaged Windows app's icon, and the Mac build's verify step (mac-build.yml).
