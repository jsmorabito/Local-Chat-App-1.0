// Helpers for the search panel (task 4.4b): the query sent to Rust, and snippet highlighting.
import type { SearchQuery } from "./backend";

export interface SearchState {
  text: string;
  libraryId: string;
  /** The chosen project option's key (see {@link ProjectOption}); empty for all. */
  projectId: string;
  /** `YYYY-MM-DD` from date inputs, in local time; empty for no bound. */
  from: string;
  to: string;
}

export const EMPTY_SEARCH: SearchState = {
  text: "",
  libraryId: "",
  projectId: "",
  from: "",
  to: "",
};

/** Searching or filtering at all; otherwise the sidebar shows the normal chat list. */
export function isActive(s: SearchState): boolean {
  return (
    s.text.trim() !== "" || s.libraryId !== "" || s.projectId !== "" || s.from !== "" || s.to !== ""
  );
}

/** Local midnight of a `YYYY-MM-DD` date, plus `days`. */
function localDayMs(date: string, days = 0): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days).getTime();
}

/** A project in the filter: what's shown, and what's sent to Rust for it. */
export interface ProjectOption {
  key: string;
  label: string;
  query: Pick<SearchQuery, "project" | "projectId">;
}

export function toQuery(s: SearchState, projects: ProjectOption[] = []): SearchQuery {
  const q: SearchQuery = { text: s.text.trim() };
  if (s.libraryId) q.libraryIds = [s.libraryId];
  if (s.projectId)
    Object.assign(
      q,
      projects.find((p) => p.key === s.projectId)?.query ?? { projectId: s.projectId },
    );
  const from = localDayMs(s.from);
  // "To" includes that whole day.
  const toNext = localDayMs(s.to, 1);
  if (from !== null) q.fromMs = from;
  if (toNext !== null) q.toMs = toNext - 1;
  return q;
}

/** The words and phrases searched for, as Rust splits them. */
export function searchTerms(text: string): string[] {
  const out: string[] = [];
  text.split('"').forEach((part, i) => {
    if (i % 2 === 1) {
      const phrase = part.trim().split(/\s+/).join(" ");
      if (phrase) out.push(phrase);
    } else out.push(...part.split(/\s+/).filter(Boolean));
  });
  return out;
}

export interface Piece {
  text: string;
  match: boolean;
}

/** Split a snippet into plain and matching pieces (rendered as text, never as HTML). */
export function highlight(snippet: string, text: string): Piece[] {
  const terms = searchTerms(text)
    .map((t) => t.toLowerCase())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  if (terms.length === 0 || !snippet) return snippet ? [{ text: snippet, match: false }] : [];
  const lower = snippet.toLowerCase();
  // Only when lowercasing keeps lengths, so positions line up with the original.
  if (lower.length !== snippet.length) return [{ text: snippet, match: false }];
  const pieces: Piece[] = [];
  let i = 0;
  let plainStart = 0;
  while (i < snippet.length) {
    const term = terms.find((t) => lower.startsWith(t, i));
    if (term) {
      if (plainStart < i) pieces.push({ text: snippet.slice(plainStart, i), match: false });
      pieces.push({ text: snippet.slice(i, i + term.length), match: true });
      i += term.length;
      plainStart = i;
    } else i++;
  }
  if (plainStart < snippet.length) pieces.push({ text: snippet.slice(plainStart), match: false });
  return pieces;
}

export function formatDay(ms: number | null): string {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}
