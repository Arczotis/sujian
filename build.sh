#!/bin/zsh
# 用法：./build.sh        生成 dist/素笺.app
#       ./build.sh dmg    生成 Apple 芯片与 Intel 通用的安装包 dist/Sujian-<版本>.dmg
#       ./build.sh test   生成带测试桥的版本（build/test/素笺.app）
set -e
cd "${0:A:h}"
[[ -d editor/node_modules ]] || (cd editor && npm ci)
(cd editor && node build.mjs >/dev/null)
if [[ $1 == test ]]; then OUT=build/test; FLAGS=(-DSJTEST); ID=local.sujian.test; else OUT=dist; FLAGS=(); ID=local.sujian.editor; fi
APP="$OUT/素笺.app"; rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/zh-Hans.lproj"
if [[ $1 == dmg ]]; then ARCHS=(arm64 x86_64); else ARCHS=($(uname -m)); fi
BIN="$APP/Contents/MacOS/Sujian"; SLICES=()
for A in $ARCHS; do
  swiftc -O -wmo -swift-version 5 -target $A-apple-macos15.0 $FLAGS app/*.swift -o "$BIN.$A" -framework AppKit -framework WebKit
  SLICES+=("$BIN.$A")
done
lipo -create $SLICES -output "$BIN"; rm $SLICES; strip -x "$BIN"
cp app/Info.plist "$APP/Contents/Info.plist"; plutil -replace CFBundleIdentifier -string $ID "$APP/Contents/Info.plist"
cp -R editor/dist "$APP/Contents/Resources/web"; mv "$APP/Contents/Resources/web/THIRD-PARTY-LICENSES.txt" "$APP/Contents/Resources/"; cp LICENSE "$APP/Contents/Resources/"
[[ -f icon/AppIcon.icns ]] && cp icon/AppIcon.icns "$APP/Contents/Resources/"
codesign --force -s - "$APP" 2>/dev/null
du -sh "$APP"

if [[ $1 == dmg ]]; then
  DMG="dist/Sujian-$(plutil -extract CFBundleShortVersionString raw app/Info.plist).dmg"; STAGE=$(mktemp -d)
  ditto "$APP" "$STAGE/素笺.app"; ln -s /Applications "$STAGE/应用程序"
  hdiutil create -quiet -ov -volname 素笺 -srcfolder "$STAGE" -fs HFS+ -format ULFO "$DMG"; rm -rf "$STAGE"
  shasum -a 256 "$DMG"
fi
