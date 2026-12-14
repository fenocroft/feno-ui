#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
DESKTOP_BINARY=${DESKTOP_BINARY:-target/release/feno-desktop}
test -x "$DESKTOP_BINARY"
if [[ $(realpath "$DESKTOP_BINARY") != $(realpath -m target/release/feno-desktop) ]]; then
  mkdir -p target/release
  install -m755 "$DESKTOP_BINARY" target/release/feno-desktop
fi
FENO_VERSION=$(cargo metadata --format-version 1 --no-deps --locked |
  jq -er '.packages[] | select(.name == "feno-desktop") | .version')
if [[ ${GITHUB_REF_TYPE:-} == tag && $GITHUB_REF_NAME != "v$FENO_VERSION" ]]; then
  echo "Expected tag v$FENO_VERSION" >&2
  exit 1
fi
arch=$(uname -m)
case "$arch" in
  x86_64|aarch64) ;;
  *) echo "Unsupported Flatpak architecture: $arch" >&2; exit 2 ;;
esac
app=dev.fenocroft.FenoDesktop
branch=${FLATPAK_BRANCH:-stable}
flathub_url=https://flathub.org/repo/flathub.flatpakrepo
flatpak --user remote-add --if-not-exists flathub "$flathub_url"
mkdir -p target/packages
rm -rf target/flatpak-repo
flatpak-builder --user --install-deps-from=flathub --force-clean \
  --state-dir=target/flatpak-state \
  --default-branch="$branch" \
  --repo=target/flatpak-repo \
  target/flatpak-build \
  "packaging/flatpak/$app.yml"
bundle="target/packages/feno-desktop-${FENO_VERSION}-${arch}.flatpak"
flatpak build-bundle \
  --arch="$arch" \
  --runtime-repo="$flathub_url" \
  target/flatpak-repo \
  "$bundle" \
  "$app" \
  "$branch"
test -s "$bundle"
echo "Built $bundle"
