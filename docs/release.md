# Releasing

A release has a macOS part and a Linux part. Both end up on the same GitHub release, and both are
listed in its `latest.json`, which is what the in-app updater reads.

## macOS (on the Mac)

1. Merge to `main`, bump the version, tag it `vX.Y.Z`.
2. Run `scripts/release-mac.sh [notes]`. It builds, signs and prints the files to upload.
3. `gh release create vX.Y.Z <those files> --notes-file …`. The release's `latest.json` starts with
   a `darwin-aarch64` entry.

## Linux (GitHub builds it)

Publishing the release starts `.github/workflows/release-linux.yml`. It builds the AppImage on
Ubuntu 22.04, signs it for the updater, uploads it and its `.sig` to the release, and adds a
`linux-x86_64` entry to `latest.json` (the Mac entry stays). The Mac files can still be uploading
when it starts: it waits up to 10 minutes for `latest.json`.

**One-time setup:** add the repository secret `TAURI_SIGNING_PRIVATE_KEY`, the contents of the
updater signing key (`~/.tauri/local-chat-updater.key` on the Mac). It must be the key the app's
public key in `tauri.conf.json` belongs to, or installed copies refuse the update. If the key has
a password, also add `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Repository Settings › Secrets and
variables › Actions. Never commit the key.

To add Linux to a release that already exists (v0.13.0 has none), run the workflow by hand: Actions
› Release Linux AppImage › Run workflow, with the tag. The tag must match the app's version at that
tag. Running it again replaces the Linux files and entry.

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
