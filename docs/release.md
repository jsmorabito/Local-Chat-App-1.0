# Releasing

A release has a macOS part and a Linux part, and either can be released alone. Each platform has
its own **update feed**: a small JSON file the installed app reads to find out whether there is a
newer version for it. They all live as files on one GitHub release named `update-feeds` (a
pre-release, so it is never the "latest" release):

- `latest-darwin-aarch64.json`, written by `scripts/release-mac.sh`.
- `latest-linux-x86_64.json`, written by the Linux workflow.

The app reads `releases/download/update-feeds/latest-{{target}}-{{arch}}.json` (the updater fills
in the platform), so a Linux-only release changes only the Linux feed and Mac copies see nothing.
A feed is never replaced by an older version, so re-running an older release can't take it back.

Copies from before the feeds (0.14.0 and older) read `releases/latest/download/latest.json` of the
repository's latest release instead, and the new app falls back to it. That file is still made for
a release made on the Mac, with both platforms in it, and a Linux-only release has none of it, so
those older copies only update when a release is made for both.

## macOS (on the Mac)

1. Merge to `main`, bump the version, tag it `vX.Y.Z`.
2. Run `scripts/release-mac.sh [notes]`. It builds, signs and prints the files to upload and the
   commands to publish the Mac feed.
3. `gh release create vX.Y.Z <those files> --notes-file …`. The release's `latest.json` starts with
   a `darwin-aarch64` entry (for the older copies).
4. Run the two `gh release …update-feeds` commands the script printed. The first makes the
   `update-feeds` release if there isn't one yet.

## Linux (GitHub builds it)

Publishing the release starts `.github/workflows/release-linux.yml`. It builds the AppImage on
Ubuntu 22.04, signs it for the updater, uploads it and its `.sig` to the release, and publishes
`latest-linux-x86_64.json` to `update-feeds`. If the release is also the repository's latest (it
was made on the Mac), it adds a `linux-x86_64` entry to that release's `latest.json` too (the Mac
entry stays); the Mac files can still be uploading when it starts, so it waits up to 10 minutes for
`latest.json`.

**A Linux-only release:** merge to `main`, bump the version, tag it `vX.Y.Z`, then
`gh release create vX.Y.Z --latest=false --notes-file …` with no files. `--latest=false` keeps the
Mac release as the "latest", so the older copies' `latest.json` still exists. The workflow does the
rest. The release has no dmg: Mac copies stay on their version until a Mac release is made, and
then take that version's number, which can be higher than the last one they had.

**One-time setup:** add the repository secret `TAURI_SIGNING_PRIVATE_KEY`, the contents of the
updater signing key (`~/.tauri/local-chat-updater.key` on the Mac). It must be the key the app's
public key in `tauri.conf.json` belongs to, or installed copies refuse the update. If the key has
a password, also add `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Repository Settings › Secrets and
variables › Actions. Never commit the key.

To add Linux to a release that already exists (v0.13.0 has none), run the workflow by hand: Actions
› Release Linux AppImage › Run workflow, with the tag. The tag must match the app's version at that
tag. Running it again replaces the Linux files and entry. The Linux feed is only replaced if that
version is not older than the one it has, so adding Linux to an old release leaves the feed alone.
Re-running the latest version updates the feed with the new file's signature.

**Before the first feed release,** the `update-feeds` release doesn't exist: the workflow and the
Mac commands make it. Installed copies that already have the new endpoints get a 404 from it until
then and use the fallback.

## Updating on Linux

The updater replaces the AppImage file itself, so it works only for a copy that runs from an
AppImage. Download `Interfacer_X.Y.Z_amd64.AppImage` from the release, `chmod +x` it, and run it.
Settings › General then offers updates as on the Mac. A copy built from source (a plain
`local-chat` binary) can't update itself: rebuild it from `main`.

The AppImage is x86-64 and needs a recent WebKitGTK; it is built on Ubuntu 22.04 and runs on that
or newer.

## Not covered

- Linux on ARM and Windows: no builds yet.
- Signing for Linux is only the updater signature; there is nothing like Gatekeeper to satisfy.
