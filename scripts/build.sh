#!/usr/bin/env bash
# Builds the WebAssembly engine and copies it to docs/.
# Needs: git, cmake, ninja, and an activated Emscripten SDK (emcc on PATH).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/fallout2-ce-src"
COMMIT="e97087b9582f37075db347a89898887320753f8b"

if [ ! -d "$SRC" ]; then
  git clone https://github.com/alexbatalov/fallout2-ce.git "$SRC"
fi
cd "$SRC"
git fetch --quiet origin "$COMMIT" 2>/dev/null || true
git checkout --quiet -f "$COMMIT"
git clean -fdq
git apply "$ROOT/patches/browser.patch"

BUILD="$ROOT/build"
mkdir -p "$BUILD"
cd "$BUILD"
emcmake cmake -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_CXX_FLAGS_RELEASE="-O2" "$SRC"
ninja
cp fallout2-ce.js fallout2-ce.wasm "$ROOT/docs/"
echo "Done. Output in docs/"
