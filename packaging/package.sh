#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export DESKTOP_BINARY=${DESKTOP_BINARY:-target/release/feno-desktop}
test -x "$DESKTOP_BINARY"
export FENO_VERSION
FENO_VERSION=$(cargo metadata --format-version 1 --no-deps --locked |
  jq -er '.packages[] | select(.name == "feno-desktop") | .version')
if [[ ${GITHUB_REF_TYPE:-} == tag && $GITHUB_REF_NAME != "v$FENO_VERSION" ]]; then
  echo "Expected tag v$FENO_VERSION" >&2
  exit 1
fi
arch=$(uname -m)
case "$arch" in
  x86_64) export NFPM_ARCH=amd64 ;;
  aarch64) export NFPM_ARCH=arm64 ;;
  *) exit 2 ;;
esac
desktop-file-validate packaging/desktop/*.desktop
mkdir -p target/packages target/package-root
install -m755 "$DESKTOP_BINARY" target/package-root/feno-desktop
nfpm package -f packaging/nfpm-desktop.yaml -p deb -t "target/packages/feno-desktop_${FENO_VERSION}_${NFPM_ARCH}.deb"
nfpm package -f packaging/nfpm-desktop.yaml -p rpm -t "target/packages/feno-desktop-$FENO_VERSION-1.$arch.rpm"
