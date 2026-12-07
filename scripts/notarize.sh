#!/usr/bin/env bash
# Notarises and staples a Developer ID-signed build of Sleeping Tabs.
#
#   scripts/notarize.sh "build/Sleeping Tabs for Safari.app"
#
# Needs a notarytool keychain profile, created once with:
#   xcrun notarytool store-credentials sleeping-tabs-for-safari --apple-id <apple-id> --team-id <TEAMID>
# (it prompts for an app-specific password). Override the name with NOTARY_PROFILE.
set -euo pipefail

APP="${1:-build/Sleeping Tabs for Safari.app}"
PROFILE="${NOTARY_PROFILE:-sleeping-tabs-for-safari}"

[[ "$(uname)" == "Darwin" ]] || { echo "error: needs macOS" >&2; exit 1; }
[[ -d "$APP" ]] || { echo "error: $APP not found; run DEVELOPMENT_TEAM=... scripts/build-safari.sh first" >&2; exit 1; }

if ! codesign -dv "$APP" 2>&1 | grep -q 'Authority=Developer ID Application'; then
  echo "error: $APP is not signed with a Developer ID Application certificate" >&2
  exit 1
fi

ZIP="$(dirname "$APP")/SleepingTabs-notarize.zip"
rm -f "$ZIP"
ditto -c -k --keepParent "$APP" "$ZIP"
echo "Submitting $ZIP (profile: $PROFILE)..."
xcrun notarytool submit "$ZIP" --keychain-profile "$PROFILE" --wait
xcrun stapler staple "$APP"
xcrun stapler validate "$APP"
spctl -a -vvv -t exec "$APP" || true
rm -f "$ZIP"

FINAL="$(dirname "$APP")/SleepingTabs.zip"
ditto -c -k --keepParent "$APP" "$FINAL"
echo "Notarised and stapled. Distributable archive: $FINAL"
