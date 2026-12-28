// The rules of chess-2. No allocation, no libc, no global state: a game is one struct that you can copy.
#ifndef CHESS2_H
#define CHESS2_H

#include <stdbool.h>
#include <stdint.h>

enum {
    C2_SIDE_MAX = 16, // squares along one edge of a map
    C2_CELLS_MAX = C2_SIDE_MAX * C2_SIDE_MAX,
    C2_ARMY_MAX = 16,
    C2_MOVES_MAX = C2_ARMY_MAX * 4 * (C2_SIDE_MAX - 1), // an army of queens on open ground
    C2_START_MAX = 8,
    C2_QUIET_MAX = 100, // single moves without a capture or a promotion, then the game is a draw
};

typedef enum { C2_WHITE, C2_RED, C2_NOBODY } c2_side;
typedef enum { C2_EMPTY, C2_PAWN, C2_KNIGHT, C2_BISHOP, C2_ROOK, C2_QUEEN, C2_KING } c2_type;
// After checkmate, the side to move is the loser.
typedef enum { C2_PLAYING, C2_CHECKMATE, C2_STALEMATE, C2_REPETITION, C2_FIFTY_MOVES } c2_result;

typedef struct {
    uint8_t type, side;
    bool moved; // kept for pawns, rooks and kings only
} c2_piece;

// A row of pieces that starts at x, y: "RNBQKBNR". A dot leaves a square empty.
typedef struct {
    const char *letters;
    int x, y;
} c2_row;

// # wall   ~ pit   _ sunken floor   . ground   ^ high floor
// q e z c: wall cut at 45 degrees. The solid corner is where the key sits on a keyboard.
// 1-9: stairs. The uphill direction is where the key sits on a numpad.
typedef struct {
    const char *name;
    int width, height;
    const char *terrain; // width * height characters, top row first
    c2_row start[2][C2_START_MAX];
} c2_map;

typedef struct {
    const c2_map *map;
    c2_side turn;
    c2_result result;
    int quiet; // single moves since the last capture or promotion
    c2_piece board[C2_CELLS_MAX];
    uint64_t history[C2_QUIET_MAX + 1]; // a hash of each position since then
} c2_game;

typedef struct {
    int16_t from, to;
} c2_move;

typedef struct {
    int count;
    c2_move items[C2_MOVES_MAX];
} c2_moves;

extern const c2_map c2_maps[];
extern const int c2_map_count;

// A cell is y * width + x. Cell 0 is the top left corner.
bool c2_is_floor(const c2_map *map, int cell);
bool c2_is_stairs(const c2_map *map, int cell);
int c2_top_level(const c2_map *map, int cell); // floor only: -1 sunken, 0 ground, 1 high
int c2_low_level(const c2_map *map, int cell); // differs from the top level on stairs only
bool c2_promotes(const c2_map *map, c2_side side, int cell);

void c2_start(c2_game *game, const c2_map *map);
bool c2_in_check(const c2_game *game, c2_side side);

// Legal moves. Castling is a king move of 2 squares.
void c2_moves_from(const c2_game *game, int cell, c2_moves *moves); // adds to moves, for either side
void c2_all_moves(const c2_game *game, c2_moves *moves);            // replaces moves, for the side to move
bool c2_play(c2_game *game, c2_move move);                          // false if the move is not legal

#endif
