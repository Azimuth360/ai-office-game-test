#!/usr/bin/env bash
# Runs all checks offline inside bubblewrap. The workspace is mounted read-only at /work.
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
NODE_RT="/wx/programs/crew/dsh-test/runtime"
NODE_BIN="$NODE_RT/node-v24.24.0-linux-x64/bin"

command -v bwrap >/dev/null || { echo "verify: bwrap not found" >&2; exit 2; }
[ -x "$NODE_BIN/node" ] || { echo "verify: node not found at $NODE_BIN" >&2; exit 2; }

exec bwrap \
  --die-with-parent --new-session --unshare-net --unshare-pid \
  --ro-bind /usr /usr --ro-bind /bin /bin --ro-bind /lib /lib --ro-bind /lib64 /lib64 \
  --ro-bind /etc /etc --proc /proc --dev /dev --tmpfs /tmp \
  --ro-bind "$NODE_RT" "$NODE_RT" \
  --ro-bind "$ROOT" /work --chdir /work \
  --clearenv --setenv PATH "$NODE_BIN:/usr/bin:/bin" --setenv HOME /tmp --setenv LANG C.UTF-8 \
  /bin/bash /work/tools/verify-inner.sh
