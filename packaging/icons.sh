#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# The transparent website wordmark is the master for every desktop surface.
source_image=packages/ui/public/fenocroft.webp
icons=crates/feno-desktop/icons
magick "$source_image" -resize 128x128 -strip "PNG32:$icons/icon.png"
magick "$source_image" -resize 32x32 -strip "PNG32:$icons/32x32.png"
# librsvg needs a self-contained PNG rather than an external WebP reference.
{
  printf '%s\n' '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 128 128" width="128" height="128">'
  printf '  <image width="128" height="128" xlink:href="data:image/png;base64,'
  base64 -w0 "$icons/icon.png"
  printf '"/>\n</svg>\n'
} > packaging/desktop/dev.fenocroft.FenoDesktop.svg
