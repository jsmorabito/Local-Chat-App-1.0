// Which reports are about a project. Reports live in the agent folder, not in projects, so a report
// says which one it means: `project:`, a tag, a link to it, or a folder named after it.
import type { ReportListing } from "./backend";

/** "Task App", "task-app" and "TaskApp" are one name. */
const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export function isAbout(report: ReportListing, project: { name: string; folder: string }): boolean {
  const wanted = new Set(
    [project.name, project.folder.split("/").at(-1) ?? ""].map(plain).filter(Boolean),
  );
  return [...(report.names ?? []), ...(report.group?.split("/") ?? [])].some((n) =>
    wanted.has(plain(n)),
  );
}
