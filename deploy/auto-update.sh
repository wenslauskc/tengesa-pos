#!/usr/bin/env bash
# Pulls new code from GitHub, runs the tests, and restarts the server. If the tests fail it stays on
# the old version, so a bad push can't take the shops down. Run by the tengesa-update timer.
set -euo pipefail
APP="${APP:-/opt/tengesa-pos}"
cd "$APP"
git fetch -q origin main
OLD=$(git rev-parse HEAD); NEW=$(git rev-parse origin/main)
[ "$OLD" = "$NEW" ] && exit 0
# Don't retry a version whose tests already failed; wait for the next push.
[ -f .update-failed ] && [ "$(cat .update-failed)" = "$NEW" ] && exit 0
echo "Updating $OLD -> $NEW"
git merge -q --ff-only origin/main
if (cd server && timeout 300 npm test --silent >/tmp/tengesa-update-test.log 2>&1); then
  install -m 755 "$APP/deploy/auto-update.sh" /usr/local/bin/tengesa-update
  systemctl restart tengesa
  echo "Updated to $(grep -o "APP_VERSION = '[^']*'" app/js/license.js) ($NEW)"
else
  echo "Tests failed on $NEW, staying on $OLD. Log: /tmp/tengesa-update-test.log"
  git reset -q --hard "$OLD"
  echo "$NEW" > .update-failed
  exit 1
fi
