// Checks that every `path:line` citation in a markdown doc points to an existing
// file and line range inside a source checkout.
// Usage: node scripts/check-citations.mjs <doc.md> <source-root>
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [docPath, root] = process.argv.slice(2);
if (!docPath || !root) {
  console.error("Usage: node scripts/check-citations.mjs <doc.md> <source-root>");
  process.exit(2);
}

const doc = readFileSync(docPath, "utf8");
const citation =
  /`([\w./-]+\.(?:ts|mts|mjs|json|md))(?::(\d+)(?:-(\d+))?)?`((?:,\s*`:\d+(?:-\d+)?`)*)/g;
const lineCounts = new Map();
const failures = [];
let checked = 0;

function lineCount(file) {
  if (!lineCounts.has(file)) {
    lineCounts.set(file, readFileSync(join(root, file), "utf8").split("\n").length);
  }
  return lineCounts.get(file);
}

function check(file, start, end) {
  checked++;
  if (!existsSync(join(root, file))) {
    failures.push(`${file}: file not found`);
    return;
  }
  if (start === undefined) return;
  const last = end ?? start;
  const total = lineCount(file);
  if (start < 1 || last < start || last > total) {
    failures.push(
      `${file}:${start}${end ? `-${end}` : ""}: out of range (file has ${total} lines)`,
    );
  }
}

for (const m of doc.matchAll(citation)) {
  const [, file, start, end, extra] = m;
  // Without a line number, only source-tree paths and lowercase root files count as
  // citations; names like `PROJECT.md` or setting values are just mentioned.
  const isSourcePath =
    /^(src|test|\.claude)\//.test(file) || /^[a-z][\w.-]*\.(json|mjs|mts)$/.test(file);
  if (!start && !isSourcePath) continue;
  check(file, start && Number(start), end && Number(end));
  for (const e of extra.matchAll(/`:(\d+)(?:-(\d+))?`/g)) {
    check(file, Number(e[1]), e[2] && Number(e[2]));
  }
}

if (failures.length) {
  console.error(`${failures.length} bad citation(s) out of ${checked}:\n${failures.join("\n")}`);
  process.exit(1);
}
console.log(`All ${checked} citations resolve.`);
