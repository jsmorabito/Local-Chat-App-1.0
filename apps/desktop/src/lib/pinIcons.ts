import type { PinKind } from "./pins";

/** The icon each kind of pinned thing is shown with. */
export const PIN_ICONS = {
  chat: "message-square",
  project: "folder",
  artifact: "file-text",
  task: "circle-check",
  link: "link",
} as const satisfies Record<PinKind, string>;
