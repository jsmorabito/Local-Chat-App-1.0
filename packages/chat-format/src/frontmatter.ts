// Frontmatter for chat files (docs/chat-format.md §2).
//
// Known keys are written in the spec's order, in the plugin's quoting style. Everything else is
// kept byte for byte: unknown keys, known keys whose value has a shape we don't understand, and
// known keys whose value hasn't changed since they were read.
import { parse } from "yaml";
import { ChatFormatError, type ChatFormatWarning } from "./errors.js";

export interface LocalPath {
  label: string;
  absPath: string;
  isDir: boolean;
}

export interface BranchRef {
  root: string;
  parent: string;
  at: string;
}

/** Known frontmatter fields. Undefined means the key is absent. */
export interface ChatFields {
  type?: string;
  title?: string;
  created?: string;
  updated?: string;
  model?: string;
  provider?: string;
  tags?: string[];
  project?: string;
  agent?: boolean;
  context?: string[];
  localPaths?: LocalPath[];
  chatFormat?: number;
  id?: string;
  /** Kept as written; callers map unknown values to "manual" (§2.5). */
  permissionMode?: string;
  projectId?: string;
  systemPrompt?: string;
  /** Ids of the app's folders this chat's tools may use; absent means every folder. */
  folders?: string[];
  /** A coding chat's folder, by the id the app gave it on this computer. */
  codeFolder?: string;
  /** Which agent a coding chat uses; absent means `interfacer`. */
  codeAgent?: string;
  /** A long chat's rolling summary of its oldest messages (docs/chat-format.md §2.7). */
  summary?: string;
  /** The id of the last message the summary covers. */
  summaryThrough?: string;
  branch?: BranchRef;
}

/** A top-level YAML entry kept exactly as it was read, including its trailing newline. */
export interface RawEntry {
  key: string;
  raw: string;
}

export interface Frontmatter {
  fields: ChatFields;
  /** Comment or blank lines before the first key. */
  preamble: string;
  /** Entries written after the known keys, in their original order. */
  unknown: RawEntry[];
  /** Original text and value of each known key, so unchanged keys are written back verbatim. */
  original: Map<string, { raw: string; value: unknown }>;
}

type FieldName = keyof ChatFields;

interface FieldSpec {
  key: string;
  field: FieldName;
  read(value: unknown): unknown;
  write(key: string, value: never): string;
}

const q = (s: string) => JSON.stringify(s);
const isString = (v: unknown): v is string => typeof v === "string";

function readString(v: unknown): string | undefined {
  if (isString(v)) return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return undefined;
}

function readStringList(v: unknown): string[] | undefined {
  if (v === null) return [];
  if (isString(v)) return [v];
  if (Array.isArray(v) && v.every((x) => readString(x) !== undefined))
    return v.map((x) => readString(x)!);
  return undefined;
}

function plainOrQuoted(s: string): string {
  return /^[A-Za-z0-9_/][A-Za-z0-9_/.-]*$/.test(s) && !/^(true|false|null|~|\d[\d.]*)$/i.test(s)
    ? s
    : q(s);
}

function writeQuoted(key: string, v: string): string {
  return `${key}: ${q(v)}\n`;
}

function writeList(key: string, items: string[], item: (s: string) => string): string {
  if (items.length === 0) return `${key}: []\n`;
  return `${key}:\n${items.map((s) => `  - ${item(s)}\n`).join("")}`;
}

/** Characters a YAML block scalar can't hold as-is: C0 controls other than tab and newline, DEL, BOM, CR. */
function hasUnblockableChar(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a) || c === 0x7f || c === 0xfeff) return true;
  }
  return false;
}

/** YAML literal block scalar, falling back to a quoted string when a block can't hold the text. */
export function writeBlockScalar(key: string, s: string): string {
  if (s === "" || hasUnblockableChar(s)) {
    return writeQuoted(key, s);
  }
  const chomp = s.endsWith("\n\n") ? "+" : s.endsWith("\n") ? "" : "-";
  const lines = s.split("\n");
  if (s.endsWith("\n")) lines.pop();
  const firstContent = lines.find((l) => l.trim() !== "") ?? "";
  if (firstContent === "") return writeQuoted(key, s);
  const indent = /^\s/.test(firstContent) ? "2" : "";
  return `${key}: |${indent}${chomp}\n${lines.map((l) => (l === "" ? "\n" : `  ${l}\n`)).join("")}`;
}

const FIELDS: FieldSpec[] = [
  {
    key: "type",
    field: "type",
    read: readString,
    write: (k, v: string) => `${k}: ${plainOrQuoted(v)}\n`,
  },
  { key: "title", field: "title", read: readString, write: writeQuoted },
  { key: "created", field: "created", read: readString, write: writeQuoted },
  { key: "updated", field: "updated", read: readString, write: writeQuoted },
  { key: "model", field: "model", read: readString, write: writeQuoted },
  { key: "provider", field: "provider", read: readString, write: writeQuoted },
  {
    key: "tags",
    field: "tags",
    read: readStringList,
    write: (k, v: string[]) => writeList(k, v, plainOrQuoted),
  },
  { key: "project", field: "project", read: readString, write: writeQuoted },
  {
    key: "agent",
    field: "agent",
    read: (v) => (typeof v === "boolean" ? v : undefined),
    write: (k, v: boolean) => `${k}: ${v}\n`,
  },
  {
    key: "context",
    field: "context",
    read: readStringList,
    write: (k, v: string[]) => writeList(k, v, q),
  },
  {
    key: "localPaths",
    field: "localPaths",
    read: (v) => {
      if (!Array.isArray(v)) return undefined;
      const ok = v.every(
        (p) =>
          p !== null &&
          typeof p === "object" &&
          Object.keys(p).sort().join() === "absPath,isDir,label" &&
          isString(p.label) &&
          isString(p.absPath) &&
          typeof p.isDir === "boolean",
      );
      return ok
        ? (v as LocalPath[]).map((p) => ({ label: p.label, absPath: p.absPath, isDir: p.isDir }))
        : undefined;
    },
    write: (k, v: LocalPath[]) =>
      v.length === 0
        ? `${k}: []\n`
        : `${k}:\n${v
            .map(
              (p) =>
                `  - label: ${q(p.label)}\n    absPath: ${q(p.absPath)}\n    isDir: ${p.isDir}\n`,
            )
            .join("")}`,
  },
  {
    key: "chat-format",
    field: "chatFormat",
    read: (v) => (Number.isInteger(v) && (v as number) >= 0 ? v : undefined),
    write: (k, v: number) => `${k}: ${v}\n`,
  },
  { key: "id", field: "id", read: readString, write: writeQuoted },
  { key: "permission-mode", field: "permissionMode", read: readString, write: writeQuoted },
  { key: "project-id", field: "projectId", read: readString, write: writeQuoted },
  // Before the system prompt, which can be long, so the list stays near the top of the file.
  {
    key: "folders",
    field: "folders",
    read: readStringList,
    write: (k, v: string[]) => writeList(k, v, q),
  },
  { key: "code-folder", field: "codeFolder", read: readString, write: writeQuoted },
  { key: "code-agent", field: "codeAgent", read: readString, write: writeQuoted },
  {
    key: "system-prompt",
    field: "systemPrompt",
    read: (v) => (isString(v) ? v : undefined),
    write: writeBlockScalar,
  },
  {
    key: "summary",
    field: "summary",
    read: (v) => (isString(v) ? v : undefined),
    write: writeBlockScalar,
  },
  { key: "summary-through", field: "summaryThrough", read: readString, write: writeQuoted },
  {
    key: "branch",
    field: "branch",
    read: (v) => {
      if (v === null || typeof v !== "object" || Array.isArray(v)) return undefined;
      const b = v as Record<string, unknown>;
      if (Object.keys(b).sort().join() !== "at,parent,root") return undefined;
      if (!isString(b.root) || !isString(b.parent) || !isString(b.at)) return undefined;
      return { root: b.root, parent: b.parent, at: b.at };
    },
    write: (k, v: BranchRef) =>
      `${k}:\n  root: ${q(v.root)}\n  parent: ${q(v.parent)}\n  at: ${q(v.at)}\n`,
  },
];

const BY_KEY = new Map(FIELDS.map((f) => [f.key, f]));

const KEY_LINE =
  /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#:"'\-?][^:]*?|-[^\s:][^:]*?):(?:[ \t]|\n|$)/;

/** Split frontmatter text into a preamble and top-level entries, each kept verbatim. */
function splitEntries(text: string): {
  preamble: string;
  entries: (RawEntry & { line: number })[];
} {
  const lines = text === "" ? [] : text.split(/(?<=\n)/);
  let preamble = "";
  const entries: (RawEntry & { line: number })[] = [];
  lines.forEach((line, i) => {
    const m = KEY_LINE.exec(line);
    if (m) {
      let key = m[1]!.trim();
      if (key.startsWith('"')) key = JSON.parse(key) as string;
      else if (key.startsWith("'")) key = key.slice(1, -1).replace(/''/g, "'");
      entries.push({ key, raw: line, line: i + 1 });
      return;
    }
    const continuation = /^([ \t]|- |-$|#|\r?\n$)/.test(line) || line === "";
    if (!continuation) {
      throw new ChatFormatError(
        "invalid-yaml",
        `Unexpected text at top level: ${JSON.stringify(line.trimEnd())}`,
        i + 1,
      );
    }
    const last = entries[entries.length - 1];
    if (last) last.raw += line;
    else preamble += line;
  });
  return { preamble, entries };
}

/**
 * Parse the text between the `---` lines (without them). Line endings must already be `\n`.
 * Throws {@link ChatFormatError} for text that isn't a YAML mapping.
 */
export function parseFrontmatter(text: string): {
  frontmatter: Frontmatter;
  warnings: ChatFormatWarning[];
} {
  if (text !== "" && !text.endsWith("\n")) text += "\n";
  const { preamble, entries } = splitEntries(text);
  const fields: ChatFields = {};
  const unknown: RawEntry[] = [];
  const original = new Map<string, { raw: string; value: unknown }>();
  const warnings: ChatFormatWarning[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    if (seen.has(entry.key)) {
      throw new ChatFormatError(
        "duplicate-key",
        `Duplicate frontmatter key "${entry.key}"`,
        entry.line,
      );
    }
    seen.add(entry.key);
    let doc: unknown;
    try {
      doc = parse(entry.raw, { uniqueKeys: true });
    } catch (e) {
      throw new ChatFormatError(
        "invalid-yaml",
        `Invalid YAML in "${entry.key}": ${(e as Error).message}`,
        entry.line,
      );
    }
    if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
      throw new ChatFormatError(
        "not-a-mapping",
        `"${entry.key}" is not a key: value entry`,
        entry.line,
      );
    }
    const spec = BY_KEY.get(entry.key);
    const value = spec?.read((doc as Record<string, unknown>)[entry.key]);
    if (!spec || value === undefined) {
      if (spec) {
        warnings.push({
          code: "unexpected-shape",
          key: entry.key,
          message: `"${entry.key}" has an unexpected value; it is kept as written but not used`,
        });
      }
      unknown.push({ key: entry.key, raw: entry.raw });
      continue;
    }
    (fields as Record<string, unknown>)[spec.field] = value;
    original.set(entry.key, { raw: entry.raw, value: structuredCloneSafe(value) });
  }
  return { frontmatter: { fields, preamble, unknown, original }, warnings };
}

/** Serialize frontmatter text (without the `---` lines). Ends with a newline unless empty. */
export function serializeFrontmatter(fm: Frontmatter): string {
  let out = fm.preamble;
  const unknownKeys = new Set(fm.unknown.map((e) => e.key));
  for (const spec of FIELDS) {
    const value = fm.fields[spec.field];
    if (value === undefined) continue;
    // A known key that is also kept verbatim would be written twice; the field wins.
    unknownKeys.delete(spec.key);
    const orig = fm.original.get(spec.key);
    out += orig && deepEqual(orig.value, value) ? orig.raw : spec.write(spec.key, value as never);
  }
  for (const entry of fm.unknown) {
    if (unknownKeys.has(entry.key)) out += entry.raw;
  }
  return out;
}

/** A frontmatter with only the given fields, as a writer creating a new file would make. */
export function newFrontmatter(fields: ChatFields): Frontmatter {
  return { fields: { ...fields }, preamble: "", unknown: [], original: new Map() };
}

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
