#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if [ "$#" -ne 0 ]; then
    echo "usage: ./download-deps.sh" >&2
    exit 2
fi

for tool in curl sha256sum python3; do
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
    curl -fsSL -A "chess-2/0.1" "$url" -o "$tmp"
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

# Staunton 3D chess pieces from Poly Haven (CC0 1.0 Public Domain).
PH_GLTF="vendor/pieces/_src/chess_set_1k.gltf"
PH_BIN="vendor/pieces/_src/chess_set.bin"

if [ ! -f vendor/pieces/K.glb ] || [ ! -f vendor/pieces/LICENSE ]; then
    fetch "https://dl.polyhaven.org/file/ph-assets/Models/gltf/1k/chess_set/chess_set_1k.gltf" \
        "$PH_GLTF" \
        "3e21ecd0c2ffb703dfdb3f3ea7a379c1dbd4ec513ba2cb8e6cb1e5f276d7eb91"
    fetch "https://dl.polyhaven.org/file/ph-assets/Models/gltf/8k/chess_set/chess_set.bin" \
        "$PH_BIN" \
        "c73476fd032a2cb4a9c256f70573eed260708132fdc42fec161c6216711560b3"

    python3 - "$PH_GLTF" "$PH_BIN" "vendor/pieces" <<'PY'
import json, os, struct, sys

gltf_path, bin_path, out_dir = sys.argv[1:4]
gltf = json.load(open(gltf_path))
raw = open(bin_path, "rb").read()

SCALE = 16.5
PIECES = {
    "P": "piece_pawn_white_01",
    "N": "piece_knight_white_01",
    "B": "piece_bishop_white_01",
    "R": "piece_rook_white_01",
    "Q": "piece_queen_white",
    "K": "piece_king_white",
}
COMP_SIZE = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}
TYPE_CNT = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}

def slice_accessor(acc_idx):
    acc = gltf["accessors"][acc_idx]
    bv = gltf["bufferViews"][acc["bufferView"]]
    stride = bv.get("byteStride")
    csize = COMP_SIZE[acc["componentType"]] * TYPE_CNT[acc["type"]]
    off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    if stride and stride != csize:
        out = bytearray()
        for i in range(acc["count"]):
            out += raw[off + i * stride : off + i * stride + csize]
        return bytes(out), acc
    return raw[off : off + acc["count"] * csize], acc

def write_glb(path, pos_bytes, norm_bytes, idx_bytes, pos_acc, idx_acc):
    # Scale uniformly and ground bottom at y = 0, centered on X/Z.
    n = pos_acc["count"]
    verts = [struct.unpack_from("<fff", pos_bytes, i * 12) for i in range(n)]
    xs, ys, zs = [v[0] for v in verts], [v[1] for v in verts], [v[2] for v in verts]
    cx, cy, cz = (min(xs) + max(xs)) / 2, min(ys), (min(zs) + max(zs)) / 2
    scaled = bytearray()
    lo = [1e9, 1e9, 1e9]
    hi = [-1e9, -1e9, -1e9]
    for x, y, z in verts:
        p = ((x - cx) * SCALE, (y - cy) * SCALE, (z - cz) * SCALE)
        for k in range(3):
            lo[k] = min(lo[k], p[k])
            hi[k] = max(hi[k], p[k])
        scaled += struct.pack("<fff", *p)

    buf = bytearray()
    def append_chunk(b):
        while len(buf) % 4: buf.append(0)
        start = len(buf)
        buf.extend(b)
        return start, len(b)

    p_off, p_len = append_chunk(scaled)
    n_off, n_len = append_chunk(norm_bytes)
    i_off, i_len = append_chunk(idx_bytes)
    while len(buf) % 4: buf.append(0)

    doc = {
        "asset": {"version": "2.0", "generator": "chess-2 download-deps.sh"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "materials": [{"pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1], "metallicFactor": 0.0, "roughnessFactor": 0.48}}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1}, "indices": 2, "material": 0}]}],
        "buffers": [{"byteLength": len(buf)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": p_off, "byteLength": p_len, "target": 34962},
            {"buffer": 0, "byteOffset": n_off, "byteLength": n_len, "target": 34962},
            {"buffer": 0, "byteOffset": i_off, "byteLength": i_len, "target": 34963},
        ],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": n, "type": "VEC3", "min": lo, "max": hi},
            {"bufferView": 1, "componentType": 5126, "count": n, "type": "VEC3"},
            {"bufferView": 2, "componentType": idx_acc["componentType"], "count": idx_acc["count"], "type": "SCALAR"},
        ],
    }
    jbytes = json.dumps(doc, separators=(",", ":")).encode()
    while len(jbytes) % 4: jbytes += b" "
    total = 12 + 8 + len(jbytes) + 8 + len(buf)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(jbytes), 0x4E4F534A))
        f.write(jbytes)
        f.write(struct.pack("<II", len(buf), 0x004E4942))
        f.write(buf)

for code, node_name in PIECES.items():
    node = next(n for n in gltf["nodes"] if n.get("name") == node_name)
    prim = gltf["meshes"][node["mesh"]]["primitives"][0]
    pos_b, pos_a = slice_accessor(prim["attributes"]["POSITION"])
    norm_b, _ = slice_accessor(prim["attributes"]["NORMAL"])
    idx_b, idx_a = slice_accessor(prim["indices"])
    write_glb(os.path.join(out_dir, f"{code}.glb"), pos_b, norm_b, idx_b, pos_a, idx_a)
PY

    cat > vendor/pieces/LICENSE <<'LIC'
Poly Haven "Chess Set" (chess_set) by Rico Cilliers
https://polyhaven.com/a/chess_set

License: CC0 1.0 Universal (Public Domain Dedication)
https://creativecommons.org/publicdomain/zero/1.0/
LIC
    rm -rf vendor/pieces/_src
fi
