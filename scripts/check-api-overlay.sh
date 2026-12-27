#!/bin/sh
# Run beside the build with the API checkout, base tag and pinned revision.
set -eu
if [ "$#" -ne 3 ]; then
    echo "Usage: $0 <api checkout> <base tag> <pinned revision>" >&2
    exit 2
fi

list=$(dirname "$0")/../api-overlay.txt
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export LC_ALL=C

git -C "$1" diff --name-only --no-renames "$2..$3" -- gramps_webapi > "$tmp/changes"
sed -n 's|^gramps_webapi/\(.*\.py\)$|\1|p' "$tmp/changes" > "$tmp/python"
sort "$tmp/python" > "$tmp/changed"
sort "$list" > "$tmp/copied"
diff -u "$tmp/copied" "$tmp/changed"
