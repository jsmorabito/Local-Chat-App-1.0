# Setting up a Linux computer

How John's Linux machine (KDE Plasma on Wayland, CachyOS) is set up, so another one can be set up
the same way. Everything here is optional except the first section. The scripts are in
`scripts/linux/` and `scripts/install-linux.sh`.

## 1. The app as a launcher

`scripts/install-linux.sh` builds the app from this folder, installs it to `~/.local/bin`, and adds
the menu entries and autostart. Building takes several minutes on an old machine and about 3 GB of
memory while it links; close other apps first. A plain binary can't update itself, so run the
script again after pulling. (The AppImage in the release does update itself; see `release.md`.)

The app starts hidden at login (`local-chat --hidden`) and keeps the launcher window ready. The
shortcut doesn't start a new process: it runs `~/.local/bin/local-chat-trigger`, which sends the
running app a message over D-Bus (about 10 ms), and starts the app only if it isn't running. Measured
on a 2011 i5 with 6 GB: from the trigger to the window being mapped by KWin was 23–26 ms.

Assign the shortcuts in System Settings › Keyboard › Shortcuts › Add New › Application, picking
the entries the script made:

| Entry               | Shortcut used | Opens                                               |
| ------------------- | ------------- | --------------------------------------------------- |
| Local Chat launcher | Alt+Space     | the launcher (search apps, system actions, the web) |
| Local Chat note     | Meta+Z        | the floating note                                   |
| Local Chat          | Meta+A        | the main window                                     |
| Local Chat dictate  | (your choice) | starts dictation; run again to send                 |

Dictation needs turning on in the app first (Settings › Voice), with a speech model downloaded. It
is hands-free: there is no hold-to-talk on Linux, and it doesn't type into other apps. If the app
isn't running, the command only starts it; run it again to talk.

If the launcher still feels slow, the cause is usually KWin's window-open animation (System Settings
› Window Management › Desktop Effects › Scale), which applies to every window. To measure rather
than guess, load a KWin script that prints `Date.now()` in `workspace.windowAdded` and read it with
`journalctl --user`.

## 2. What the launcher finds on Linux

Type and it lists matching apps, then system actions, then a row that searches the web. The
actions are a fixed list in `apps/desktop/src-tauri/src/system_actions.rs`; the window sends back
only an id, and nothing runs through a shell. An action shows only if the program it needs exists.

- Shut down, Restart, Log out, Empty trash ask for a second Enter first.
- Lock screen, Sleep (`loginctl`, `systemctl`).
- Wi-Fi on or off (`nmcli`), Bluetooth on or off (`rfkill`), Mute (`wpctl`).
- Dark mode and Light mode (`plasma-apply-colorscheme BreezeDark` / `BreezeLight`). They change
  only the colors, so a custom global theme stays.
- Take a screenshot (`spectacle`).
- About 25 System Settings pages (`systemsettings kcm_…`): wallpaper, display, sound, network and
  more. The list checks that each page's `.desktop` file exists.

Other desktops (GNOME) get the power actions that use `systemctl` and `loginctl`, and no settings
pages. To add an action, add a line to `DEFS` in that file.

## 3. The floating chat and action windows

macOS draws traffic lights over these windows. Linux draws no native title bar for them
(`voice/panel.rs`), so the page draws three dots in the same corner (`WindowLights.svelte`; only
Close works) and rounds its own corners. Edges still resize.

## 4. Lock screen: serif clock

`sudo sh scripts/linux/serif-lock.sh` sets the clock and date to Noto Serif and removes the shadow
under them. `sudo sh scripts/linux/serif-lock.sh undo` reverts it.

Plasma's lock screen (`kscreenlocker_greet`) loads only the shell's own files in
`/usr/share/plasma/shells/org.kde.plasma.desktop/contents/lockscreen`, not a look-and-feel package,
and the clock it uses (`Clock.qml` in `org.kde.breeze.components`) is compiled into a library, so
editing that file does nothing. The script adds `SerifClock.qml` beside `LockScreenUi.qml` and
points the `Clock {` line at it. A pacman hook (`/etc/pacman.d/hooks/serif-lock.hook`) repeats it
after `plasma-workspace` or `plasma-desktop` updates. If an update renames those lines the hook
silently does nothing and the lock screen looks stock again.

To preview without locking: `/usr/lib/kscreenlocker_greet --testing`, and take a screenshot from
another terminal.

## 5. Desktop look (optional, personal taste)

John's desktop is made to feel like macOS. These are in `scripts/linux/desktop/`:

- `tiles-generate.py` and `tiles-index.theme`: an icon theme "tiles" that fits app icons into a
  rounded shape. Needs `rsvg-convert` and the Ladybird browser's icon as the template. Copy both
  to `~/.local/share/icons/tiles/` (the index as `index.theme`), run the generator again after
  installing apps, and choose the theme in System Settings › Icons.
- `glass-plasma-theme/`: a Plasma theme with translucent panels and dots under running apps. Copy
  to `~/.local/share/plasma/desktoptheme/glass`, choose it in Appearance › Plasma Style. To
  refresh after editing it, raise the version in `metadata.json` and apply it again.
- `com.john.separator/`: a thin divider widget for the dock. Copy to
  `~/.local/share/plasma/plasmoids/`.
- Panels: top and bottom set to translucent and auto-hide, by hand in edit mode.

## 6. Things that went wrong once

- The app crashed with Wayland "Error 71" when the launcher opened a second time: the blur object
  of a hidden window's destroyed surface was reused (`blur.rs`). Fixed; each call makes a new one.
- `busctl` needs `--` before `call`, or `--launcher` is read as an option.
- Compiling the Rust tests of the blur code once ran out of memory; compile with other apps closed.
