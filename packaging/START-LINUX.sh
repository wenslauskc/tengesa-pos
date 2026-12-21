#!/bin/bash
cd "$(dirname "$0")/server" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "  Node.js is not installed yet. Download the LTS version from https://nodejs.org,"
  echo "  install it, then double-click START-LINUX again."
  xdg-open "https://nodejs.org/en/download" >/dev/null 2>&1
  read -r -p "Press Enter to close..."
  exit 1
fi
[ -f .env ] || cp test.env .env
echo ""
echo "  POS app:  http://localhost:8080"
echo "  Admin:    http://localhost:8080/admin   (password: admin123)"
echo "  Close this window to stop Tengesa."
echo ""
(sleep 2; xdg-open "http://localhost:8080" >/dev/null 2>&1) &
node server.js
