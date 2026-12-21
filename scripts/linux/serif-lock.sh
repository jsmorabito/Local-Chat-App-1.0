#!/bin/sh
# Gives the KDE lock screen's clock and date a serif font (Noto Serif), with no shadow under them, and installs a pacman hook
# that redoes it after plasma-workspace / plasma-desktop updates.
#   Apply: sudo sh ~/config-backup-2026-12-21/serif-lock.sh
#   Undo:  sudo sh ~/config-backup-2026-12-21/serif-lock.sh undo
# The lock screen's own Clock.qml is compiled into a library and the file on disk is ignored, so
# this adds a SerifClock.qml next to the lock screen's LockScreenUi.qml and points that at it.
set -eu
L=/usr/share/plasma/shells/org.kde.plasma.desktop/contents/lockscreen
C=/usr/lib/qt6/qml/org/kde/breeze/components/Clock.qml
HOOK=/etc/pacman.d/hooks/serif-lock.hook
SELF=/usr/local/bin/serif-lock-apply

# Remove what the first version of this script did to Clock.qml (it had no effect).
[ -f "$C" ] && sed -i '/font.family: "Noto Serif"/d' "$C"

if [ "${1:-}" = undo ]; then
  rm -f "$HOOK" "$SELF" "$L/SerifClock.qml"
  sed -i 's/^\( *\)SerifClock {$/\1Clock {/' "$L/LockScreenUi.qml"
  sed -i 's/^\( *\)visible: false \/\/ no clock shadow$/\1visible: !lockScreenUi.softwareRendering \&\& config.alwaysShowClock/' "$L/LockScreenUi.qml"
  echo "Undone."
  exit 0
fi

cat > "$SELF" <<'EOS'
#!/bin/sh
L=/usr/share/plasma/shells/org.kde.plasma.desktop/contents/lockscreen
C=/usr/lib/qt6/qml/org/kde/breeze/components/Clock.qml
[ -f "$C" ] && [ -f "$L/LockScreenUi.qml" ] || exit 0
sed 's/^\( *\)font\.pointSize: Math\.round(Kirigami\.Theme\.defaultFont\.pointSize \* \(7\.2\|2\.4\))$/&\n\1font.family: "Noto Serif"/' "$C" > "$L/SerifClock.qml"
chmod 644 "$L/SerifClock.qml"
sed -i 's/^\( *\)Clock {$/\1SerifClock {/' "$L/LockScreenUi.qml"
# No drop shadow under the clock.
sed -i 's/^\( *\)visible: !lockScreenUi\.softwareRendering && config\.alwaysShowClock$/\1visible: false \/\/ no clock shadow/' "$L/LockScreenUi.qml"
EOS
chmod 755 "$SELF"

mkdir -p /etc/pacman.d/hooks
cat > "$HOOK" <<'EOH'
[Trigger]
Operation = Install
Operation = Upgrade
Type = Package
Target = plasma-workspace
Target = plasma-desktop

[Action]
Description = Giving the lock screen clock a serif font
When = PostTransaction
Exec = /usr/local/bin/serif-lock-apply
EOH

"$SELF"
grep -n 'font.family' "$L/SerifClock.qml"
grep -n 'SerifClock {' "$L/LockScreenUi.qml"
echo "Done. Lock with Meta+L to see it."
