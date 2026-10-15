#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

# Keep local workspace/registry paths out of binary panic strings and debug data.
# Encoded flags preserve paths containing spaces without shell re-evaluation.
workspace_root=$(cd ../.. && pwd -P)
registry_root=${CARGO_HOME:-"$HOME/.cargo"}
mkdir -p "$registry_root"
registry_root=$(cd "$registry_root" && pwd -P)
export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$workspace_root=/essential-budget-source"$'\x1f'"--remap-path-prefix=$registry_root=/cargo-source"

case "$(uname -s)" in
  Darwin) bundle=app ;;
  Linux) bundle=deb ;;
  *) printf '%s\n' 'This build proof requires macOS or Linux.' >&2; exit 2 ;;
esac
vite build
case "${1:-}" in
  debug) tauri build --debug --features native-test --bundles "$bundle" -- --locked ;;
  release) tauri build --bundles "$bundle" -- --locked --no-default-features ;;
  *) printf '%s\n' 'Expected debug or release build mode.' >&2; exit 2 ;;
esac
