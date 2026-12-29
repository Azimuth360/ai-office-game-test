#!/usr/bin/env bash
# Pushes files to Titan one at a time; each must report SHA-256 OK. bash push-titan.sh LOG SUBPATH FILE...
# Runs from the caller folder.
L=$1; D=$2; shift 2
for f in "$@"; do o=$(/data/media-stack/bin/push-to-titan.sh "$f" "$D" 2>&1); c=$?; h=$(sha256sum "$f" | cut -d" " -f1)
if [ $c -eq 0 ] && grep -qi "sha-\?256.*ok\|ok.*sha" <<<"$o" && grep -qi "$h" <<<"$o"; then echo "OK $h $D/$(basename "$f")" >> "$L"; else echo "FAIL $h $D/$(basename "$f") :: $(tr "\n" " " <<<"$o")" >> "$L"; fi; done
