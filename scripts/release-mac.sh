#!/usr/bin/env bash
# Build a signed macOS release and write what the in-app updater needs next to it:
#
#   scripts/release-mac.sh [notes-file]
#
# Run it on the tagged, merged main. It prints the files to upload to the GitHub release
# (the dmg, the updater archive and its signature, and latest.json). The signing key is
# ~/.tauri/local-chat-updater.key (or TAURI_SIGNING_PRIVATE_KEY); losing it means installed
# copies can no longer update themselves.
set -euo pipefail

cd "$(dirname "$0")/.."
if ! command -v cargo >/dev/null 2>&1 && [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1091
  . "$HOME/.cargo/env"
fi

KEY="${TAURI_SIGNING_PRIVATE_KEY:-$HOME/.tauri/local-chat-updater.key}"
[ -e "$KEY" ] || [ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ] || { echo "No signing key at $KEY" >&2; exit 1; }
export TAURI_SIGNING_PRIVATE_KEY="$KEY"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"

VERSION="$(node -p "require('./apps/desktop/package.json').version")"
NOTES="${1:-}"

pnpm tauri build

BUNDLE="apps/desktop/src-tauri/target/release/bundle"
ARCHIVE="$BUNDLE/macos/Local Chat.app.tar.gz"
SIG="$ARCHIVE.sig"
DMG="$(ls "$BUNDLE"/dmg/*_"$VERSION"_*.dmg | head -1)"
[ -f "$ARCHIVE" ] && [ -f "$SIG" ] || { echo "The build made no updater archive." >&2; exit 1; }

# GitHub turns spaces in an uploaded file's name into dots.
URL="https://github.com/jsmorabito/Local-Chat-App-1.0/releases/download/v$VERSION/Local.Chat.app.tar.gz"
OUT="$BUNDLE/latest.json"
node scripts/make-latest-json.mjs "$VERSION" "$URL" "$SIG" "$NOTES" > "$OUT"

echo
echo "Upload these with: gh release create v$VERSION <files> --notes-file …"
printf '  %s\n' "$DMG" "$ARCHIVE" "$SIG" "$OUT"
