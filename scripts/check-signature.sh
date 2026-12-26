#!/bin/bash
# Whether apps are signed so that a stranger's Mac opens them: by the team given, with the hardened runtime, also
# node-pty's parts inside, notarised and stapled. SKIP_NOTARY=1 leaves the last two out, for a build signed on one's own Mac.
#   scripts/check-signature.sh <team id> <mag.app>...
set -euo pipefail

team=$1
shift
fail() {
  echo "::error::$1"
  exit 1
}

for app in "$@"; do
  codesign --verify --deep --strict --verbose=2 "$app"
  pty="$app/Contents/Resources/app.asar.unpacked/node_modules/node-pty/prebuilds"
  parts=("$app")
  while IFS= read -r part; do parts+=("$part"); done < <(find "$pty" -type f)
  [ "${#parts[@]}" -eq 3 ] || fail "$app: node-pty should have two files for one kind of Mac, not: ${parts[*]:1}"
  for part in "${parts[@]}"; do
    about=$(codesign -dvv "$part" 2>&1)
    grep -qx "TeamIdentifier=$team" <<< "$about" || fail "$part is not signed by the team $team: $(grep TeamIdentifier <<< "$about")"
    grep -qE 'flags=.*runtime' <<< "$about" || fail "$part does not have the hardened runtime"
  done
  [ -x "$(find "$pty" -name spawn-helper)" ] || fail "$app: spawn-helper cannot be run"
  if [ -z "${SKIP_NOTARY:-}" ]; then
    xcrun stapler validate "$app"
    spctl --assess --type execute --verbose=2 "$app"
  fi
  echo "$app: signed by $team, with node-pty inside"
done
