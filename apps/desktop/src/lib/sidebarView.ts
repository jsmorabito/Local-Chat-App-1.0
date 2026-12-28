// How you've chosen to group, sort and filter the sidebar's chat list. Kept in this window's
// storage: it is only about how the list looks here.

export const VIEW_CHOICES = {
  group: [
    ["project", "Project"],
    ["date", "Date"],
    ["none", "None"],
  ],
  sort: [
    ["updated", "Last updated"],
    ["name", "Name"],
  ],
  since: [
    ["all", "All"],
    ["1", "Past day"],
    ["7", "Past 7 days"],
    ["30", "Past 30 days"],
  ],
  show: [
    ["all", "All chats"],
    ["chats", "Your chats"],
    ["code", "Code chats"],
  ],
} as const;

export type SidebarView = {
  [K in keyof typeof VIEW_CHOICES]: (typeof VIEW_CHOICES)[K][number][0];
};

export const DEFAULT_VIEW: SidebarView = {
  group: "project",
  sort: "updated",
  since: "all",
  show: "all",
};

const KEY = "sidebar-view";

export function loadView(): SidebarView {
  const view: Record<string, string> = { ...DEFAULT_VIEW };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
    // Only choices that still exist: anything else is left as the default.
    for (const [key, choices] of Object.entries(VIEW_CHOICES))
      if (choices.some(([value]) => value === saved[key])) view[key] = saved[key] as string;
  } catch {
    // Unreadable or no storage: the defaults.
  }
  return view as SidebarView;
}

export function saveView(view: SidebarView): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(view));
  } catch {
    // The choice just isn't remembered.
  }
}
