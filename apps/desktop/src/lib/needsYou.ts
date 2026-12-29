// What waits for you, for the "Needs you" widget. Approvals and held results live in the window
// running the reply, so Home asks and each window answers. Finished scheduled runs come from the
// schedules' own files.
import { agentLibrary } from "./agentFolder";
import { watchAllApprovals } from "./approvals";
import {
  getSettings,
  listScheduleFiles,
  onWaitingAsked,
  tellWaiting,
  type WaitingItem,
} from "./backend";
import { watchAllHeld } from "./heldResults";
import { parseSchedule } from "./schedules";
import { createScope } from "./scope";

/** Answers Home with what this window has waiting, and again whenever that changes. */
export function shareWaiting(): () => void {
  const scope = createScope();
  let approvals: WaitingItem[] = [];
  let held: WaitingItem[] = [];
  /** Nothing is sent until there is something to say, or Home asks. */
  let told = false;
  const tell = () => {
    const items = [...approvals, ...held];
    if (!told && items.length === 0) return;
    told = items.length > 0;
    void tellWaiting(items).catch(() => {});
  };
  scope.add(
    watchAllApprovals((all) => {
      approvals = all.map(({ chatKey, tool }) => ({ chatKey, tool, kind: "approval" }));
      tell();
    }),
  );
  scope.add(
    watchAllHeld((all) => {
      held = all.map(({ chatKey, tool }) => ({ chatKey, tool, kind: "held" }));
      tell();
    }),
  );
  scope.keep(
    onWaitingAsked(() => {
      told = true;
      tell();
    }),
  );
  return scope.dispose;
}

export interface FinishedRun {
  slug: string;
  name: string;
  /** When it started, as the schedule file says it. */
  at: string;
  /** The chat it wrote, if it got that far. */
  chat: string | null;
  failed: boolean;
}

/** A run older than this has stopped being news. */
const RECENT = 24 * 60 * 60 * 1000;
const SEEN = "needs-you-seen";

function seen(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SEEN) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

/** You've dealt with this run: it isn't listed again. */
export function markSeen(run: FinishedRun) {
  localStorage.setItem(SEEN, JSON.stringify({ ...seen(), [run.slug]: run.at }));
}

/** The scheduled runs of the last day you haven't opened or dismissed, newest first. */
export async function finishedRuns(now = Date.now()): Promise<FinishedRun[]> {
  const { settings } = await getSettings();
  const lib = settings.experimental?.schedules ? agentLibrary(settings) : undefined;
  if (!lib) return [];
  const before = seen();
  return (await listScheduleFiles(lib.id))
    .map((file) => parseSchedule(file.path, file.text))
    .flatMap((s) => {
      if (!s.lastRun || before[s.slug] === s.lastRun) return [];
      if (!(now - Date.parse(s.lastRun) < RECENT)) return [];
      return [
        { slug: s.slug, name: s.name, at: s.lastRun, chat: s.lastChat, failed: !!s.lastError },
      ];
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}
