# C99 bindings for src/chess2.h.

{.passC: "-Isrc".}

type
  C2Side* {.importc: "c2_side", header: "chess2.h", size: sizeof(cint).} = enum
    C2White = 0
    C2Black = 1
    C2Nobody = 2

  C2Result* {.importc: "c2_result", header: "chess2.h", size: sizeof(cint).} = enum
    C2Playing = 0
    C2Checkmate = 1
    C2Stalemate = 2
    C2Repetition = 3
    C2FiftyMoves = 4

  C2Map* {.importc: "c2_map", header: "chess2.h".} = object
    name*: cstring
    width*: cint
    height*: cint
    terrain*: cstring

  C2Game* {.importc: "c2_game", header: "chess2.h".} = object
    map*: ptr C2Map
    turn*: C2Side
    result*: C2Result
    quiet*: cint

  C2Move* {.importc: "c2_move", header: "chess2.h".} = object
    `from`*: int16
    to*: int16

var c2Maps* {.importc: "c2_maps", header: "chess2.h".}: array[16, C2Map]
var c2MapCount* {.importc: "c2_map_count", header: "chess2.h".}: cint

proc c2Start*(game: ptr C2Game, map: ptr C2Map) {.importc: "c2_start", header: "chess2.h".}
proc c2Play*(game: ptr C2Game, move: C2Move): bool {.importc: "c2_play", header: "chess2.h".}
