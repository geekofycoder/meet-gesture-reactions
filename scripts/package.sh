#!/bin/sh
# Build the zip people download from GitHub Releases.
# Usage: scripts/package.sh   ->   dist/meet-gesture-reactions-v<version>.zip
#
# The zip holds one folder, meet-gesture-reactions/, with manifest.json directly inside it, so after
# unzipping, that folder is what you choose in chrome://extensions > Load unpacked.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['version'])" "$ROOT/manifest.json")"
NAME="meet-gesture-reactions"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

mkdir -p "$STAGE/$NAME"
cd "$ROOT"
cp -R manifest.json page content shared popup icons vendor README.md LICENSE THIRD_PARTY_NOTICES.md "$STAGE/$NAME/"
find "$STAGE" -name .DS_Store -delete

mkdir -p "$ROOT/dist"
OUT="$ROOT/dist/$NAME-v$VERSION.zip"
rm -f "$OUT"
(cd "$STAGE" && zip -qr -X "$OUT" "$NAME")
echo "$OUT"
