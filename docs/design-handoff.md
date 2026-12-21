# Design handoff (build plan task 9.6, 2026-10-18)

The visual design was left until the features worked (BUILD_PLAN §7). This is the starting
point for redoing it in Figma: every screen and state the app has, and where its looks come from.
A new design can be applied by changing `apps/desktop/src/styles/tokens.css`, and the CSS inside
each component's `<style>` block, without touching any logic.

## Where the looks live

- **`apps/desktop/src/styles/tokens.css`** holds every raw value: 146 tokens for colour (66, with
  a full dark set), typography (font families, sizes, weights, line heights), spacing (a 4px
  scale), radii, border widths, shadows, sizes (sidebar width, content width, icon, control and
  composer heights) and motion (two durations).
- **Theme.** Light and dark follow the system unless Settings › General sets one;
  `<html data-theme="light|dark">` overrides it. Every colour and shadow token has a dark value.
- **`apps/desktop/src/styles/base.css`**: page-level defaults (body font and colour), also from
  tokens.
- **Icons** are Lucide (https://lucide.dev, ISC licence), drawn by `components/Icon.svelte` from
  shapes copied into `apps/desktop/src/lib/icons.ts` by Lucide name; the app has no icon package.
  Size comes from `--size-icon`, `--size-icon-sm`, `--size-icon-md` or `--size-icon-stop`, and the
  line is `--size-icon-stroke` pixels wide at every size. To add one, copy its nodes under its
  name; a test fails on a name that is missing. Logos, orbs, the glyph background and the
  animations are not icons and stay hand-drawn.
- **The style guide page** (`#/styleguide`) shows every token with a sample. It isn't in the Help
  menu: open it from Settings › General › "View design tokens", or go to `#/styleguide` in the
  address bar of the browser preview.
- **Third-party styles:** KaTeX ships its own stylesheet for math layout and math fonts (loaded
  only when math is on). Mermaid diagrams and code highlighting take their colours from tokens.

**Checked, and now enforced.** Stylelint already required tokens for colours, fonts, spacing,
radii, border widths and shadows (task 2.2). For this task it also covers sizes (`width`,
`height` and their `min-`/`max-` forms, `flex-basis`), positions (`top`, `right`, `bottom`,
`left`, `inset`), `z-index`, transitions and animations. The whole app already passed the
stricter rule. `scripts/design-lint.test.ts` checks the rule rejects raw values. A scan for
styles outside style blocks found inline `style` attributes only on the style guide page (each
one a `var(--…)`), and none set from code.

## Screens

The window is a sidebar plus a main area, except Settings, which has its own section list.

| Screen                  | Route                                                                                                               | File                                                                                                                                                                                            | What's on it                                                                                                                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chat                    | `#/` (new) and `#/chat/<library>/<path>`                                                                            | `components/ChatView.svelte`                                                                                                                                                                    | Header (title, rename, move to another library, delete), project picker, system prompt, messages, model and mode bar, composer                                                                                                                  |
| Sidebar                 | every screen but Settings                                                                                           | `components/Sidebar.svelte`                                                                                                                                                                     | App name, New chat, search with filters, chats grouped by project, then other chats; Projects and Settings links                                                                                                                                |
| Projects                | `#/projects` and `#/projects/<library>/<folder>`                                                                    | `routes/Projects.svelte`                                                                                                                                                                        | Project list, New project form, and for the open project: name, description and shared instructions, its chats, reference files                                                                                                                 |
| Settings › General      | `#/settings`                                                                                                        | `routes/Settings.svelte`                                                                                                                                                                        | Theme, default system prompt, math and diagram rendering, secret redaction, link to the style guide                                                                                                                                             |
| Settings › Libraries    | `#/settings/libraries`                                                                                              | `routes/Settings.svelte`                                                                                                                                                                        | Chat folders: label, path, remove, add                                                                                                                                                                                                          |
| Settings › Models       | `#/settings/providers`                                                                                              | `components/ProviderSettings.svelte`                                                                                                                                                            | Where keys are stored, the providers list, add and edit a provider (preset, base URL, key, default model)                                                                                                                                       |
| Settings › Integrations | `#/settings/integrations` and `#/settings/integrations/<id>` (`#/settings/connectors` and `#/settings/mcp` open it) | `routes/Settings.svelte`, `components/IntegrationsIndex.svelte`, `IntegrationConnector.svelte` › `ConnectCard.svelte`, `ConnectorServers.svelte`, `McpImport.svelte`, `ObsidianSettings.svelte` | Tile grid (needs-attention first). A page per integration: Connect card, saved connectors with status, sign-in and reconnect, ⋯ menu, per-tool switches ("always allowed" can be taken back); Add custom connector (URL, local command, import) |
| Settings › Widgets      | `#/settings/widgets`                                                                                                | `components/WidgetsSettings.svelte`                                                                                                                                                             | Which connector tools each widget may run, and its hidden Connect prompts                                                                                                                                                                       |
| Settings › Permissions  | `#/settings/permissions`                                                                                            | `routes/Settings.svelte`                                                                                                                                                                        | Starting mode for chats, Auto mode reviewer                                                                                                                                                                                                     |
| Style guide             | `#/styleguide`                                                                                                      | `StyleGuide.svelte`                                                                                                                                                                             | Every token                                                                                                                                                                                                                                     |
| Not found               | any other route                                                                                                     | `App.svelte`                                                                                                                                                                                    | Message and link back                                                                                                                                                                                                                           |

## Chat states to design

The chat screen has the most states; each needs a design.

| State                                                                                                                              | Where it comes from                                   |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Empty: no libraries, no providers, or a new chat                                                                                   | Notices linking to Settings; the empty hint           |
| Loading a chat                                                                                                                     | "Loading…"                                            |
| Messages: user, assistant (Markdown with code, tables, math, diagrams), attachments (images and files)                             | `Markdown.svelte`, attachment chips                   |
| Streaming, with Stop                                                                                                               | Reply in progress                                     |
| Stopped, failed or interrupted reply                                                                                               | Status on the message; Regenerate starts a new branch |
| Branches: edit a message, regenerate, switch branches                                                                              | Branch switcher on the message                        |
| Tool calls: running, done, failed, denied, blocked, cancelled; with Auto reviewer verdict, flagged or withheld marks               | `ToolCall.svelte`                                     |
| Approval prompt: summary, files, details, Allow, Always allow (MCP in Accept edits), Deny, Deny with a reason, the reviewer's note | `ApprovalPrompt.svelte`                               |
| Held result (possible prompt injection): what was found, the result, Withhold, Pass on                                             | `HeldResult.svelte`                                   |
| Permission modes: the mode menu, Plan's Approve plan, the Bypass banner, the Auto fallback notice                                  | Model and mode bar                                    |
| Secrets hidden from the model: count per category                                                                                  | Notice under the reply                                |
| Notices: info, warning, error (outside edits merged, file moved, read-only version, project not found)                             | `notice` styles                                       |
| Read-only chat (a newer format version)                                                                                            | Warning notice, disabled composer                     |
| Composer: text, attach, paste images, send, disabled                                                                               | `Composer.svelte`                                     |
| System prompt: collapsed, editing, using the default                                                                               | `SystemPrompt.svelte`                                 |
| Project picker: no project, a project, a missing project                                                                           | `ProjectPicker.svelte`                                |

## Other states

- **Sidebar:** loading, no chats, library problems, search results with highlighted snippets and
  a count, no results, filters open, project groups collapsed.
- **Projects:** no projects, no libraries yet, a project that wasn't found, a conflict notice,
  an unknown reference file.
- **Settings:** load errors and warnings, the key-storage warning (file fallback), MCP server
  states (starting, running, failed with its error, off), the import picker (nothing selected by
  default).

## Native dialogs

These are drawn by the operating system or the webview, not the app's styles: the Bypass warning,
folder and file pickers, and the confirmations for removing a library, a provider or an MCP
server, and deleting a chat.
