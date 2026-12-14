#!/usr/bin/env bash
# Run only on a fresh, disposable Ubuntu runner with a private home directory.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
app=dev.fenocroft.FenoDesktop
arch=$(uname -m)
bundle=${1:-}
if [[ -z $bundle ]]; then
  version=$(cargo metadata --format-version 1 --no-deps --locked |
    jq -er '.packages[] | select(.name == "feno-desktop") | .version')
  bundle="target/packages/feno-desktop-${version}-${arch}.flatpak"
fi
flatpak --user remote-add --if-not-exists flathub https://flathub.org/repo/flathub.flatpakrepo
if [[ -f $bundle ]]; then
  flatpak --user install -y --noninteractive --bundle --reinstall "$bundle"
else
  flatpak-builder --user --install --install-deps-from=flathub --force-clean \
    --state-dir=target/flatpak-state \
    target/flatpak-build "packaging/flatpak/$app.yml"
fi
flatpak run --command=sh "$app" -ec '
  ssh -V
  test -f /app/share/applications/dev.fenocroft.FenoDesktop.desktop
  test -f /app/share/metainfo/dev.fenocroft.FenoDesktop.metainfo.xml
  test -f /app/share/icons/hicolor/scalable/apps/dev.fenocroft.FenoDesktop.svg
  test -f /app/share/icons/hicolor/128x128/apps/dev.fenocroft.FenoDesktop.png
  test -f /app/share/licenses/feno-desktop/LICENSE
  ldd /app/bin/feno-desktop > /tmp/linked
  if grep "not found" /tmp/linked; then exit 1; fi
'

# Exercise the installed sandbox's agent socket, known_hosts mount and SSH
# configuration with disposable keys. The private key stays outside the app.
# Keep authorized_keys beneath $HOME: sshd StrictModes rejects a path
# descending through the world-writable /tmp directory.
work=$(mktemp -d "$HOME/.desktop-ssh.XXXXXXXX")
install -d -m700 "$HOME/.ssh"
test ! -e "$HOME/.ssh/config"
test ! -e "$HOME/.ssh/known_hosts"
eval "$(ssh-agent -s)"
cleanup() {
  ssh-agent -k >/dev/null
  if [[ -s "$work/pid" ]]; then sudo kill "$(cat "$work/pid")" || true; fi
  rm -f "$HOME/.ssh/config" "$HOME/.ssh/known_hosts"
  rm -rf "$work"
}
trap cleanup EXIT
ssh-keygen -q -t ed25519 -N '' -f "$work/client"
ssh-keygen -q -t ed25519 -N '' -f "$work/host"
ssh-add "$work/client"
flatpak run --command=ssh-add "$app" -l
printf 'Host desktop-fixture\n  HostName 127.0.0.1\n  Port 22922\n  User %s\n' "$USER" > "$HOME/.ssh/config"
printf '[127.0.0.1]:22922 %s\n' "$(cat "$work/host.pub")" > "$HOME/.ssh/known_hosts"
sudo mkdir -p /run/sshd
sudo /usr/sbin/sshd -E "$work/sshd.log" -f /dev/null -h "$work/host" -p 22922 \
  -o ListenAddress=127.0.0.1 -o "PidFile=$work/pid" -o "AuthorizedKeysFile=$work/client.pub" \
  -o PasswordAuthentication=no -o "AllowUsers=$USER" -o UsePAM=yes
if ! flatpak run --command=ssh "$app" -o BatchMode=yes -o StrictHostKeyChecking=yes desktop-fixture true; then
  sudo cat "$work/sshd.log"
  exit 1
fi
