#!/usr/bin/env bash
# Wraps extension/ in a macOS app with Apple's packager, then builds it with xcodebuild.
#
#   scripts/build-safari.sh                          # ad hoc, "Sign to Run Locally"
#   SIGNING=development scripts/build-safari.sh      # Apple Development cert (free Personal Team works)
#   SIGNING=developer-id DEVELOPMENT_TEAM=ABCDE12345 scripts/build-safari.sh   # paid: archive + Developer ID export
#
# SIGNING defaults to "adhoc", or "development" when DEVELOPMENT_TEAM is set. For "development"
# the team ID is read from your Apple Development certificate if DEVELOPMENT_TEAM is not set.
# Optional env: BUNDLE_ID (default io.github.maxrosenthal.SleepingTabs), APP_NAME (default "Sleeping Tabs for Safari"),
#               REGENERATE=1 to recreate the Xcode project even if it exists,
#               GENERATE_ONLY=1 to only create the project and open it in Xcode (what "Open in Xcode.command" does).
# Output: build/<APP_NAME>.app. The generated project lives in build/ and is not committed.
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
APP_NAME="${APP_NAME:-Sleeping Tabs for Safari}"
BUNDLE_ID="${BUNDLE_ID:-io.github.maxrosenthal.SleepingTabs}"
BUILD="$ROOT/build"
PROJECT_DIR="$BUILD/xcode"
TEAM="${DEVELOPMENT_TEAM:-}"
if [[ -n "$TEAM" ]]; then SIGNING="${SIGNING:-development}"; else SIGNING="${SIGNING:-adhoc}"; fi
case "$SIGNING" in adhoc|development|developer-id) ;; *) echo "error: SIGNING must be adhoc, development or developer-id" >&2; exit 1 ;; esac

die() { echo "error: $*" >&2; exit 1; }

[[ "$(uname)" == "Darwin" ]] || die "this script needs macOS with Xcode"
# If the active developer directory is the Command Line Tools (the default after installing
# them), use the Xcode app directly for this run. No sudo or xcode-select change needed.
if [[ -z "${DEVELOPER_DIR:-}" ]]; then
  ACTIVE="$(xcode-select -p 2>/dev/null || true)"
  if [[ -z "$ACTIVE" || "$ACTIVE" == *CommandLineTools* ]]; then
    XCODE_APP=""
    [[ -d /Applications/Xcode.app ]] && XCODE_APP=/Applications/Xcode.app
    [[ -n "$XCODE_APP" ]] || XCODE_APP="$(mdfind "kMDItemCFBundleIdentifier == 'com.apple.dt.Xcode'" 2>/dev/null | head -1)"
    [[ -n "$XCODE_APP" ]] || XCODE_APP="$(ls -d /Applications/Xcode*.app 2>/dev/null | tail -1)"
    [[ -n "$XCODE_APP" && -d "$XCODE_APP/Contents/Developer" ]] \
      || die "Xcode.app not found. Install Xcode from the App Store (the Command Line Tools alone are not enough)."
    export DEVELOPER_DIR="$XCODE_APP/Contents/Developer"
    echo "Note: the active developer directory is the Command Line Tools; using $XCODE_APP for this build."
  fi
fi
if ! VERSION="$(xcodebuild -version 2>&1)" || ! xcodebuild -checkFirstLaunchStatus >/dev/null 2>&1; then
  echo "$VERSION" | head -3 >&2
  die "Xcode needs its first-launch setup: open Xcode once, accept the license, let it install components, then run this again."
fi
VERSION="$(head -1 <<<"$VERSION")"
echo "Using $VERSION at ${DEVELOPER_DIR:-$(xcode-select -p)}"

# Newer Xcode ships safari-web-extension-packager; older ones safari-web-extension-converter.
TOOL=""
for candidate in safari-web-extension-packager safari-web-extension-converter; do
  if xcrun --find "$candidate" >/dev/null 2>&1; then TOOL="$candidate"; break; fi
done
[[ -n "$TOOL" ]] || die "neither safari-web-extension-packager nor safari-web-extension-converter found (needs full Xcode, not just the Command Line Tools)"
echo "Packager: $TOOL"

HELP="$(xcrun "$TOOL" --help 2>&1 || true)"
has_flag() { grep -q -- "$1" <<<"$HELP"; }

PROJ="$(find "$PROJECT_DIR" -maxdepth 2 -name '*.xcodeproj' -print -quit 2>/dev/null || true)"
if [[ -z "$PROJ" || "${REGENERATE:-0}" == "1" ]]; then
  rm -rf "$PROJECT_DIR"
  mkdir -p "$PROJECT_DIR"
  args=(--project-location "$PROJECT_DIR" --app-name "$APP_NAME" --bundle-identifier "$BUNDLE_ID")
  has_flag --macos-only && args+=(--macos-only)
  has_flag --swift && args+=(--swift)
  has_flag --no-open && args+=(--no-open)
  has_flag --no-prompt && args+=(--no-prompt)
  has_flag --force && args+=(--force)
  # Without --copy-resources the project references extension/ in place, so edits to the
  # extension only need a rebuild, not a new project.
  echo "+ xcrun $TOOL ${args[*]} extension"
  xcrun "$TOOL" "${args[@]}" "$ROOT/extension"
  PROJ="$(find "$PROJECT_DIR" -maxdepth 2 -name '*.xcodeproj' -print -quit)"
  [[ -n "$PROJ" ]] || die "packager did not produce an .xcodeproj under $PROJECT_DIR"
fi
echo "Project: $PROJ"

if [[ "${GENERATE_ONLY:-0}" == "1" ]]; then
  echo "Opening the project in Xcode."
  open "$PROJ"
  exit 0
fi

# Pick the macOS app scheme.
SCHEMES="$(xcodebuild -list -project "$PROJ" 2>/dev/null | awk '/Schemes:/{f=1;next} f&&NF{gsub(/^ +/,"");print}')"
SCHEME="$(grep -i 'macos' <<<"$SCHEMES" | head -1 || true)"
[[ -n "$SCHEME" ]] || SCHEME="$(grep -vi 'extension' <<<"$SCHEMES" | head -1 || true)"
[[ -n "$SCHEME" ]] || SCHEME="$(head -1 <<<"$SCHEMES")"
[[ -n "$SCHEME" ]] || die "no scheme found in $PROJ"
echo "Scheme: $SCHEME"

DERIVED="$BUILD/DerivedData"
OUT_APP="$BUILD/$APP_NAME.app"
rm -rf "$OUT_APP"

# Team ID of the first Apple Development certificate in the keychain (its OU field).
detect_team() {
  security find-certificate -a -c "Apple Development" -p 2>/dev/null \
    | awk '/BEGIN CERT/{c=""} {c=c $0 "\n"} /END CERT/{print c; exit}' \
    | openssl x509 -noout -subject 2>/dev/null \
    | sed -nE 's/.*OU ?= ?([A-Z0-9]{10}).*/\1/p'
}

if [[ "$SIGNING" == "development" ]]; then
  [[ -n "$TEAM" ]] || TEAM="$(detect_team || true)"
  [[ -n "$TEAM" ]] || die "no Apple Development certificate found. In Xcode: Settings > Accounts > add your Apple Account, select it, Manage Certificates... > + > Apple Development. Or pass DEVELOPMENT_TEAM=<team id>."
  echo "Signing: Apple Development, team $TEAM"
  xcodebuild -project "$PROJ" -scheme "$SCHEME" -configuration Release -derivedDataPath "$DERIVED" \
    -destination 'generic/platform=macOS' -allowProvisioningUpdates \
    DEVELOPMENT_TEAM="$TEAM" CODE_SIGN_STYLE=Automatic CODE_SIGN_IDENTITY="Apple Development" \
    build | { command -v xcpretty >/dev/null && xcpretty || cat; }
  BUILT="$(find "$DERIVED/Build/Products/Release" -maxdepth 1 -name '*.app' -print -quit)"
elif [[ "$SIGNING" == "adhoc" ]]; then
  echo "Signing: Sign to Run Locally (ad hoc)"
  xcodebuild -project "$PROJ" -scheme "$SCHEME" -configuration Release -derivedDataPath "$DERIVED" \
    -destination 'generic/platform=macOS' \
    CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER= \
    build | { command -v xcpretty >/dev/null && xcpretty || cat; }
  BUILT="$(find "$DERIVED/Build/Products/Release" -maxdepth 1 -name '*.app' -print -quit)"
else
  [[ -n "$TEAM" ]] || die "SIGNING=developer-id needs DEVELOPMENT_TEAM=<team id> (paid Apple Developer Program)"
  echo "Signing: Developer ID, team $TEAM"
  ARCHIVE="$BUILD/SleepingTabs.xcarchive"
  EXPORT="$BUILD/export"
  rm -rf "$ARCHIVE" "$EXPORT"
  cat > "$BUILD/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>developer-id</string>
  <key>teamID</key><string>$TEAM</string>
  <key>signingStyle</key><string>automatic</string>
</dict>
</plist>
PLIST
  xcodebuild -project "$PROJ" -scheme "$SCHEME" -configuration Release -derivedDataPath "$DERIVED" \
    -destination 'generic/platform=macOS' -archivePath "$ARCHIVE" -allowProvisioningUpdates \
    DEVELOPMENT_TEAM="$TEAM" CODE_SIGN_STYLE=Automatic ENABLE_HARDENED_RUNTIME=YES \
    archive
  xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportPath "$EXPORT" \
    -exportOptionsPlist "$BUILD/ExportOptions.plist" -allowProvisioningUpdates
  BUILT="$(find "$EXPORT" -maxdepth 1 -name '*.app' -print -quit)"
fi

[[ -n "$BUILT" && -d "$BUILT" ]] || die "build finished but no .app was found"
ditto "$BUILT" "$OUT_APP"
codesign -dv "$OUT_APP" 2>&1 | grep -E 'Identifier|Authority|Signature' || true

cat <<MSG

Built: $OUT_APP

Next steps:
  1. open "$OUT_APP"        (launch once so macOS registers the extension, then quit it)
  2. Safari > Settings > Extensions > tick "Sleeping Tabs"
  3. Click "Always Allow on Every Website" (or Edit Websites > Other Websites: Allow)
MSG
case "$SIGNING" in
  adhoc) echo "  0. First: Safari > Settings > Developer > tick \"Allow unsigned extensions\" (resets on every Safari launch)" ;;
  development) echo "  If Safari does not list the extension: Safari > Settings > Developer > tick \"Allow unsigned extensions\"" ;;
  developer-id) echo "  Then notarise: scripts/notarize.sh \"$OUT_APP\"" ;;
esac
