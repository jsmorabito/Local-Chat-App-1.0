#!/usr/bin/env bash
# Claude Code Stop hook: reinstall the app when the sources changed since the last install.
set -euo pipefail
cd "$(dirname "$0")/.."
STAMP=".git/last-install-hash"
now=$( (git diff HEAD -- apps packages; git ls-files -o --exclude-standard apps packages | xargs -I{} shasum {} 2>/dev/null) | shasum | cut -d' ' -f1)
[ -f "$STAMP" ] && [ "$(cat "$STAMP")" = "$now" ] && exit 0
echo "$now" > "$STAMP"
nohup bash scripts/install-mac.sh > /tmp/local-chat-install.log 2>&1 &
