# chess-2

Chess on 12x12 maps with walls, pits, ledges, stairs, and three floor levels.

The repo holds a C99 rules library (`src/chess2.h`), a zero-allocation Nim server (`src/server/`), a Three.js web client (`src/web/`), and a terminal board (`src/main.c`).

## Build and run

You need bash, curl, sha256sum, python3, a C99 compiler (`CC`), `ar`, Nim 2.4+, and Zig (or clang with `wasm-ld`).

```sh
./download-deps.sh
./build.sh            # debug
./build.sh release    # release
build/chess2-server --host 0.0.0.0 --port 8080 --web build/web
```

Run tests after a build (Node 20+ for JS tests):

```sh
build/rules_test
build/server_test
node tests/packs_test.mjs
node tests/e2e_server_test.mjs
```

Run the terminal board with `build/chess2 [quarry|trench|keep|canyon]`, or pass a depth for perft counts.

## Rules

Rules follow chess, with these differences:

- Pawns move 1 square orthogonally (2 on the first move) and capture 1 square diagonally. There is no en passant.
- Pawns promote to a queen on enemy non-pawn start squares.
- Castling moves the king 2 squares toward a rook on the same flat level with no walls, pits, or ledges between them.
- Walls and pits block slides, and knights jump over them. Diagonals pass one wall corner, not two touching corners.
- Crossing a ledge ends the move on the first square past it, including captures. Stairs do not stop slides.
- 50 moves each without a capture or promotion are a draw.

## Packs

Add layered `.zip` packs by URL (host must allow CORS) or from disk in the packs tab. Top packs override bottom packs. Every file is optional:

```text
pack.json                                    # colors, sides, roughness, tintPieces, pieceScale
textures/{light,dark,sunken,high,wall,pit}.{png,webp,jpg}
pieces/{P,N,B,R,Q,K}.glb                     # or white_<T>.glb, black_<T>.glb
icons/{w,b}{P,N,B,R,Q,K}.{svg,png,webp}
```

## Limits

- Maps are at most 16x16 (`src/maps.c`).
- Insufficient material does not draw automatically.
- The server holds at most 64 rooms and 128 connections in memory, and drops empty rooms after 5 minutes.
