#!/bin/bash
# Builds GyroMouse.app.  Usage: ./build.sh [--install]
set -euo pipefail
cd "$(dirname "$0")"
# Optional: a relay address to bake in. Without it, the app asks for one in its menu.
SERVER="$(cat server.txt 2>/dev/null || true)"

swift build -c release
APP=build/GyroMouse.app
rm -rf "$APP" build/AppIcon.iconset
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" build/AppIcon.iconset
cp "$(swift build -c release --show-bin-path)/GyroMouse" "$APP/Contents/MacOS/"
for s in 16 32 128 256 512; do
  swift scripts/icon.swift "build/AppIcon.iconset/icon_${s}x${s}.png" $s rounded
  swift scripts/icon.swift "build/AppIcon.iconset/icon_${s}x${s}@2x.png" $((s * 2)) rounded
done
iconutil -c icns build/AppIcon.iconset -o "$APP/Contents/Resources/AppIcon.icns"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>de.simonbader.gyromouse</string>
  <key>CFBundleName</key><string>GyroMouse</string>
  <key>CFBundleExecutable</key><string>GyroMouse</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>26.0</string>
  <key>LSUIElement</key><true/>
  <key>GyroMouseServer</key><string>${SERVER}</string>
</dict></plist>
PLIST
# With an Apple Development certificate the Accessibility permission survives rebuilds; ad-hoc loses it.
IDENTITY="$(security find-identity -v -p codesigning | awk -F'"' '/Apple Development/ {print $2; exit}')"
codesign --force --sign "${IDENTITY:--}" --identifier de.simonbader.gyromouse "$APP"

if [ "${1:-}" = "--install" ]; then
  pkill -x GyroMouse || true
  rm -rf /Applications/GyroMouse.app
  cp -R "$APP" /Applications/
  open /Applications/GyroMouse.app
fi
echo "OK: $APP (${SERVER:-Server wird im Menü eingetragen})"
