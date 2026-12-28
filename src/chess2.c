#include "chess2.h"

typedef struct {
    int x, y;
} direction;

static const c2_piece NO_PIECE = { C2_EMPTY, C2_NOBODY, false };

// --- map ---

static int step(const c2_map *map, int cell, direction d)
{
    int x = cell % map->width + d.x, y = cell / map->width + d.y;
    bool inside = x >= 0 && x < map->width && y >= 0 && y < map->height;
    return inside ? y * map->width + x : -1;
}

bool c2_is_stairs(const c2_map *map, int cell)
{
    return cell >= 0 && map->terrain[cell] >= '1' && map->terrain[cell] <= '9';
}

bool c2_is_floor(const c2_map *map, int cell)
{
    if (cell < 0) return false;
    char kind = map->terrain[cell];
    return kind == '_' || kind == '.' || kind == '^' || c2_is_stairs(map, cell);
}

static direction uphill(const c2_map *map, int cell)
{
    int key = map->terrain[cell] - '1';
    return (direction){ key % 3 - 1, 1 - key / 3 };
}

int c2_top_level(const c2_map *map, int cell)
{
    if (c2_is_stairs(map, cell)) cell = step(map, cell, uphill(map, cell));
    switch (map->terrain[cell]) {
    case '_': return -1;
    case '^': return 1;
    default: return 0;
    }
}

int c2_low_level(const c2_map *map, int cell)
{
    return c2_top_level(map, cell) - c2_is_stairs(map, cell);
}

static bool same_level(const c2_map *map, int a, int b)
{
    return c2_low_level(map, a) <= c2_top_level(map, b) && c2_low_level(map, b) <= c2_top_level(map, a);
}

static bool wall_touches(const c2_map *map, int cell, direction corner)
{
    switch (map->terrain[cell]) {
    case '#': return true;
    case 'q': return corner.x < 0 || corner.y < 0;
    case 'e': return corner.x > 0 || corner.y < 0;
    case 'z': return corner.x < 0 || corner.y > 0;
    case 'c': return corner.x > 0 || corner.y > 0;
    default: return false;
    }
}

// A diagonal step can pass one wall corner, but not squeeze between two.
static bool squeezes(const c2_map *map, int from, direction d)
{
    if (d.x == 0 || d.y == 0) return false;
    int beside = step(map, from, (direction){ d.x, 0 }), ahead = step(map, from, (direction){ 0, d.y });
    return wall_touches(map, beside, (direction){ -d.x, d.y }) && wall_touches(map, ahead, (direction){ d.x, -d.y });
}

// --- start ---

static c2_side other(c2_side side) { return side == C2_WHITE ? C2_RED : C2_WHITE; }

static uint64_t position_hash(const c2_game *game)
{
    const uint64_t FNV_PRIME = 0x100000001b3;
    uint64_t hash = 0xcbf29ce484222325 ^ game->turn;
    for (int cell = 0; cell < game->map->width * game->map->height; cell++) {
        c2_piece piece = game->board[cell];
        hash = (hash ^ (piece.type | piece.side << 3 | piece.moved << 5)) * FNV_PRIME;
    }
    return hash;
}

static c2_type type_of(char letter)
{
    switch (letter) {
    case 'P': return C2_PAWN;
    case 'N': return C2_KNIGHT;
    case 'B': return C2_BISHOP;
    case 'R': return C2_ROOK;
    case 'Q': return C2_QUEEN;
    case 'K': return C2_KING;
    default: return C2_EMPTY;
    }
}

static c2_type start_type(const c2_map *map, c2_side side, int cell)
{
    for (int i = 0; i < C2_START_MAX && map->start[side][i].letters; i++) {
        const c2_row *row = &map->start[side][i];
        int first = row->y * map->width + row->x;
        for (int n = 0; row->letters[n]; n++)
            if (first + n == cell) return type_of(row->letters[n]);
    }
    return C2_EMPTY;
}

bool c2_promotes(const c2_map *map, c2_side side, int cell)
{
    return start_type(map, other(side), cell) > C2_PAWN;
}

void c2_start(c2_game *game, const c2_map *map)
{
    game->map = map;
    game->turn = C2_WHITE;
    game->result = C2_PLAYING;
    game->quiet = 0;
    for (int cell = 0; cell < C2_CELLS_MAX; cell++) game->board[cell] = NO_PIECE;
    for (int side = C2_WHITE; side <= C2_RED; side++)
        for (int cell = 0; cell < map->width * map->height; cell++) {
            c2_type type = start_type(map, side, cell);
            if (type != C2_EMPTY) game->board[cell] = (c2_piece){ type, side, false };
        }
    game->history[0] = position_hash(game);
}

// --- reach: where a piece can go, if check did not exist ---

typedef enum { MOVES = 1, CAPTURES = 2, BOTH = 3 } purpose;

static const direction ORTHOGONAL[4] = { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } };
static const direction DIAGONAL[4] = { { 1, 1 }, { 1, -1 }, { -1, 1 }, { -1, -1 } };
static const direction JUMPS[8] = { { 1, 2 }, { 2, 1 }, { -1, 2 }, { -2, 1 }, { 1, -2 }, { 2, -1 }, { -1, -2 }, { -2, -1 } };

static void add_move(c2_moves *moves, int from, int to)
{
    moves->items[moves->count++] = (c2_move){ from, to };
}

// A ledge ends the slide on the first square past it. Stairs do not.
static void slide(const c2_game *game, int start, direction d, int range, purpose allowed, c2_moves *moves)
{
    const c2_map *map = game->map;
    for (int from = start, n = 0; n < range; n++) {
        int to = step(map, from, d);
        if (!c2_is_floor(map, to) || squeezes(map, from, d)) return;
        c2_piece target = game->board[to];
        bool capture = target.type != C2_EMPTY;
        if (capture && target.side == game->board[start].side) return;
        if (!(allowed & (capture ? CAPTURES : MOVES))) return;
        add_move(moves, start, to);
        if (capture || !same_level(map, from, to)) return;
        from = to;
    }
}

static void slides(const c2_game *game, int from, const direction directions[4], int range, purpose allowed, c2_moves *moves)
{
    for (int i = 0; i < 4; i++) slide(game, from, directions[i], range, allowed, moves);
}

static void jumps(const c2_game *game, int from, c2_moves *moves)
{
    for (int i = 0; i < 8; i++) {
        int to = step(game->map, from, JUMPS[i]);
        if (c2_is_floor(game->map, to) && game->board[to].side != game->board[from].side) add_move(moves, from, to);
    }
}

static void reach(const c2_game *game, int cell, c2_moves *moves)
{
    switch (game->board[cell].type) {
    case C2_PAWN:
        slides(game, cell, ORTHOGONAL, game->board[cell].moved ? 1 : 2, MOVES, moves);
        slides(game, cell, DIAGONAL, 1, CAPTURES, moves);
        break;
    case C2_KNIGHT:
        jumps(game, cell, moves);
        break;
    case C2_BISHOP:
        slides(game, cell, DIAGONAL, C2_SIDE_MAX, BOTH, moves);
        break;
    case C2_ROOK:
        slides(game, cell, ORTHOGONAL, C2_SIDE_MAX, BOTH, moves);
        break;
    case C2_QUEEN:
        slides(game, cell, ORTHOGONAL, C2_SIDE_MAX, BOTH, moves);
        slides(game, cell, DIAGONAL, C2_SIDE_MAX, BOTH, moves);
        break;
    case C2_KING:
        slides(game, cell, ORTHOGONAL, 1, BOTH, moves);
        slides(game, cell, DIAGONAL, 1, BOTH, moves);
        break;
    }
}

// --- check and castling ---

static int cell_count(const c2_game *game) { return game->map->width * game->map->height; }

bool c2_in_check(const c2_game *game, c2_side side)
{
    c2_moves attacks = { 0 };
    for (int cell = 0; cell < cell_count(game); cell++)
        if (game->board[cell].side == other(side)) reach(game, cell, &attacks);
    for (int i = 0; i < attacks.count; i++) {
        c2_piece target = game->board[attacks.items[i].to];
        if (target.type == C2_KING && target.side == side) return true;
    }
    return false;
}

// The rook that this king can castle with in this direction, or -1. Does not look at check.
static int castling_rook(const c2_game *game, int king, direction d)
{
    const c2_map *map = game->map;
    if (game->board[king].moved) return -1;
    for (int from = king, distance = 1;; distance++) {
        int to = step(map, from, d);
        if (!c2_is_floor(map, to) || !same_level(map, from, to)) return -1;
        c2_piece piece = game->board[to];
        if (piece.type != C2_EMPTY) {
            bool own_rook = piece.type == C2_ROOK && piece.side == game->board[king].side;
            return own_rook && !piece.moved && distance >= 3 ? to : -1;
        }
        from = to;
    }
}

static bool is_castling(const c2_game *game, c2_move move)
{
    int width = game->map->width, distance = move.to - move.from;
    return game->board[move.from].type == C2_KING && move.from / width == move.to / width && (distance == 2 || distance == -2);
}

static void move_piece(c2_game *game, int from, int to)
{
    c2_piece piece = game->board[from];
    piece.moved = piece.type == C2_PAWN || piece.type == C2_ROOK || piece.type == C2_KING;
    if (piece.type == C2_PAWN && c2_promotes(game->map, piece.side, to)) piece = (c2_piece){ C2_QUEEN, piece.side, false };
    game->board[to] = piece;
    game->board[from] = NO_PIECE;
}

static void apply(c2_game *game, c2_move move)
{
    if (is_castling(game, move)) {
        int toward = move.to > move.from ? 1 : -1;
        move_piece(game, castling_rook(game, move.from, (direction){ toward, 0 }), move.from + toward);
    }
    move_piece(game, move.from, move.to);
}

static bool is_safe(const c2_game *game, c2_move move)
{
    c2_game next = *game;
    apply(&next, move);
    return !c2_in_check(&next, game->board[move.from].side);
}

static void castle(const c2_game *game, int king, c2_moves *moves)
{
    if (game->board[king].moved || c2_in_check(game, game->board[king].side)) return;
    for (int toward = -1; toward <= 1; toward += 2) {
        if (castling_rook(game, king, (direction){ toward, 0 }) < 0) continue;
        if (is_safe(game, (c2_move){ king, king + toward })) add_move(moves, king, king + 2 * toward);
    }
}

// --- legal moves ---

void c2_moves_from(const c2_game *game, int cell, c2_moves *moves)
{
    int kept = moves->count;
    reach(game, cell, moves);
    if (game->board[cell].type == C2_KING) castle(game, cell, moves);
    for (int i = kept; i < moves->count; i++)
        if (is_safe(game, moves->items[i])) moves->items[kept++] = moves->items[i];
    moves->count = kept;
}

void c2_all_moves(const c2_game *game, c2_moves *moves)
{
    moves->count = 0;
    if (game->result != C2_PLAYING) return;
    for (int cell = 0; cell < cell_count(game); cell++)
        if (game->board[cell].side == game->turn) c2_moves_from(game, cell, moves);
}

static bool is_legal(const c2_game *game, c2_move move)
{
    if (game->result != C2_PLAYING || move.from < 0 || move.from >= cell_count(game)) return false;
    if (game->board[move.from].side != game->turn) return false;
    c2_moves moves = { 0 };
    c2_moves_from(game, move.from, &moves);
    for (int i = 0; i < moves.count; i++)
        if (moves.items[i].to == move.to) return true;
    return false;
}

// (hole dead-position :tags rules :sev polish) king against king plays on until another draw rule ends it.
static c2_result find_result(const c2_game *game)
{
    c2_moves moves;
    c2_all_moves(game, &moves);
    if (moves.count == 0) return c2_in_check(game, game->turn) ? C2_CHECKMATE : C2_STALEMATE;
    int seen = 0;
    for (int i = 0; i <= game->quiet; i++) seen += game->history[i] == game->history[game->quiet];
    if (seen >= 3) return C2_REPETITION;
    return game->quiet >= C2_QUIET_MAX ? C2_FIFTY_MOVES : C2_PLAYING;
}

bool c2_play(c2_game *game, c2_move move)
{
    if (!is_legal(game, move)) return false;
    bool capture = game->board[move.to].type != C2_EMPTY;
    bool promotion = game->board[move.from].type == C2_PAWN && c2_promotes(game->map, game->turn, move.to);
    apply(game, move);
    game->turn = other(game->turn);
    game->quiet = capture || promotion ? 0 : game->quiet + 1;
    game->history[game->quiet] = position_hash(game);
    game->result = find_result(game);
    return true;
}
