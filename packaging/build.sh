#!/bin/bash
# Builds dist/TengesaPOS.zip - a folder a person can unzip and double-click to test locally.
set -e
cd "$(dirname "$0")/.."
OUT=dist/TengesaPOS
rm -rf dist && mkdir -p "$OUT/server"
cp -r app "$OUT/app"
cp -r server/lib server/admin server/server.js server/package.json server/.env.example "$OUT/server/"
cp packaging/test.env "$OUT/server/test.env"
cp packaging/START-WINDOWS.bat packaging/START-MAC.command packaging/START-LINUX.sh packaging/HOW-TO-TEST.txt README.md "$OUT/"
chmod +x "$OUT/START-MAC.command" "$OUT/START-LINUX.sh"
sed -i 's/$/\r/' "$OUT/START-WINDOWS.bat" "$OUT/HOW-TO-TEST.txt"   # Windows line endings
(cd dist && zip -qr TengesaPOS.zip TengesaPOS)
echo "Built dist/TengesaPOS.zip ($(du -h dist/TengesaPOS.zip | cut -f1))"
