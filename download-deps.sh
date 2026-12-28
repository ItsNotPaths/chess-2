#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if [ "$#" -ne 0 ]; then
    echo "usage: ./download-deps.sh" >&2
    exit 2
fi

for tool in curl sha256sum; do
    command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 1; }
done

THREE_VER="0.180.0"
THREE_BASE="https://cdn.jsdelivr.net/npm/three@${THREE_VER}"

fetch() {
    local url=$1 dest=$2 sha=$3
    mkdir -p "$(dirname "$dest")"
    if [ -f "$dest" ] && printf '%s  %s\n' "$sha" "$dest" | sha256sum -c --status -; then
        return 0
    fi
    local tmp="${dest}.tmp"
    curl -fsSL "$url" -o "$tmp"
    if ! printf '%s  %s\n' "$sha" "$tmp" | sha256sum -c --status -; then
        rm -f "$tmp"
        echo "checksum mismatch for $dest" >&2
        exit 1
    fi
    mv "$tmp" "$dest"
}

fetch "${THREE_BASE}/build/three.module.min.js" \
    "vendor/three/three.module.min.js" \
    "e2b5ee6bccd38fd6d8a2428546b83c5f2426d84b152ef82be8055556e3b40eb6"

fetch "${THREE_BASE}/build/three.core.min.js" \
    "vendor/three/three.core.min.js" \
    "61ba0df005b05991361d040d8ff670e1aadfd0ce7aeebd1fdb0725957a8957de"

fetch "${THREE_BASE}/examples/jsm/loaders/GLTFLoader.js" \
    "vendor/three/loaders/GLTFLoader.js" \
    "67ac5551fdafa6e349bd80c8f8e5e39c136d6b2fb1ad647db9abb21dc86f9e4a"

fetch "${THREE_BASE}/examples/jsm/utils/BufferGeometryUtils.js" \
    "vendor/three/utils/BufferGeometryUtils.js" \
    "fda7e946b8e0b5ab39b779206589e7a1079a22eb24efb89d7223e03fdfb1f751"

fetch "${THREE_BASE}/LICENSE" \
    "vendor/three/LICENSE" \
    "bfe119ea4fd413f5f7ca3fcd63adb0c4a073ed39daa2fe7d3e6b769e21272601"
