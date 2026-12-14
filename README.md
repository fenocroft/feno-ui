# FenoCroft UI

`packages/ui` is the React application served by `fenod` and embedded in the Tauri desktop client. The desktop hub connects to multiple daemons. The browser uses the daemon that served the page.

## Build and test

Use Node 24+, pnpm 10.32.1 and stable Rust. Run from this repository's root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @fenocroft/ui exec tsc --noEmit
pnpm --filter @fenocroft/ui exec vitest run
pnpm --filter @fenocroft/ui build
cargo test --locked -p feno-desktop
cargo run --locked -p feno-desktop
```

The desktop build requires the web build first. On Fedora:

```sh
sudo dnf install gcc-c++ pkgconf-pkg-config openssl-devel gtk3-devel \
  webkit2gtk4.1-devel javascriptcoregtk4.1-devel libsoup3-devel \
  libayatana-appindicator-gtk3-devel librsvg2-devel dbus-devel libxdo-devel
```

On Debian or Ubuntu:

```sh
sudo apt install build-essential pkg-config libssl-dev libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev librsvg2-dev libdbus-1-dev libxdo-dev
```

## Connect

- **Local:** start `fenod` under your own user. The desktop uses `$XDG_RUNTIME_DIR/feno/control.sock`.
- **SSH:** first connect in a terminal to confirm the host key and add your key to the SSH agent. Use `user@host` or `ssh://user@host:22?socket=/run/user/1000/feno/control.sock` in the desktop. The server only needs its Unix listener.
- **HTTPS:** use a trusted HTTPS endpoint and a scoped token from `feno token create` on the daemon machine. Supply the token in the native prompt. The OS credential store must be unlocked. Connection metadata is separate, in `~/.config/feno/desktop-profiles.toml`.
- **Browser:** follow the [daemon setup](https://github.com/fenocroft/feno-agent/blob/main/docs/architecture.md#browser-access). For a local source build with sibling checkouts:

```sh
cd ../feno-agent
FENO_UI_DIST_DIR="$PWD/../feno-ui/packages/ui/dist" cargo build --release -p fenod
```

For rendering issues on Wayland, launch `FENO_DESKTOP_SAFE_RENDER=1 feno-desktop`.

## Contracts and releases

Refresh generated REST and SSE types from a sibling `feno-agent` checkout before building an API change:

```sh
(cd ../feno-agent && cargo run -p xtask -- export-ui-types --out ../feno-ui/packages/ui/src/api/feno-api-types.ts)
```

For local Linux packages, build the UI, run `cargo build --locked --release -p feno-desktop`, then `bash packaging/package.sh` with nFPM 2.45, `jq` and `desktop-file-validate` on PATH. Outputs land in `target/packages/`. To build a single-file `.flatpak` bundle for the current architecture into `target/packages/`:

```sh
bash packaging/flatpak/build.sh
flatpak install --user target/packages/feno-desktop-*-"$(uname -m)".flatpak
```

Or install directly from the Flatpak manifest:

```sh
flatpak-builder --user --install --force-clean --state-dir=target/flatpak-state target/flatpak-build packaging/flatpak/dev.fenocroft.FenoDesktop.yml
```

Use GNOME Platform and SDK 50. The runtime includes OpenSSH. Flatpak shares the SSH agent and reads only `~/.ssh/config` and `~/.ssh/known_hosts` from the host SSH directory. Use `ssh-add` and connect once on the host before connecting in the app. Profiles that depend on separate `Include` files or local private keys should use the native packages.

The UI logo is the transparent `assets/fenocroft.webp` from fenocroft.dev. Replace `packages/ui/public/fenocroft.webp` and run `bash packaging/icons.sh` with ImageMagick to refresh the desktop icons.

Publish the UI tag before the corresponding agent tag. The UI workflow checks macOS compilation, builds Linux amd64 and arm64 `.deb`, `.rpm`, and `.flatpak` packages, and publishes the browser distribution, API types and `SHA256SUMS`. The Pages dispatch requires `FENOCROFT_PAGES_DISPATCH_TOKEN`. The agent workflow checks the matching release's checksums and API types before compiling `fenod`.
