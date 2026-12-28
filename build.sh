#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

CC=${CC:-cc}
AR=${AR:-ar}
flags=(-std=c99 -pedantic -Wall -Wextra)
case "${1:-debug}" in
    debug) flags+=(-g -O0 -fsanitize=address,undefined) ;;
    release) flags+=(-O2) ;;
    *) echo "usage: [CC=compiler] ./build.sh [debug|release]" >&2; exit 2 ;;
esac
for tool in "$CC" "$AR"; do
    command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 1; }
done

mkdir -p build
for source in chess2 maps; do
    "$CC" "${flags[@]}" -ffreestanding -c "src/$source.c" -o "build/$source.o"
done
rm -f build/libchess2.a
"$AR" rcs build/libchess2.a build/chess2.o build/maps.o
"$CC" "${flags[@]}" src/main.c build/libchess2.a -o build/chess2
"$CC" "${flags[@]}" tests/rules_test.c build/libchess2.a -o build/rules_test
