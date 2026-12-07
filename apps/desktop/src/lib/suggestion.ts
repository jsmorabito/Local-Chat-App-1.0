// The card at the bottom of an empty Everything thread (Settings › General › Experimental): one
// suggested task, worked out from your open issues. Without a task connector there is none.
import { sourcesOf } from "./connectorData";
import { groupTasks, loadTasks, readers, type Task } from "./taskList";

export interface Suggestion {
  title: string;
  detail: string;
  /** What Start sends to the assistant. */
  prompt: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const dayText = (d: Date) => d.toLocaleDateString([], { month: "short", day: "numeric" });

/** Overdue issues first, then today's; nothing to suggest when there are neither. */
export function suggestFrom(tasks: Task[], now: Date = new Date()): Suggestion | null {
  const groups = groupTasks(tasks, now);
  const overdue = groups.find((g) => g.name === "Overdue")?.tasks ?? [];
  if (overdue.length > 0) {
    const oldest = overdue[0]!;
    return {
      title: `Go through the ${plural(overdue.length, "issue")} that ${overdue.length === 1 ? "is" : "are"} overdue`,
      detail: `${oldest.identifier} ${oldest.title}${oldest.due ? `, due ${dayText(oldest.due)}` : ""}.`,
      prompt:
        "Go through my overdue issues. For each one, say what is blocking it and what I should do next, then suggest which to do first.",
    };
  }
  const today = groups.find((g) => g.name === "Today")?.tasks ?? [];
  if (today.length > 0) {
    return {
      title: `Plan today around the ${plural(today.length, "issue")} due`,
      detail: `${today[0]!.identifier} ${today[0]!.title}${today.length > 1 ? `, and ${today.length - 1} more` : ""}.`,
      prompt: "Plan my day around the issues due today. Put them in the order I should do them.",
    };
  }
  return null;
}

/** The suggestion for now, or null when no task connector is connected or nothing is due. */
export async function loadSuggestion(): Promise<Suggestion | null> {
  const tools = await sourcesOf();
  if (readers(tools).length === 0) return null;
  const { tasks } = await loadTasks(tools);
  return suggestFrom(tasks);
}
