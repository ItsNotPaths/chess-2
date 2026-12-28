#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

CC=${CC:-cc}
AR=${AR:-ar}
NIM=${NIM:-nim}

c_flags=(-std=c99 -pedantic -Wall -Wextra)
nim_flags=(--mm:none --hints:off --passC:-Isrc)
wasm_opt=-O2
case "${1:-debug}" in
    debug)
        c_flags+=(-g -O0 -fsanitize=address,undefined)
        nim_flags+=(--passL:-fsanitize=address,undefined)
        ;;
    release)
        c_flags+=(-O2)
        nim_flags+=(-d:release --panics:on)
        ;;
    *)
        echo "usage: [CC=compiler] ./build.sh [debug|release]" >&2
        exit 2
        ;;
esac

for tool in "$CC" "$AR" "$NIM"; do
    command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 1; }
done

if [ ! -f vendor/three/three.module.min.js ] || [ ! -f vendor/three/loaders/GLTFLoader.js ] || [ ! -f vendor/pieces/K.glb ] || [ ! -f vendor/icons/wK.svg ]; then
    echo "missing vendored assets: run ./download-deps.sh first" >&2
    exit 1
fi

wasm_cc=""
if command -v zig >/dev/null; then
    wasm_cc="zig"
elif command -v clang >/dev/null && command -v wasm-ld >/dev/null; then
    wasm_cc="clang"
else
    echo "missing tool: zig (or clang + wasm-ld) for wasm32 build" >&2
    exit 1
fi

mkdir -p build
for source in chess2 maps; do
    "$CC" "${c_flags[@]}" -ffreestanding -c "src/$source.c" -o "build/$source.o"
done
rm -f build/libchess2.a
"$AR" rcs build/libchess2.a build/chess2.o build/maps.o
"$CC" "${c_flags[@]}" src/main.c build/libchess2.a -o build/chess2
"$CC" "${c_flags[@]}" tests/rules_test.c build/libchess2.a -o build/rules_test

rm -rf build/web
mkdir -p build/web/vendor/three build/web/vendor/pieces build/web/vendor/icons
cp -r src/web/. build/web/
cp -r vendor/three/. build/web/vendor/three/
cp vendor/pieces/*.glb vendor/pieces/LICENSE build/web/vendor/pieces/
cp vendor/icons/*.svg vendor/icons/LICENSE build/web/vendor/icons/

wasm_exports=(c2_maps c2_map_count c2_is_floor c2_is_stairs c2_top_level c2_low_level c2_promotes c2_start c2_in_check c2_moves_from c2_play)
if [ "$wasm_cc" = "zig" ]; then
    zig cc -target wasm32-freestanding -std=c99 "$wasm_opt" -nostdlib -Wl,--no-entry \
        "${wasm_exports[@]/#/-Wl,--export=}" src/chess2.c src/maps.c -o build/web/chess2.wasm
else
    clang --target=wasm32 -std=c99 "$wasm_opt" -nostdlib -Wl,--no-entry \
        "${wasm_exports[@]/#/-Wl,--export=}" src/chess2.c src/maps.c -o build/web/chess2.wasm
fi

rm -f build/chess2-server build/server_test
"$NIM" c "${nim_flags[@]}" --passL:build/libchess2.a -o:build/chess2-server src/server/server.nim
"$NIM" c "${nim_flags[@]}" --passL:build/libchess2.a -o:build/server_test tests/server_test.nim
