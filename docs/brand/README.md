# Brand

- `logo.svg`: the logo, after a pencil drawing of an icosahedron with its dual dodecahedron
  inside. Made by `make_logo.py`.
- `app-icon.svg` (indigo tile, white lines; the one the app uses), `app-icon-light.svg`,
  `app-icon-dark.svg`, plus `app-icon-small.svg` and `app-icon-tiny.svg`, simpler versions for 32 px
  and 16 px. Made by `make_app_icon.py`, on
  Apple's macOS icon grid (1024 canvas, 824 tile).

## Regenerate

From this folder:

```bash
python3 make_logo.py 0 logo.svg /dev/null
python3 make_app_icon.py indigo app-icon.svg
python3 make_app_icon.py light app-icon-light.svg
python3 make_app_icon.py dark app-icon-dark.svg
python3 make_app_icon.py small app-icon-small.svg
python3 make_app_icon.py tiny app-icon-tiny.svg
```

## Put the icon in the app

`apps/desktop/src-tauri/icons` holds what the app bundles. Rasterize with Tauri's renderer, then
build the `.icns` with the hand-tuned small sizes (from `apps/desktop`; `$T` is any scratch
folder):

```bash
pnpm tauri icon ../../docs/brand/app-icon.svg -o $T/main -p 1024,512,256,128,64
pnpm tauri icon ../../docs/brand/app-icon-small.svg -o $T/small -p 32
pnpm tauri icon ../../docs/brand/app-icon-tiny.svg -o $T/tiny -p 16
```

Then fill `$T/Local Chat.iconset` (`icon_16x16.png` from tiny 16; `icon_16x16@2x.png` and
`icon_32x32.png` from small 32; `icon_32x32@2x.png` from main 64; the 128, 256 and 512 sizes and
their `@2x` from main), run `iconutil -c icns "$T/Local Chat.iconset" -o src-tauri/icons/icon.icns`,
and copy `32x32.png` (small 32), `128x128.png`, `128x128@2x.png` (main 256) and `icon.png`
(main 512) into `src-tauri/icons`.

The dark icon isn't bundled: macOS shows a dark app icon only from an Icon Composer `.icon` file,
which the Tauri bundler doesn't take yet.
