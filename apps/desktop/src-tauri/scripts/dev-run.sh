#!/bin/sh
# Cargo runner for development builds (see .cargo/config.toml).
#
# A fresh debug build is signed ad hoc, so macOS sees a new program on every rebuild and asks for
# the keychain password again for each saved API key. Signing it with a fixed certificate keeps its
# identity stable, so "Always Allow" lasts. (It keeps the default identifier, "local-chat": macOS
# looks up the usage descriptions for speech recognition and the like by it.)
#
# Without the "Local Chat Signing" certificate in your keychain this just runs the program.
IDENTITY="Local Chat Signing"
BIN="$1"
if [ "$(uname)" = "Darwin" ] && security find-identity -v -p codesigning 2>/dev/null | grep -q "\"$IDENTITY\""; then
  case "$(basename "$BIN")" in
    local-chat) codesign --force --sign "$IDENTITY" "$BIN" >/dev/null 2>&1 || true ;;
  esac
fi
exec "$@"
