#!/usr/bin/env bash
set -euo pipefail

SRC="${1:-st-icon.jpeg}"
MASTER="assets/personal/st-icon.png"

mkdir -p assets/personal

if [[ -f "$SRC" ]]; then
  # Knock out white outer corners while preserving all interior gold highlights.
  W=$(magick identify -format "%w" "$SRC")
  H=$(magick identify -format "%h" "$SRC")
  WM1=$((W - 1))
  HM1=$((H - 1))
  magick "$SRC" \
    -alpha set \
    -fuzz 14% \
    -fill none \
    -draw "color 0,0 floodfill" \
    -draw "color ${WM1},0 floodfill" \
    -draw "color 0,${HM1} floodfill" \
    -draw "color ${WM1},${HM1} floodfill" \
    -channel A -morphology Erode Disk:1 -blur 0x0.6 -level 35%,100% +channel \
    -resize 1024x1024 \
    "$MASTER"
elif [[ ! -f "$MASTER" ]]; then
  echo "Missing source icon: $SRC or $MASTER" >&2
  exit 1
fi

# Prod assets
cp "$MASTER" assets/prod/black-ios-1024.png
cp "$MASTER" assets/prod/black-macos-1024.png
cp "$MASTER" assets/prod/black-universal-1024.png
magick "$MASTER" -resize 512x512 assets/prod/t3-black-web-icon-512x512.png
magick "$MASTER" -resize 192x192 assets/prod/t3-black-web-icon-192x192.png
magick "$MASTER" -resize 180x180 assets/prod/t3-black-web-apple-touch-180.png
magick "$MASTER" -resize 32x32 assets/prod/t3-black-web-favicon-32x32.png
magick "$MASTER" -resize 16x16 assets/prod/t3-black-web-favicon-16x16.png
magick "$MASTER" -define icon:auto-resize=256,128,64,48,32,16 assets/prod/t3-black-windows.ico
magick "$MASTER" -define icon:auto-resize=48,32,16 assets/prod/t3-black-web-favicon.ico

# Dev assets (subtle warm-gold tint border)
cp "$MASTER" assets/dev/blueprint-ios-1024.png
cp "$MASTER" assets/dev/blueprint-macos-1024.png
cp "$MASTER" assets/dev/blueprint-universal-1024.png
magick "$MASTER" -resize 512x512 assets/dev/blueprint-web-icon-512x512.png
magick "$MASTER" -resize 192x192 assets/dev/blueprint-web-icon-192x192.png
magick "$MASTER" -resize 180x180 assets/dev/blueprint-web-apple-touch-180.png
magick "$MASTER" -resize 32x32 assets/dev/blueprint-web-favicon-32x32.png
magick "$MASTER" -resize 16x16 assets/dev/blueprint-web-favicon-16x16.png
magick "$MASTER" -define icon:auto-resize=256,128,64,48,32,16 assets/dev/blueprint-windows.ico
magick "$MASTER" -define icon:auto-resize=48,32,16 assets/dev/blueprint-web-favicon.ico

# Nightly assets
cp "$MASTER" assets/nightly/nightly-ios-1024.png
cp "$MASTER" assets/nightly/nightly-macos-1024.png
cp "$MASTER" assets/nightly/nightly-universal-1024.png
magick "$MASTER" -resize 512x512 assets/nightly/nightly-web-icon-512x512.png
magick "$MASTER" -resize 192x192 assets/nightly/nightly-web-icon-192x192.png
magick "$MASTER" -resize 180x180 assets/nightly/nightly-web-apple-touch-180.png
magick "$MASTER" -resize 32x32 assets/nightly/nightly-web-favicon-32x32.png
magick "$MASTER" -resize 16x16 assets/nightly/nightly-web-favicon-16x16.png
magick "$MASTER" -define icon:auto-resize=256,128,64,48,32,16 assets/nightly/nightly-windows.ico
magick "$MASTER" -define icon:auto-resize=48,32,16 assets/nightly/nightly-web-favicon.ico

# Web public icons
cp assets/prod/t3-black-web-favicon.ico apps/web/public/favicon.ico
cp assets/prod/t3-black-web-favicon-16x16.png apps/web/public/favicon-16x16.png
cp assets/prod/t3-black-web-favicon-32x32.png apps/web/public/favicon-32x32.png
cp assets/prod/t3-black-web-apple-touch-180.png apps/web/public/apple-touch-icon.png
cp assets/prod/t3-black-web-icon-192x192.png apps/web/public/icon-192x192.png
cp assets/prod/t3-black-web-icon-512x512.png apps/web/public/icon-512x512.png

# Mobile adaptive icons (#240702 dark reddish background + #AB8B5A accent)
magick -size 1024x1024 xc:"#240702" apps/mobile/assets/android-icon-background-dev.png
magick -size 1024x1024 xc:"#240702" apps/mobile/assets/android-icon-background-nightly.png
magick "$MASTER" -resize 720x720 -background none -gravity center -extent 1024x1024 apps/mobile/assets/android-icon-foreground.png
cp apps/mobile/assets/android-icon-foreground.png apps/mobile/assets/android-icon-mark.png
magick -background none apps/mobile/assets/widget/T3Mark.svg -resize 96x96 -fill white -colorize 100 apps/mobile/assets/android-notification-icon.png

echo "Brand icons generated successfully from $MASTER."
