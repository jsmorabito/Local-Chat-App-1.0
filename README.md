# Local Chat App

A local-first AI chat desktop app for macOS and Linux, built with Tauri. Chats are plain
markdown files (no database), compatible with the Obsidian LLM plugin through a shared chat
format and provider package.

> Status: early development. See [BUILD_PLAN.md](BUILD_PLAN.md) for the roadmap and
> [PROGRESS.md](PROGRESS.md) for what is done.

## Layout

- `packages/chat-format/` — parse and serialize chat markdown (spec: `docs/chat-format.md`)
- `packages/providers/` — provider adapters, streaming, tool-call translation
- `apps/desktop/` — the Tauri app
- `fixtures/vault/` — fake Obsidian vault used by tests
- `docs/` — spec, decisions, architecture notes

## Development

Requires Node 20+, pnpm 10 and Rust (install with [rustup](https://rustup.rs)). On Linux, also
install Tauri's system packages (`libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`,
`librsvg2-dev`, `libxdo-dev`, `libssl-dev`; see `.github/workflows/ci.yml`).

```bash
pnpm install
pnpm tauri dev   # run the desktop app
pnpm test        # TypeScript and Rust tests
pnpm lint        # ESLint, Prettier, rustfmt, clippy
pnpm build       # build the packages and the frontend
```

App bundles (macOS `.app`/`.dmg`, Linux AppImage) are built by `.github/workflows/build.yml`, or
locally with `pnpm tauri build`.

## License

MIT — see [LICENSE](LICENSE).
