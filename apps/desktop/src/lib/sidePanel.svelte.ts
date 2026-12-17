// The panel beside the chat: a home view that lists the artifacts made in the chat you are looking
// at, and a tab for each artifact you opened. The chat reports its artifacts with `setRelated`; the
// window opens a tab when the assistant makes one (`openTab`). The built-in browser is a tab too.

export interface PanelTab {
  libraryId: string;
  path: string;
  title: string;
}

export const sidePanel = $state<{
  open: boolean;
  tabs: PanelTab[];
  /** The key of the tab shown, or null for the home view. */
  active: string | null;
  /** The chat `related` belongs to. */
  relatedChat: string | null;
  related: PanelTab[];
  /** Bumped for a tab whose page was changed, so its frame loads it again. */
  versions: Record<string, number>;
  /** The browser has a tab. */
  browser: boolean;
  /** Bumped each time the browser is opened, so its web view is put in its place again. */
  browserOpens: number;
}>({
  open: false,
  tabs: [],
  active: null,
  relatedChat: null,
  related: [],
  versions: {},
  browser: false,
  browserOpens: 0,
});

/** The key the browser's tab goes by (a page's key always has a library id before a slash). */
export const BROWSER_KEY = "browser";

export const tabKey = (t: Pick<PanelTab, "libraryId" | "path">) => `${t.libraryId}/${t.path}`;

/** Shows a page in its own tab (the same page twice reuses its tab and loads it afresh). */
export function openTab(tab: PanelTab, reload = false): void {
  const key = tabKey(tab);
  const at = sidePanel.tabs.findIndex((t) => tabKey(t) === key);
  if (at < 0) sidePanel.tabs.push(tab);
  else {
    sidePanel.tabs[at] = tab;
    if (reload) sidePanel.versions[key] = (sidePanel.versions[key] ?? 0) + 1;
  }
  sidePanel.active = key;
  sidePanel.open = true;
}

/** The keys of the tabs in the order they show: the browser first, then the pages. */
function tabOrder(): string[] {
  return [...(sidePanel.browser ? [BROWSER_KEY] : []), ...sidePanel.tabs.map(tabKey)];
}

/** After `key` is gone from `before` (the order it had), shows its neighbour, or home. */
function showNeighbour(key: string, before: string[]): void {
  if (sidePanel.active !== key) return;
  const left = tabOrder();
  const at = before.indexOf(key);
  sidePanel.active = left[Math.min(at, left.length - 1)] ?? null;
}

export function closeTab(key: string): void {
  const at = sidePanel.tabs.findIndex((t) => tabKey(t) === key);
  if (at < 0) return;
  const before = tabOrder();
  sidePanel.tabs.splice(at, 1);
  showNeighbour(key, before);
}

/** Shows the browser in its own tab, opening the panel if it is closed. */
export function openBrowserTab(): void {
  sidePanel.browser = true;
  sidePanel.browserOpens += 1;
  sidePanel.active = BROWSER_KEY;
  sidePanel.open = true;
}

/** Takes the browser's tab away; the tab beside it (or home) is shown if it was on screen. */
export function closeBrowserTab(): void {
  if (!sidePanel.browser) return;
  const before = tabOrder();
  sidePanel.browser = false;
  showNeighbour(BROWSER_KEY, before);
}

/** Shows the panel's home view. */
export function showHome(): void {
  sidePanel.active = null;
  sidePanel.open = true;
}

export function closePanel(): void {
  sidePanel.open = false;
}

/** The artifacts of the chat on screen (none when no chat is). */
export function setRelated(chatKey: string | null, related: PanelTab[]): void {
  sidePanel.relatedChat = chatKey;
  sidePanel.related = related;
}

interface ToolLike {
  type: string;
  name?: string;
  result?: string;
  input?: unknown;
  meta?: { status?: string };
}

const MARKER = /\(artifact: ([^/\n)]+)\/([^\n)]+\.html)\)\s*$/i;

/**
 * The artifacts a chat's tool calls made or changed, oldest first, each once. It reads the line
 * `create_artifact` and `update_artifact` end their result with.
 */
export function artifactsIn(parts: ToolLike[]): PanelTab[] {
  const found = new Map<string, PanelTab>();
  for (const p of parts) {
    if (p.type !== "tool" || (p.name !== "create_artifact" && p.name !== "update_artifact"))
      continue;
    if (p.meta?.status !== "ok" || !p.result) continue;
    const m = MARKER.exec(p.result);
    if (!m) continue;
    const [, libraryId, path] = m as unknown as [string, string, string];
    const given = (p.input as { title?: unknown } | undefined)?.title;
    const file = path.split("/").pop() ?? path;
    const title =
      typeof given === "string" && given.trim()
        ? given.trim()
        : (found.get(`${libraryId}/${path}`)?.title ??
          file.replace(/\.html$/i, "").replace(/[-_]+/g, " "));
    found.set(`${libraryId}/${path}`, { libraryId, path, title });
  }
  return [...found.values()];
}

const OLD_RESULT = /^Saved the artifact "(.*)" as (\S.*?\.html) in /;

/**
 * Artifacts made before results carried the marker line: only the path and title are known, so
 * the caller finds the library by listing the artifacts. Paths the marker already covers are left out.
 */
export function legacyArtifactsIn(parts: ToolLike[]): { path: string; title: string }[] {
  const known = new Set(artifactsIn(parts).map((t) => t.path));
  const found = new Map<string, { path: string; title: string }>();
  for (const p of parts) {
    if (p.type !== "tool" || p.name !== "create_artifact" || p.meta?.status !== "ok") continue;
    if (!p.result || MARKER.test(p.result)) continue;
    const m = OLD_RESULT.exec(p.result);
    if (m && !known.has(m[2]!)) found.set(m[2]!, { path: m[2]!, title: m[1]! });
  }
  return [...found.values()];
}
