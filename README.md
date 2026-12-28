# chess-2

Chess pieces on a map in place of a board. The map has walls, pits, ledges, stairs, and three levels of floor.

This repo holds the rules as a C99 library, a zero-allocation Nim web server, a browser client with Three.js, and a terminal board. The C99 library does not allocate memory and does not use the C standard library, so the same source builds to WebAssembly for the browser and links into the Nim server.

## Build

You need bash, curl, sha256sum, python3, a C99 compiler, `ar`, Nim 2.4 or newer, and Zig (or clang with `wasm-ld`) for the WebAssembly target. The default C compiler is `cc`. To use a different one, set `CC`.

```sh
./download-deps.sh    # downloads pinned three.js, Poly Haven Staunton GLBs, and cburnett SVGs into vendor/
./build.sh            # debug build with address and undefined behavior sanitizers
./build.sh release    # optimized build
```

The build writes all outputs to `build/`:

- `build/libchess2.a` is the C99 rules library, and `src/chess2.h` is its interface.
- `build/chess2` is the terminal board.
- `build/chess2-server` is the HTTP and WebSocket game server.
- `build/web/` holds the browser client, `chess2.wasm`, vendored Three.js files, vendored Staunton `.glb` pieces, and vendored `cburnett` SVG icons.

## Run the web game

Start the server from the repo root:

```sh
build/chess2-server --host 0.0.0.0 --port 8080 --web build/web
```

Open `http://127.0.0.1:8080` in a browser. The server holds all rooms in memory with fixed-size pools and no database.

- Use the lobby list to join an open public room.
- Use the create controls to start a public or private room on any map.
- Enter a five-character code to join a private room, or share its `?room=CODE` link.
- Use the local buttons to play against the built-in bot or pass and play on one screen.
- Switch between 3D Staunton models and top-down icon pieces from the menu or the in-game top bar.

## Custom packs

Open the packs panel to add custom `.zip` packs by URL or from disk. Top packs override bottom packs, and missing files fall through to the built-in gruvbox-material defaults. The browser fetches pack URLs directly, so remote hosts must allow cross-origin requests.

Every file inside a pack `.zip` is optional:

```text
pack.json
textures/{light,dark,sunken,high,wall,pit}.png
pieces/{P,N,B,R,Q,K}.glb
pieces/{white,black}_{P,N,B,R,Q,K}.glb
icons/{w,b}{P,N,B,R,Q,K}.svg
```

`textures/` also accepts `.webp`, `.jpg`, and `.jpeg`. `pack.json` can set hex colors (`back`, `wall`, `light`, `dark`, `sunken`, `high`, `pit`, `promote`, `move`, `check`, `take`, `trail`, `sides`), `roughness` (`tile`, `wall`, `piece`), `tintPieces`, and `pieceScale`.

## Tests

Run the test suites after a build:

```sh
build/rules_test
build/server_test
node tests/packs_test.mjs
node tests/e2e_server_test.mjs
```

## Terminal board

`build/chess2 quarry` starts a game on `quarry`. You move both sides. The other maps are `trench`, `keep`, and `canyon`.

| Type | Result |
|---|---|
| `b2` | Marks the squares that the piece on `b2` can move to |
| `b2 b3` | Moves the piece from `b2` to `b3` |
| `quit` | Ends the program |

White uses uppercase letters and Black uses lowercase letters. `build/chess2 quarry 3` counts all move sequences of 1, 2, and 3 moves.

## Rules

The rules follow chess, with these differences:

- A pawn moves 1 square in any straight direction, or 2 squares on its first move. It captures 1 square diagonally in any direction.
- A pawn becomes a queen on a square where an enemy piece other than a pawn started.
- There is no en passant.
- To castle, move the king 2 squares toward a rook. The rules of chess for castling apply, and no wall, pit, or ledge can sit between the king and the rook.
- The game is a draw after 50 moves by each side without a capture or a promotion. A pawn move does not restart the count, because pawns can move back.
- Walls and pits stop all pieces except the knight, which jumps over them. No piece can stand on them.
- A diagonal move can pass one wall corner, but it cannot go between two wall corners that touch.
- A piece can climb or drop off a ledge. The move ends on the first square past the ledge, and it can capture there.
- Stairs join two levels. They do not stop a move.

## Maps

Each map is 12 by 12 squares. The maps live in `src/maps.c`, and `src/chess2.h` explains each character. After you change a map, build and run `build/rules_test`. The tests make sure that stairs join two levels, that a king can walk to every floor square, and that no side can capture on its first move.

## Limits

- A map has at most 16 squares along each edge.
- If too few pieces remain for a checkmate, the game continues until another draw rule ends it.
- The server holds at most 64 rooms and 128 connections at once, and expires empty rooms after 5 minutes.
