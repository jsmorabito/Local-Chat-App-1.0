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

# Sign with the same certificate every time (made by scripts/setup-signing.sh), so macOS keeps the
# permissions people gave the app (Input Monitoring, Accessibility) across updates. An ad-hoc
# signature changes with every build, and each update then needs the permissions started over.
IDENTITY="${SIGNING_IDENTITY_NAME:-Local Chat Signing}"
if security find-certificate -c "$IDENTITY" >/dev/null 2>&1; then
  export APPLE_SIGNING_IDENTITY="$IDENTITY"
else
  echo "No \"$IDENTITY\" certificate: run scripts/setup-signing.sh first." >&2
  echo "Building with an ad-hoc signature would make the next update reset everyone's permissions." >&2
  [ "${ALLOW_ADHOC:-}" = 1 ] || exit 1
fi

VERSION="$(node -p "require('./apps/desktop/package.json').version")"
NOTES="${1:-}"

pnpm tauri build

BUNDLE="apps/desktop/src-tauri/target/release/bundle"
ARCHIVE="$BUNDLE/macos/Interfacer.app.tar.gz"
SIG="$ARCHIVE.sig"
DMG="$(ls "$BUNDLE"/dmg/*_"$VERSION"_*.dmg | head -1)"
[ -f "$ARCHIVE" ] && [ -f "$SIG" ] || { echo "The build made no updater archive." >&2; exit 1; }

# GitHub turns spaces in an uploaded file's name into dots.
URL="https://github.com/jsmorabito/Local-Chat-App-1.0/releases/download/v$VERSION/Interfacer.app.tar.gz"
OUT="$BUNDLE/latest.json"
node scripts/make-latest-json.mjs "$VERSION" "$URL" "$SIG" "$NOTES" > "$OUT"

# The app must carry the certificate's signature, not an ad-hoc one.
if [ -n "${APPLE_SIGNING_IDENTITY:-}" ]; then
  APP="$BUNDLE/macos/Interfacer.app"
  codesign -dr - "$APP" 2>&1 | grep -q "certificate leaf" \
    || { echo "The built app isn't signed with \"$IDENTITY\" (it has an ad-hoc signature)." >&2; exit 1; }
fi

# The Mac's own update feed, which installed copies read. It goes on the `update-feeds` release,
# apart from this version's release, so a release for another platform can't take it away.
FEED="$BUNDLE/latest-darwin-aarch64.json"
node scripts/make-latest-json.mjs --feed darwin-aarch64 "$VERSION" "$URL" "$SIG" "$NOTES" > "$FEED"

echo
echo "Upload these with: gh release create v$VERSION <files> --notes-file …"
printf '  %s\n' "$DMG" "$ARCHIVE" "$SIG" "$OUT"
echo
echo "Then publish the Mac update feed (the first time, make the release it goes on):"
echo "  gh release view update-feeds >/dev/null 2>&1 || gh release create update-feeds --prerelease --latest=false --title \"Update feeds\" --notes \"Files the installed apps read to find updates.\""
echo "  gh release upload update-feeds $FEED --clobber"
