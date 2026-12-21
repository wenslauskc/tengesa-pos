#!/usr/bin/env bash
# Set a new app version so every till downloads the update:  ./deploy/release.sh 1.4.1
set -euo pipefail
V="${1:?Usage: ./deploy/release.sh 1.4.1}"
cd "$(dirname "$0")/.."
sed -i "s/APP_VERSION = '[^']*'/APP_VERSION = '$V'/" app/js/license.js
sed -i "s/const VERSION = 'tengesa-v[^']*'/const VERSION = 'tengesa-v$V'/" app/sw.js
grep -H "APP_VERSION =" app/js/license.js; grep -H "const VERSION" app/sw.js
echo "Now commit and push to main. The server updates within 5 minutes and tills follow by themselves."
