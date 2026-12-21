---
title: Writing docs
section: Developers
order: 110
icon: file
summary: Add a page to these docs by adding a Markdown file.
---

These docs are Markdown files in `apps/desktop/src/docs/`. The app reads every file there when it is built, so a new page is a new file. There is nothing to register.

A feature change should update its page in the same change. Writing a page is cheap on purpose: one file, no registration, and a test that catches broken links.

## The file

The file name is the page's address: `permissions.md` is `#/docs/permissions`. Start it with frontmatter:

```markdown
---
title: Permissions and approvals
section: Using Interfacer
order: 40
icon: shield
summary: One line shown under the title and on the page's card.
---
```

| Key        | What it does                                                                                                                                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`    | The page title. A file without one is skipped.                                                                                                                                                                       |
| `section`  | The group in the sidebar. Sections appear in the order of their first page.                                                                                                                                          |
| `order`    | Sorts pages across all the docs, and the sections by their first page. Leave gaps.                                                                                                                                   |
| `icon`     | A [Lucide](https://lucide.dev) icon name that is listed in `lib/icons.ts` (for example `rocket`, `message-square`, `shield`, `book-open`). To use another, copy its nodes into that file; see Design system › Icons. |
| `summary`  | The one-line intro, also used by search and the cards on the home page.                                                                                                                                              |
| `parent`   | The slug of a page in the same section. The page is nested under it.                                                                                                                                                 |
| `featured` | `true` puts the page under "Popular" on the home page.                                                                                                                                                               |

## The text

- Do not write a `#` title. The page shows its own.
- `##` and `###` headings make the "On this page" outline.
- Link to another page as a file, `[Permissions](permissions.md)` or `[hard limits](permissions.md#hard-limits)`. The link works on GitHub and in the app, and a test fails if the page or heading does not exist.
- A block quote that starts with `[!note]`, `[!tip]` or `[!warning]` is shown as a callout.
- Code blocks, tables and lists work as in chat messages. Images are not loaded.

> [!tip] Say what the app does today. Where a feature is not built, say that, or leave it out.

The code that reads the files is `lib/docs.ts`, and its tests are in `lib/docs.test.ts`.
