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

Requires Node 20+ and pnpm 10.

```bash
pnpm install
pnpm test
pnpm lint
pnpm build
```

## License

MIT — see [LICENSE](LICENSE).
