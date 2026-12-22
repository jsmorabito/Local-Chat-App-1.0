#!/usr/bin/env bash
# Build Local Chat from this folder and set it up as a Spotlight-style launcher on Linux (KDE
# Plasma): the app in ~/.local/bin, a small trigger script the shortcut runs, its menu entries and
# autostart. Run it again after pulling to install a new build.
#
#   scripts/install-linux.sh [--no-desktop]
#
# The first run on KDE also sets up the desktop look and light/dark switching
# (scripts/linux/setup-desktop.sh); --no-desktop skips that.
# See docs/linux-setup.md for the shortcuts to assign, the lock screen script and the desktop
# customisations. The app it builds is a plain binary, so it doesn't update itself: run this again.
set -euo pipefail

cd "$(dirname "$0")/.."
# Rust from rustup, when the shell hasn't loaded it.
if ! command -v cargo >/dev/null 2>&1 && [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1091
  . "$HOME/.cargo/env"
fi
if ! command -v cmake >/dev/null 2>&1; then
  echo "CMake is needed to build the speech engine. Install it with your package manager." >&2
  exit 1
fi

BIN="$HOME/.local/bin"
APPS="$HOME/.local/share/applications"
mkdir -p "$BIN" "$APPS" "$HOME/.config/autostart"

echo "Building Local Chat (this takes several minutes on an older machine)…"
pnpm install --frozen-lockfile
pnpm --filter @local-chat/desktop tauri build --no-bundle

# Replace the binary with a move, so a running copy isn't written over.
cp apps/desktop/src-tauri/target/release/local-chat "$BIN/local-chat.new"
mv "$BIN/local-chat.new" "$BIN/local-chat"
install -m 755 scripts/linux/local-chat-trigger "$BIN/local-chat-trigger"

entry() { # name, file, exec, hidden?
  {
    printf '[Desktop Entry]\nType=Application\nName=%s\nExec=%s\nIcon=local-chat\n' "$1" "$3"
    if [ "${4:-}" = hidden ]; then echo "NoDisplay=true"; else echo "Terminal=false"; fi
  } >"$2"
}
entry "Local Chat" "$APPS/local-chat.desktop" "$BIN/local-chat"
entry "Local Chat launcher" "$APPS/local-chat-launcher.desktop" "$BIN/local-chat-trigger --launcher" hidden
entry "Local Chat note" "$APPS/local-chat-note.desktop" "$BIN/local-chat-trigger --note" hidden
entry "Local Chat dictate" "$APPS/local-chat-dictate.desktop" "$BIN/local-chat-trigger --dictate" hidden
# Starts hidden at login, so the launcher opens at once.
entry "Local Chat" "$HOME/.config/autostart/local-chat.desktop" "$BIN/local-chat --hidden"

# The desktop look, once: later runs leave your theme choices alone.
if [ "${1:-}" != --no-desktop ] && command -v plasma-apply-lookandfeel >/dev/null 2>&1 &&
  [ ! -d "${XDG_DATA_HOME:-$HOME/.local/share}/plasma/look-and-feel/com.john.mac.light" ]; then
  scripts/linux/setup-desktop.sh || echo "Desktop setup failed; run scripts/linux/setup-desktop.sh again." >&2
fi

echo
echo "Installed. If Local Chat is running, quit it and start it again: $BIN/local-chat --hidden &"
echo "Then assign shortcuts in System Settings › Keyboard › Shortcuts (see docs/linux-setup.md)."
