---
title: Contributing
section: Developers
order: 100
icon: check
summary: The checks to run, the conventions to follow and how to add a changelog entry.
---

## Checks

CI and the pre-push hook run `pnpm lint`, `pnpm test` and `pnpm typecheck`; CI also runs `pnpm build`. Run the ones that cover your change before you say it works.

```bash
pnpm test:ts          # TypeScript tests (Vitest)
pnpm lint:styles      # Stylelint: design tokens only
pnpm typecheck        # tsc and svelte-check
npx prettier --write <files>
```

> [!warning] Judge the TypeScript tests by the exit code, not the summary. Vitest can print "all tests passed" and still fail the run on unhandled errors, such as a listener that kept running after a test cleared its mocks.

For Rust, run `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` and `cargo test` in `apps/desktop/src-tauri`. `pnpm lint` and `pnpm test` run them for you. `svelte-check` runs with `--fail-on-warnings`, so unused CSS selectors and accessibility warnings fail it.

## Frontend conventions

- Svelte 5 runes (`$state`, `$derived`, `$effect`, `$props`) and TypeScript.
- Backend calls go through `lib/backend.ts`.
- Event listeners return a promise of an unlisten function. Hand each one to a `createScope()` and call `scope.dispose()` in the cleanup.
- Tests use `test-support/fake-fs.ts`, an in-memory backend behind mocked IPC.
- To see a change with data in the browser preview (port 1420), load the same fake backend in the page and call `fakeFs(...)`. A reload drops it.

## Rust conventions

Commands live in `apps/desktop/src-tauri/src` and are registered in `lib.rs`. A development build keeps secrets in a file in the app's config folder instead of the keychain; set `INTERFACER_DEV_KEYCHAIN=1` to use the keychain.

## Keep the docs current

These docs are a living record. When you change how a feature works, update its page in `apps/desktop/src/docs/` in the same change: the page that describes it, and [How a request is built](how-a-request-is-built.md) if you change what goes into the prompt. A new feature gets a new page or a new section. Adding a page is adding a file; see [Writing docs](writing-docs.md). Say what the app does today, and say plainly what is not built.

## Writing

- Commit messages: a short imperative subject in sentence case, then a body that says what changed for the user and why.
- Update the docs page for any feature you change (see above).
- Add user-facing changes to `CHANGELOG.md` under "Unreleased". The app shows that file in **Help › Changelog**.

See also [Architecture](architecture.md) and [Design system](design-system.md).
