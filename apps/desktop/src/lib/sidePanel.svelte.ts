// The panel beside the chat: a home view that lists the artifacts made in the chat you are looking
// at, and a tab for each artifact you opened. The chat reports its artifacts with `setRelated`; the
// window opens a tab when the assistant makes one (`openTab`).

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
}>({ open: false, tabs: [], active: null, relatedChat: null, related: [], versions: {} });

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

export function closeTab(key: string): void {
  const at = sidePanel.tabs.findIndex((t) => tabKey(t) === key);
  if (at < 0) return;
  sidePanel.tabs.splice(at, 1);
  if (sidePanel.active === key) {
    const next = sidePanel.tabs[Math.min(at, sidePanel.tabs.length - 1)];
    sidePanel.active = next ? tabKey(next) : null;
  }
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
