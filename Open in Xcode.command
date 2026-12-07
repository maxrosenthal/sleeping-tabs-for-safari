#!/bin/bash
# Double-click in Finder: creates the Xcode project for Sleeping Tabs (in build/xcode, not
# committed) and opens it in Xcode. Safe to run again; an existing project is reused.
cd "$(dirname "$0")" || exit 1
GENERATE_ONLY=1 scripts/build-safari.sh
status=$?
if [[ $status -ne 0 ]]; then
  echo
  echo "Something went wrong (see above). Press Return to close."
  read -r
fi
exit $status
