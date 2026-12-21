---
title: Design system
section: Design
order: 60
icon: palette
summary: Design tokens, light and dark themes, layers and the style guide.
featured: true
---

Every raw value for colour, spacing, size, radius, shadow, font and motion lives in one file, `apps/desktop/src/styles/tokens.css`. Components use `var(--…)` only.

## Tokens

- **Stylelint enforces it.** It rejects raw values for colours, spacing, sizes, radii, z-index, fonts, shadows and durations in component styles. When no token fits, add one to `tokens.css` with a comment saying what it is for.
- **Names start with a group**: `--color-`, `--size-`, `--space-`, `--radius-`, `--font-`, `--z-` and so on. `tokens.test.ts` fails on anything else.
- **Every `--color-` and `--shadow-` token has a light value and two dark ones.** One dark set applies when the system is dark, the other when you set the theme to dark in Settings.

## Themes

Light and dark follow the system unless **Settings › General** sets one; the choice is written to `<html data-theme="light|dark">`. Check both for any visual change. The theme button in the docs header changes the same setting.

## Layers

Stacking order is a scale: `--z-raised` (10) is below `--z-popover` (20), then `--z-chrome` (30) for the title bar and sidebar toggle, `--z-menu` (50) and `--z-modal` (60). The chat pane isolates its own layers for the glyph background, so anything that must cover the whole window has to live outside it. Use `Modal.svelte`, which moves itself to `<body>`.

## Components

There is no UI library. Shared pieces live in `components/ui/` (buttons, notices, menus, toasts) and dialogs use `components/Modal.svelte`, which gives you a title, a close button, Escape and a click on the backdrop.

## Icons

Every icon is a [Lucide](https://lucide.dev) icon (ISC licence), drawn by `components/Icon.svelte`: `<Icon name="plus" />`. The shapes are copied into `lib/icons.ts` by Lucide name, so the app has no icon package. An icon is `--size-icon` (16px) unless you pass `size` (`--size-icon-sm`, `--size-icon-md`, `--size-icon-stop`), takes the text colour, and has a line `--size-icon-stroke` pixels wide at every size, so all icons weigh the same.

To add an icon, find its name on lucide.dev, copy its nodes from the `lucide-static` package's `icon-nodes.json` (`npm pack lucide-static --ignore-scripts`, then read the file; don't run anything in it) into `ICONS` in `lib/icons.ts` under that name, and use it. A test fails on a name that isn't there, and documentation pages name their icon the same way. For HTML built as a string (chips in Markdown, the note editor) use `iconSvg("name")` from the same file.

Brand and service logos, the glyph background, the orbs and the typing and voice animations are not icons and stay drawn by hand.

## The style guide

The style guide shows every token with a sample. Type `#/styleguide` in the address bar of the browser preview to open it. Nothing in the app links to it.

## Writing for the screen

Comments and interface text are plain, short sentences that say what happens and why. Text in the interface speaks to the user as "you". No marketing words.
