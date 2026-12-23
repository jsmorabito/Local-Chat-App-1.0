#!/usr/bin/env bash
# Build Interfacer and install it into /Applications, replacing the installed copy, then open
# it. For using the app like a regular user while it's developed from this folder:
#
#   pnpm app:install
#
# The installed app keeps its settings, libraries and keys across updates: they live in
# ~/Library/Application Support/app.localchat.desktop/ and the Keychain, not in the app.
set -euo pipefail

cd "$(dirname "$0")/.."
# Rust from rustup, when the shell hasn't loaded it.
if ! command -v cargo >/dev/null 2>&1 && [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1091
  . "$HOME/.cargo/env"
fi

# Hold-to-talk transcribes with whisper.cpp, which is built with CMake.
if ! command -v cmake >/dev/null 2>&1; then
  echo "CMake is needed to build the speech engine. Install it with: brew install cmake" >&2
  exit 1
fi

BUILT="apps/desktop/src-tauri/target/release/bundle/macos/Interfacer.app"
DEST="/Applications/Interfacer.app"

echo "Building Interfacer…"
# Faster than a published build: no whole-program optimisation, parallel and incremental
# compiling. No updater files either: signing them needs the release key, which a local install
# has no use for. Only this script changes these; `pnpm tauri build` and CI keep the release profile.
CARGO_PROFILE_RELEASE_LTO=false \
  CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 \
  CARGO_PROFILE_RELEASE_INCREMENTAL=true \
  pnpm tauri build --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}'

# Sign with the same certificate every time so macOS keeps the permissions you granted (Input
# Monitoring for the talk key, the microphone). Without one the build is ad-hoc signed and each
# reinstall looks like a new app. Make the certificate once with scripts/setup-mac-signing.sh.
SIGN_NAME="Local Chat Dev"
if security find-certificate -c "$SIGN_NAME" >/dev/null 2>&1; then
  echo "Signing with \"$SIGN_NAME\"…"
  codesign --force --deep --sign "$SIGN_NAME" --identifier app.localchat.desktop "$BUILT"
else
  echo "Note: no \"$SIGN_NAME\" certificate, so macOS will ask for the talk key and microphone"
  echo "permissions again after every install. Run: bash scripts/setup-mac-signing.sh" >&2
fi

# Quit the installed app, if it's running, so its files can be replaced. A reply that's still
# streaming stops and shows as interrupted in its chat.
if pgrep -f "$DEST/Contents/MacOS/" >/dev/null 2>&1; then
  echo "Quitting the running app…"
  osascript -e 'tell application "Interfacer" to quit' >/dev/null 2>&1 || true
  for _ in $(seq 1 40); do
    pgrep -f "$DEST/Contents/MacOS/" >/dev/null 2>&1 || break
    sleep 0.25
  done
  if pgrep -f "$DEST/Contents/MacOS/" >/dev/null 2>&1; then
    echo "Interfacer didn't quit; close it and run this again." >&2
    exit 1
  fi
fi

# The app used to be called Local Chat. It has the same bundle id, so a copy left running or
# installed would keep the talk key and the floating window. Quit it and move it to the Trash.
OLD="/Applications/Local Chat.app"
if [ -d "$OLD" ]; then
  if pgrep -f "$OLD/Contents/MacOS/" >/dev/null 2>&1; then
    echo "Quitting the old Local Chat…"
    osascript -e 'tell application "Local Chat" to quit' >/dev/null 2>&1 || true
    for _ in $(seq 1 40); do
      pgrep -f "$OLD/Contents/MacOS/" >/dev/null 2>&1 || break
      sleep 0.25
    done
    if pgrep -f "$OLD/Contents/MacOS/" >/dev/null 2>&1; then
      echo "The old Local Chat didn't quit; close it and run this again." >&2
      exit 1
    fi
  fi
  echo "Moving the old Local Chat.app to the Trash…"
  mv "$OLD" "$HOME/.Trash/Local Chat $(date +%Y%m%d-%H%M%S).app"
fi

echo "Installing to ${DEST}…"
mkdir -p "$DEST"
# Replace the bundle's contents exactly (files the new build no longer has are removed).
rsync -a --delete "$BUILT/" "$DEST/"

open "$DEST"
echo "Installed and opened Interfacer."
