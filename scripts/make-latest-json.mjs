// Prints the updater manifest (latest.json) for a release.
//   node scripts/make-latest-json.mjs <version> <archive url> <signature file> [notes file]
import { readFileSync } from "node:fs";

export function manifest({ version, url, signature, notes, date = new Date() }) {
  return {
    version,
    notes,
    pub_date: date.toISOString(),
    platforms: { "darwin-aarch64": { signature: signature.trim(), url } },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [version, url, sigFile, notesFile] = process.argv.slice(2);
  if (!version || !url || !sigFile) {
    console.error("usage: make-latest-json.mjs <version> <url> <sig file> [notes file]");
    process.exit(1);
  }
  let notes = "";
  if (notesFile) {
    try {
      notes = readFileSync(notesFile, "utf8");
    } catch {
      notes = notesFile; // not a file: use the text itself
    }
  }
  const signature = readFileSync(sigFile, "utf8");
  console.log(JSON.stringify(manifest({ version, url, signature, notes }), null, 2));
}
