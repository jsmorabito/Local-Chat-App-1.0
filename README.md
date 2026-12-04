# Local Chat

A local-first AI chat app for macOS and Linux, built with Tauri. Your chats are plain markdown
files in folders you choose, with no database and no account. They use the same file format as
the Obsidian LLM plugin, so a chat folder can live inside an Obsidian vault.

> Status: v1 features are built (see [PROGRESS.md](PROGRESS.md)). Two checks are still open:
> testing chats both ways with the Obsidian plugin, and a test pass on Linux. Until the Linux pass
> is done, treat the Linux build as untested.

## What it does

- Chat with OpenAI, Anthropic, Google, Mistral, OpenRouter, DeepInfra and local models (Ollama,
  LM Studio, GPT4All, or any OpenAI-compatible server). Switch models mid-chat.
- Chats are markdown files: attachments (files and images), system prompts (per chat and a
  default), edit and regenerate with branches, and search across every chat folder.
- Projects: shared instructions and reference files for a group of chats, stored as
  `PROJECT.md`, the same projects the Obsidian plugin uses.
- Tools the assistant can use, with your permission: your notes (list, read, search, create,
  edit, move, delete), shell commands (off by default), web search through your own SearXNG
  instance and a Ladybird browser that opens and reads pages (both off by default) and connectors
  (MCP servers).
- Permission modes, from asking before every change to an AI reviewer. See
  [How permissions work](docs/permissions.md).
- API keys stay in the macOS Keychain or the Linux Secret Service, never in the chat files or the
  app's settings file.

## Install

There are no signed releases yet. Build the app yourself (below), or download the unsigned
bundle from the **Build app bundles** workflow run in GitHub Actions (artifacts
`local-chat-macos` and `local-chat-linux-appimage`).

### macOS (11 or later)

1. Get **Local Chat.app**: build it with `pnpm tauri build --bundles app` (it lands in
   `apps/desktop/src-tauri/target/release/bundle/macos/`), or take it from the `.dmg` in the
   workflow's artifact.
2. Drag it into **Applications**.
3. The app isn't signed or notarized yet, so the first time, Control-click it and choose
   **Open**, then **Open** again. If macOS still refuses ("damaged" or "can't be opened"), clear
   the download flag once:

   ```bash
   xattr -dr com.apple.quarantine "/Applications/Local Chat.app"
   ```

### Linux (untested, see Status)

1. Get the `.AppImage`: build it with `pnpm tauri build --bundles appimage` (it lands in
   `apps/desktop/src-tauri/target/release/bundle/appimage/`), or take it from the workflow's
   artifact.
2. Make it executable and run it:

   ```bash
   chmod +x Local*.AppImage
   ```

   ```bash
   ./Local*.AppImage
   ```

3. API keys are kept in the Secret Service (GNOME Keyring, KWallet). Without one, the app stores
   them in a file in its settings folder and shows a warning in Settings › Models.

## First run

1. **Settings › Libraries › Add chat folder…**: choose a chat folder. It can be an empty folder,
   or a folder inside an Obsidian vault (for example the plugin's chat folder). To let the
   assistant work in a whole vault without the app looking through it for chats, use **Add
   vault…** instead. The app can only read and write inside the folders you add, and never
   touches a vault's `.obsidian` folder.
2. **Settings › Models**: add a provider and its API key (local servers need none).
3. Start a chat. New chats are in **Manual** mode: the app asks before every change.

Settings live in `~/Library/Application Support/app.localchat.desktop/` on macOS and
`~/.config/app.localchat.desktop/` on Linux.

## Build from source

Requires Node 20 or later (see `.nvmrc`), pnpm 10, and Rust (install with
[rustup](https://rustup.rs)). On Linux, also install Tauri's system packages:

```bash
sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

Then, from the repository root:

```bash
pnpm install
```

```bash
pnpm tauri dev
```

| Command            | What it does                                                    |
| ------------------ | --------------------------------------------------------------- |
| `pnpm tauri dev`   | Run the app with live reload                                    |
| `pnpm tauri build` | Build the app bundles (macOS `.app` and `.dmg`, Linux AppImage) |
| `pnpm test`        | TypeScript and Rust tests                                       |
| `pnpm lint`        | ESLint, Prettier, Stylelint, rustfmt and clippy                 |
| `pnpm typecheck`   | TypeScript and Svelte type checks                               |
| `pnpm build`       | Build the shared packages and the frontend                      |

Tests never touch a real vault: they use `fixtures/vault/`, a fake one.

### Using the installed app while developing (macOS)

To use Local Chat like a regular user while it's being changed, install it into Applications
and update it from the source folder:

```bash
pnpm app:install
```

This builds the app (a faster local build; `pnpm tauri build` stays the full release build),
quits the installed copy if it's running, replaces `/Applications/Local Chat.app` and opens it.
A first build takes a couple of minutes; later ones take seconds to a minute. Your libraries,
settings and keys survive updates, since they live outside the app. A reply that's still
streaming when you update stops, and shows as interrupted.

- Don't run `pnpm tauri dev` at the same time as the installed app: both use the same settings
  and keys.
- The local build isn't signed with a certificate, so after an update macOS may ask whether
  Local Chat can use its saved keys. Choose **Always Allow**; it asks again after the next
  update. Signing the build with a stable certificate (a self-signed one is enough) would stop
  the prompts.

## Repository layout

| Path                    | What's there                                                              |
| ----------------------- | ------------------------------------------------------------------------- |
| `apps/desktop/`         | The Tauri app: Svelte frontend in `src/`, Rust backend in `src-tauri/`    |
| `packages/chat-format/` | Reads and writes the chat file format, shared with the Obsidian plugin    |
| `packages/providers/`   | Model provider adapters, streaming and tool calls, shared with the plugin |
| `fixtures/vault/`       | The fake Obsidian vault used by tests                                     |
| `docs/`                 | The chat format spec, design decisions, and the guides below              |

## Documentation

- [How permissions work](docs/permissions.md)
- [Chat file format](docs/chat-format.md)
- [Design decisions](docs/decisions.md)
- [Adopting the shared packages in the Obsidian plugin](docs/plugin-integration.md)
- [Security review](docs/security-review.md)
- [Design handoff](docs/design-handoff.md)

## License

MIT, see [LICENSE](LICENSE).
