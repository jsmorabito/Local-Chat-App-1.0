#!/usr/bin/env bash
# Set up the desktop look and automatic light/dark switching on KDE Plasma 6.
#
#   scripts/linux/setup-desktop.sh
#
# Light and dark follow sunrise and sunset. The default place is between New York and Washington DC;
# for somewhere else: LATITUDE=51.5 LONGITUDE=-0.1 scripts/linux/setup-desktop.sh
# See docs/linux-setup.md.
set -euo pipefail

LATITUDE="${LATITUDE:-39.95}"
LONGITUDE="${LONGITUDE:--75.17}"
SRC="$(cd "$(dirname "$0")/desktop" && pwd)"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
CONFIG="${XDG_CONFIG_HOME:-$HOME/.config}"

for tool in plasma-apply-lookandfeel kwriteconfig6 qdbus6; do
  command -v "$tool" >/dev/null || { echo "$tool not found: this needs KDE Plasma 6." >&2; exit 1; }
done

# Keep a copy of the settings this changes.
backup="$HOME/config-backup-desktop-$(date +%Y-%m-%d-%H%M%S)"
mkdir -p "$backup"
for f in kdeglobals kwinrc plasmarc kcminputrc ksplashrc knighttimerc kdedefaults; do
  if [ -e "$CONFIG/$f" ]; then cp -a "$CONFIG/$f" "$backup/"; fi
done

mkdir -p "$DATA/plasma/desktoptheme" "$DATA/plasma/plasmoids" "$DATA/aurorae/themes" "$DATA/icons/tiles"
rm -rf "$DATA/plasma/desktoptheme/glass" "$DATA/plasma/plasmoids/com.john.separator" \
  "$DATA/aurorae/themes/TrafficLights" "$DATA/aurorae/themes/TrafficLightsLight"
cp -r "$SRC/glass-plasma-theme" "$DATA/plasma/desktoptheme/glass"
cp -r "$SRC/com.john.separator" "$DATA/plasma/plasmoids/"

# Title bar: the dark one as stored, the light one made from it.
themes="$DATA/aurorae/themes"
cp -r "$SRC/TrafficLights" "$themes/TrafficLights"
light="$themes/TrafficLightsLight"
cp -r "$SRC/TrafficLights" "$light"
mv "$light/TrafficLightsrc" "$light/TrafficLightsLightrc"
sed -i 's/#272c31/#eff0f1/g; s/#202428/#e3e5e7/g' "$light/decoration.svg"
sed -i 's/^ActiveTextColor=.*/ActiveTextColor=35,38,41,255/; s/^InactiveTextColor=.*/InactiveTextColor=112,125,138,255/' "$light/TrafficLightsLightrc"
sed -i 's/TrafficLights/TrafficLightsLight/g' "$light/metadata.desktop"

# Icons. The generator needs rsvg-convert and Ladybird; without them use Breeze's icons.
cp "$SRC/tiles-generate.py" "$DATA/icons/tiles/generate.py"
cp "$SRC/tiles-index.theme" "$DATA/icons/tiles/index.theme"
if python3 "$DATA/icons/tiles/generate.py" >/dev/null; then
  icons_dark=tiles icons_light=tiles-light
  mkdir -p "$DATA/icons/tiles-light"
  ln -sfn ../tiles/apps "$DATA/icons/tiles-light/apps"
  sed 's/^Name=.*/Name=Tiles Light/; s/^Comment=.*/Comment=Breeze with app icons in rounded shapes/; s/^Inherits=.*/Inherits=breeze,hicolor/' \
    "$DATA/icons/tiles/index.theme" >"$DATA/icons/tiles-light/index.theme"
else
  icons_dark=breeze-dark icons_light=breeze
  echo "Tile icons not made (needs librsvg and ladybird); using Breeze icons." >&2
fi

cursor=breeze_cursors
if [ -d /usr/share/icons/capitaine-cursors ]; then cursor=capitaine-cursors; fi

theme() { # light|dark, name, colour scheme, icons, title bar
  local dir="$DATA/plasma/look-and-feel/com.john.mac.$1"
  mkdir -p "$dir/contents"
  cat >"$dir/metadata.json" <<JSON
{ "KPackageStructure": "Plasma/LookAndFeel",
  "KPlugin": { "Id": "com.john.mac.$1", "Name": "$2", "Version": "1.0" },
  "X-Plasma-APIVersion": "2" }
JSON
  cat >"$dir/contents/defaults" <<INI
[kdeglobals][KDE]
widgetStyle=Breeze

[kdeglobals][General]
ColorScheme=$3

[kdeglobals][Icons]
Theme=$4

[plasmarc][Theme]
name=glass

[kcminputrc][Mouse]
cursorTheme=$cursor

[kwinrc][org.kde.kdecoration2]
library=org.kde.kwin.aurorae.v2
theme=__aurorae__svg__$5

[ksplashrc][KSplash]
Theme=None
INI
}
theme light "Mac Light" BreezeLight "$icons_light" TrafficLightsLight
theme dark "Mac Dark" BreezeDark "$icons_dark" TrafficLights

# Sunrise and sunset for a fixed place, so no location service is needed.
kwriteconfig6 --file knighttimerc --group General --key Source Location
kwriteconfig6 --file knighttimerc --group Location --key Automatic --type bool false
kwriteconfig6 --file knighttimerc --group Location --key Latitude -- "$LATITUDE"
kwriteconfig6 --file knighttimerc --group Location --key Longitude -- "$LONGITUDE"
systemctl --user try-restart plasma-knighttimed || true

# Applying a theme by hand turns automatic switching off, so turn it on afterwards.
kwriteconfig6 --file kwinrc --group org.kde.kdecoration2 --key ButtonsOnLeft XIA
kwriteconfig6 --file kwinrc --group org.kde.kdecoration2 --key ButtonsOnRight -- ""
plasma-apply-lookandfeel -a com.john.mac.light
kwriteconfig6 --file kdeglobals --group KDE --key DefaultLightLookAndFeel com.john.mac.light
kwriteconfig6 --file kdeglobals --group KDE --key DefaultDarkLookAndFeel com.john.mac.dark
kwriteconfig6 --notify --file kdeglobals --group KDE --key AutomaticLookAndFeel true
qdbus6 org.kde.kded6 /kded org.kde.kded6.unloadModule lookandfeelautoswitcher >/dev/null || true
qdbus6 org.kde.kded6 /kded org.kde.kded6.loadModule lookandfeelautoswitcher >/dev/null || true

echo "Desktop set up. Previous settings are in $backup"
