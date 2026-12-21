// Prints the updater manifest (latest.json) for a release.
//   node scripts/make-latest-json.mjs <version> <archive url> <signature file> [notes file]
// Or adds a platform to the manifest a release already has (the Linux AppImage job does):
//   node scripts/make-latest-json.mjs --add <platform> <latest.json> <url> <signature file>
import { readFileSync } from "node:fs";

export function manifest({ version, url, signature, notes, date = new Date() }) {
  return {
    version,
    notes,
    pub_date: date.toISOString(),
    platforms: { "darwin-aarch64": { signature: signature.trim(), url } },
  };
}

// Adds one platform's signed download to an existing manifest, leaving the others as they are.
export function addPlatform(existing, platform, { url, signature }) {
  return {
    ...existing,
    platforms: { ...existing.platforms, [platform]: { signature: signature.trim(), url } },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv[2] === "--add") {
    const [platform, manifestFile, url, sigFile] = process.argv.slice(3);
    if (!platform || !manifestFile || !url || !sigFile) {
      console.error("usage: make-latest-json.mjs --add <platform> <latest.json> <url> <sig file>");
      process.exit(1);
    }
    const existing = JSON.parse(readFileSync(manifestFile, "utf8"));
    const signature = readFileSync(sigFile, "utf8");
    console.log(JSON.stringify(addPlatform(existing, platform, { url, signature }), null, 2));
    process.exit(0);
  }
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
