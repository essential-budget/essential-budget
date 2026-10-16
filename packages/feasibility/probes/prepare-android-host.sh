#!/bin/bash
set -euo pipefail
# This script runs only inside the disposable cloud host's source workspace.
test "$(uname -s)" = Linux
test "$(uname -m)" = x86_64
test "$PWD" = /work
test "$(id -un)" = probe
test ! -e /work/.local/android-tools
mkdir -p /work/.local/android-tools
cd /work/.local/android-tools
curl --fail --silent --show-error --location https://nodejs.org/dist/v22.22.3/node-v22.22.3-linux-x64.tar.xz -o node.tar.xz
printf '%s  %s\n' 2e5d13569282d016861fae7c8f935e741693c269101a5bebcf761a5376d1f99f node.tar.xz | sha256sum --check
tar -xf node.tar.xz
curl --fail --silent --show-error --location https://github.com/oven-sh/bun/releases/download/bun-v1.3.13/bun-linux-x64.zip -o bun.zip
printf '%s  %s\n' 79c0771fa8b92c33aae41e15a0e0d307ea99d0e2f00317c71c6c53237a78e25a bun.zip | sha256sum --check
unzip -q bun.zip
rm node.tar.xz bun.zip
export PATH="/work/.local/android-tools/node-v22.22.3-linux-x64/bin:/work/.local/android-tools/bun-linux-x64:$PATH"
cd /work
bun install --frozen-lockfile </dev/null
bun run build:recovery </dev/null
python3 -m venv .local/device-venv
.local/device-venv/bin/python -m pip install --disable-pip-version-check --no-cache-dir -r packages/feasibility/probes/device-requirements.txt </dev/null
