#!/bin/zsh
# 用法：./build.sh        生成 dist/素笺.app
#       ./build.sh test   生成带测试桥的版本（build/test/素笺.app）
set -e
cd "${0:A:h}"
[[ -d editor/node_modules ]] || (cd editor && npm ci)
(cd editor && node build.mjs >/dev/null)
if [[ $1 == test ]]; then OUT=build/test; FLAGS=(-DSJTEST); ID=local.sujian.test; else OUT=dist; FLAGS=(); ID=local.sujian.editor; fi
APP="$OUT/素笺.app"; rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/zh-Hans.lproj"
swiftc -O -wmo -swift-version 5 -target $(uname -m)-apple-macos15.0 $FLAGS app/*.swift -o "$APP/Contents/MacOS/Sujian" -framework AppKit -framework WebKit
strip -x "$APP/Contents/MacOS/Sujian"
cp app/Info.plist "$APP/Contents/Info.plist"; plutil -replace CFBundleIdentifier -string $ID "$APP/Contents/Info.plist"
cp -R editor/dist "$APP/Contents/Resources/web"
[[ -f icon/AppIcon.icns ]] && cp icon/AppIcon.icns "$APP/Contents/Resources/"
codesign --force -s - "$APP" 2>/dev/null
du -sh "$APP"
