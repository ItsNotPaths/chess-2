# chess-2

Chess pieces on a map in place of a board. The map has walls, pits, ledges, stairs and three levels of floor.

This repo holds the rules as a small C99 library, and a terminal board to try them. The library does not allocate memory
and does not use the C standard library, so that the same source can also build to WebAssembly for a web game.

## Build

You need bash, a C99 compiler and `ar`. The default compiler is `cc`. To use a different one, set `CC`.

```sh
./build.sh            # debug build, with the address and undefined behavior sanitizers
./build.sh release    # optimized build
build/rules_test      # run the tests
```

`build/libchess2.a` is the library, and `src/chess2.h` is its interface.

## Play

`build/chess2 quarry` starts a game on the map `quarry`. You move both sides. The other maps are `trench`, `keep` and
`canyon`.

| Type | Result |
|---|---|
| `b2` | Marks the squares that the piece on `b2` can move to |
| `b2 b3` | Moves the piece from `b2` to `b3` |
| `quit` | Ends the program |

White has uppercase letters and Red has lowercase letters. `build/chess2 quarry 3` counts all move sequences of 1, 2 and
3 moves. Use it to compare two versions of the rules.

## Rules

The rules are those of chess, with these differences:

- A pawn moves 1 square in any straight direction, or 2 squares on its first move. It captures 1 square diagonally, in
  any direction.
- A pawn becomes a queen on a square where an enemy piece other than a pawn started.
- There is no en passant.
- To castle, move the king 2 squares toward a rook. The rules of chess for castling apply, and no wall, pit or ledge can
  be between the king and the rook.
- The game is a draw after 50 moves by each side without a capture or a promotion. A pawn move does not restart the
  count, because pawns can move back.
- Walls and pits stop all pieces except the knight, which jumps over them. No piece can stand on them.
- A diagonal move can pass one wall corner, but it cannot go between two wall corners that touch.
- A piece can climb or drop off a ledge. The move ends on the first square past the ledge, and it can capture there.
- Stairs join two levels. They do not stop a move.

## Maps

Each map is 12 by 12 squares, and 101 to 106 of them are floor. A chessboard has 64.

The maps are text in `src/maps.c`. `src/chess2.h` explains each character. After you change a map, build and run the
tests. They make sure that the stairs join two levels, that a king can walk to every floor square, and that no side can capture
on its first move.

## Limits

- A map has at most 16 squares along each edge.
- If too few pieces remain for a checkmate, the game continues until another draw rule ends it.
- There is no computer opponent.
