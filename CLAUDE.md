# Interfacer

A desktop chat app (Tauri 2 + Svelte 5) whose chats are Markdown files, shared with an Obsidian
plugin. See README.md for what it does and the repository layout, and `docs/` for the chat format
(`docs/chat-format.md`), design decisions (`docs/decisions.md`) and permissions
(`docs/permissions.md`).

## Checks

CI and the pre-push hook run `pnpm lint`, `pnpm test`, `pnpm typecheck` (and CI also
`pnpm build`). Run the ones that cover your change before saying it works:

- TypeScript tests: `pnpm test:ts`. **Judge it by the exit code, not the summary.** Vitest can
  print "all tests passed" and still fail the run on unhandled errors (a listener stopped after a
  test tore down its mocks, for example); the "Errors" line and the exit code show it.
- Rust: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` and `cargo test` in
  `apps/desktop/src-tauri` (`pnpm test` runs the tests, `pnpm lint` the other two).
- Types: `pnpm --filter @local-chat/desktop typecheck` runs svelte-check with
  `--fail-on-warnings`, so unused CSS selectors and a11y warnings fail it.
- Styles: `pnpm lint:styles`. Formatting: `npx prettier --write <files>`, then `--check .`.

## Styles

- **Design tokens only.** Stylelint rejects raw values for colors, spacing, sizes, radii,
  z-index, fonts, shadows and durations: use `var(--…)` from `apps/desktop/src/styles/tokens.css`,
  and add a token there (with a comment) when none fits. Token names must start with a known
  group (`--color-`, `--size-`, `--space-`, `--radius-`, `--font-`, `--z-`, …); `tokens.test.ts`
  fails on anything else. Every `--color-` and `--shadow-` token needs light and both dark
  definitions.
- Check light and dark themes for any visual change.
- The style guide (every token with a sample) is `#/styleguide` (type it in the address bar; nothing in the app links to it).
- Layers: `--z-raised` 10 < `--z-popover` 20 < `--z-chrome` 30 (title bar, sidebar toggle) <
  `--z-menu` 50 < `--z-modal` 60. The chat pane isolates its layers (for the glyph background),
  so anything that must cover the window has to live outside it: use `Modal.svelte`, which moves
  itself to `<body>`.
- **Penpot mirrors the design system:** Personal Projects › Interfacer › "Design system"
  (foundations, icons, components, chat and settings screens). The code is the source of truth
  and nothing syncs them. When you change `tokens.css`, `lib/icons.ts` or a component drawn
  there, update the file too, or say that it is now out of date. Editing it needs the file open
  in Penpot with MCP › Connect on. It covers light and dark, and leaves out the floating windows.

## Svelte and the frontend

- Svelte 5 runes (`$state`, `$derived`, `$effect`, `$props`), TypeScript, no UI library.
- Dialogs use `components/Modal.svelte` (title, close button, Escape, backdrop click).
- **Icons are Lucide.** Draw them with `<Icon name="…" />` (`components/Icon.svelte`); never write an
  inline `<svg>` for a UI icon. A missing one goes into `lib/icons.ts` under its Lucide name (see
  Design system › Icons in the built-in docs). `lib/icons.test.ts` fails on an `<svg>` in a
  component that isn't on its short list of art and animations.
- Backend calls go through `lib/backend.ts`, which works outside Tauri too (a browser preview or a
  test) with safe fallbacks.
- Event listeners (`onVoiceState`, `onChatFileChanged`, …) return a promise of an unlisten
  function. Hand each one to a `createScope()` (`lib/scope.ts`): `scope.keep(promise)` stops it as
  soon as it arrives if the component has gone, and `scope.dispose()` in the cleanup stops the
  rest. Calling `.then(stop)` in the cleanup leaves listeners running after tests clear their
  mocks.
- A chat's key is `"<library id>/<path>"` (`keyOf` in `lib/chats.ts`); approvals, held results
  and routes all use it.
- Tests use `test-support/fake-fs.ts`, an in-memory backend behind mocked IPC. Pass `extra` for
  commands it doesn't know; it throws on unknown ones otherwise.
- To see a change with data in the browser preview (`.claude/launch.json`, port 1420), load the
  same fake backend in the page: `const { fakeFs } = await import('/src/test-support/fake-fs.ts')`,
  then call `fakeFs(...)` with settings and files. A reload drops it.

## Rust

- Commands live in `apps/desktop/src-tauri/src` and are registered in `lib.rs`.
- Dictation (`voice/mod.rs`) has three destinations (`Dest`): the talk key's recordings go to the
  quick action window (on Linux, which has no talk key, `--dictate` starts and sends them), unless the main window's message box or the floating window's note has the
  keyboard (`key_dest`). Those, and the main window mic button's, go only to that window
  (`emit_voice` routes by `direct`); the note reports focus with `voice_note_focus`, and its words
  go to the quick action chat if the note has closed by then (`transcript_target`). The quick
  action window reacts to every voice event it gets, so keep it that way.

- Development builds (`pnpm tauri dev`) keep secrets in `secrets.dev.json` in the app's config
  folder, not the keychain: macOS asks for the keychain password again after every rebuild of a
  self-signed app. Set `INTERFACER_DEV_KEYCHAIN=1` to use the keychain. Released builds ignore it.
  Connectors you signed in to in the installed app need signing in once in a dev build.

## Releasing

Read `docs/release.md` before making or changing a release. The Mac part runs from
`scripts/release-mac.sh` on John's Mac; publishing the release starts a GitHub workflow that adds
the Linux AppImage and its `latest.json` entry. Save a release's `latest.json` before running that
workflow by hand on an old tag, and never upload one without checking it keeps both platforms.

## Writing

- Comments and UI text are plain, short sentences that say what happens and why, addressed to the
  user as "you" in UI text. No marketing words.
- Commit messages: a short imperative subject in sentence case, then a body that says what
  changed for the user and why.
- Add user-facing changes to `CHANGELOG.md` under "Unreleased"; the app shows that file in
  Help › Changelog.
