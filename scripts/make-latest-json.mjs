// Prints the updater manifest (latest.json) for a release.
//   node scripts/make-latest-json.mjs <version> <archive url> <signature file> [notes file]
// Or prints one platform's update feed (what that platform's installed copies read):
//   node scripts/make-latest-json.mjs --feed <platform> <version> <url> <signature file> [notes] [current feed]
// It prints nothing and exits 2 when the feed it is given is at a newer version, so a re-run for
// an older release can't take a platform back. The same version is replaced: a re-run uploads a
// new file, and the feed has to carry that file's signature.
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

// One platform's feed: the same shape as latest.json, with only that platform in it.
export function feed({ platform, version, url, signature, notes = "", date = new Date() }) {
  return {
    version,
    notes,
    pub_date: date.toISOString(),
    platforms: { [platform]: { signature: signature.trim(), url } },
  };
}

// Whether version `a` is newer than `b` (x.y.z; a pre-release suffix counts as older than the
// same numbers without one).
export function isNewer(a, b) {
  const parse = (v) => {
    const [core, pre] = v.replace(/^v/, "").split("-");
    return { nums: core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre: pre ?? null };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  if (x.pre === y.pre) return false;
  if (x.pre === null) return true;
  if (y.pre === null) return false;
  return x.pre > y.pre;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv[2] === "--feed") {
    const [platform, version, url, sigFile, notesArg = "", currentFile] = process.argv.slice(3);
    if (!platform || !version || !url || !sigFile) {
      console.error(
        "usage: make-latest-json.mjs --feed <platform> <version> <url> <sig file> [notes] [current feed]",
      );
      process.exit(1);
    }
    if (currentFile) {
      let current = null;
      try {
        current = JSON.parse(readFileSync(currentFile, "utf8"));
      } catch {
        // No feed yet, or an unreadable one: this one is the first.
      }
      if (current?.version && isNewer(current.version, version)) {
        console.error(
          `The ${platform} feed is at ${current.version}; not replacing it with the older ${version}.`,
        );
        process.exit(2);
      }
    }
    const signature = readFileSync(sigFile, "utf8");
    // The notes are a file's contents or, if there is no such file, the text itself.
    let notes = notesArg;
    try {
      notes = readFileSync(notesArg, "utf8");
    } catch {
      // Not a file: use the text.
    }
    console.log(JSON.stringify(feed({ platform, version, url, signature, notes }), null, 2));
    process.exit(0);
  }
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
