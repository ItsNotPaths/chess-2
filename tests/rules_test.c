// Each rule on a map small enough to read. Cells are x, y from the top left.
#include "../src/chess2.h"

#include <stddef.h>
#include <stdio.h>

static int failures;

static void expect(bool ok, const char *requirement)
{
    if (ok) return;
    printf("FAIL %s\n", requirement);
    failures++;
}

static c2_game board(const c2_map *map)
{
    c2_game game;
    c2_start(&game, map);
    return game;
}

static int at(const c2_game *game, int x, int y) { return y * game->map->width + x; }

static void put(c2_game *game, c2_type type, c2_side side, int x, int y)
{
    game->board[at(game, x, y)] = (c2_piece){ type, side, false };
}

static bool can(const c2_game *game, int x, int y, int to_x, int to_y)
{
    c2_moves moves = { 0 };
    c2_moves_from(game, at(game, x, y), &moves);
    for (int i = 0; i < moves.count; i++)
        if (moves.items[i].to == at(game, to_x, to_y)) return true;
    return false;
}

static bool play(c2_game *game, int x, int y, int to_x, int to_y)
{
    return c2_play(game, (c2_move){ at(game, x, y), at(game, to_x, to_y) });
}

static void pawns(void)
{
    c2_map map = { .width = 5, .height = 5, .terrain = "....." "....." "....." "....." "....." };
    c2_game game = board(&map);
    put(&game, C2_KING, C2_RED, 0, 4);
    put(&game, C2_PAWN, C2_WHITE, 2, 2);
    expect(can(&game, 2, 2, 2, 0) && can(&game, 2, 2, 2, 4) && can(&game, 2, 2, 0, 2) && can(&game, 2, 2, 4, 2),
           "the first move of a pawn is up to 2 squares in any straight direction");
    expect(!can(&game, 2, 2, 1, 1), "a pawn does not move diagonally without a capture");
    put(&game, C2_KNIGHT, C2_RED, 1, 1);
    put(&game, C2_KNIGHT, C2_RED, 2, 1);
    expect(can(&game, 2, 2, 1, 1), "a pawn captures 1 square diagonally");
    expect(!can(&game, 2, 2, 2, 1), "a pawn does not capture straight");
    expect(!can(&game, 2, 2, 2, 0), "a pawn does not jump over a piece");
    expect(play(&game, 2, 2, 3, 2) && can(&game, 3, 2, 3, 1) && !can(&game, 3, 2, 3, 0), "later pawn moves are 1 square");
}

static void ledges(void)
{
    c2_map map = { .width = 6, .height = 2, .terrain = "..^^.." "..^^.." };
    c2_game game = board(&map);
    put(&game, C2_ROOK, C2_WHITE, 0, 0);
    expect(can(&game, 0, 0, 2, 0) && !can(&game, 0, 0, 3, 0), "a climb stops on the first high square");
    put(&game, C2_ROOK, C2_RED, 2, 0);
    expect(can(&game, 0, 0, 2, 0), "a piece captures up a ledge");
    put(&game, C2_ROOK, C2_WHITE, 2, 1);
    expect(can(&game, 2, 1, 4, 1) && !can(&game, 2, 1, 5, 1), "a drop stops on the first low square");
    put(&game, C2_PAWN, C2_WHITE, 4, 0);
    expect(can(&game, 4, 0, 3, 0) && !can(&game, 4, 0, 2, 0), "a ledge also stops a pawn");
}

static void stairs(void)
{
    c2_map map = { .width = 5, .height = 1, .terrain = "..6^^" };
    c2_game game = board(&map);
    put(&game, C2_ROOK, C2_WHITE, 0, 0);
    expect(can(&game, 0, 0, 2, 0) && can(&game, 0, 0, 4, 0), "a piece slides up through stairs");
    map.terrain = "__6..";
    game = board(&map);
    put(&game, C2_ROOK, C2_WHITE, 4, 0);
    expect(can(&game, 4, 0, 0, 0), "a piece slides down through stairs");
}

static void walls_and_pits(void)
{
    c2_map map = { .width = 5, .height = 3, .terrain = "..#.." "..~.." "....." };
    c2_game game = board(&map);
    put(&game, C2_ROOK, C2_WHITE, 0, 0);
    put(&game, C2_ROOK, C2_WHITE, 0, 1);
    expect(!can(&game, 0, 0, 2, 0) && !can(&game, 0, 0, 3, 0), "a wall stops a slide");
    expect(!can(&game, 0, 1, 2, 1) && !can(&game, 0, 1, 3, 1), "a pit stops a slide");
    put(&game, C2_KNIGHT, C2_WHITE, 1, 1);
    expect(can(&game, 1, 1, 3, 0) && can(&game, 1, 1, 3, 2), "a knight jumps over walls and pits");
    put(&game, C2_KNIGHT, C2_WHITE, 0, 2);
    expect(!can(&game, 0, 2, 2, 1), "a knight does not land in a pit");
}

static void corners(void)
{
    c2_map map = { .width = 2, .height = 2 };
    const struct {
        const char *terrain, *requirement;
        bool open;
    } cases[] = {
        { ".#" "..", "a diagonal move passes one wall corner", true },
        { ".#" "#.", "a diagonal move does not squeeze between two walls", false },
        { ".e" "z.", "a diagonal move runs along a 45 degree hall", true },
        { ".q" "c.", "a cut wall blocks a move across its solid side", false },
    };
    for (int i = 0; i < 4; i++) {
        map.terrain = cases[i].terrain;
        c2_game game = board(&map);
        put(&game, C2_BISHOP, C2_WHITE, 0, 0);
        expect(can(&game, 0, 0, 1, 1) == cases[i].open, cases[i].requirement);
    }
}

static const c2_map OPEN = { .width = 5, .height = 5, .terrain = "....." "....." "....." "....." "....." };

static void turns(void)
{
    c2_map map = OPEN;
    map.start[C2_RED][0] = (c2_row){ "K...R", 0, 0 };
    map.start[C2_WHITE][0] = (c2_row){ "K", 0, 4 };
    c2_game game = board(&map);
    expect(!play(&game, 0, 0, 1, 0) && game.turn == C2_WHITE, "a side cannot move out of turn");
    expect(!play(&game, 0, 4, 0, 4), "a piece cannot stay in place");
    expect(play(&game, 0, 4, 1, 4) && play(&game, 4, 0, 4, 2) && game.turn == C2_WHITE, "the sides alternate");
    put(&game, C2_PAWN, C2_WHITE, 4, 1);
    expect(play(&game, 4, 1, 4, 0) && game.board[at(&game, 4, 0)].type == C2_QUEEN,
           "a pawn becomes a queen where an enemy piece started");
}

static void check(void)
{
    c2_game game = board(&OPEN);
    put(&game, C2_KING, C2_WHITE, 2, 4);
    put(&game, C2_ROOK, C2_WHITE, 2, 3);
    put(&game, C2_ROOK, C2_RED, 2, 0);
    put(&game, C2_KING, C2_RED, 0, 0);
    expect(!c2_in_check(&game, C2_WHITE) && !can(&game, 2, 3, 1, 3), "a pinned piece does not expose its king");
    expect(can(&game, 2, 3, 2, 0), "a pinned piece moves along the pin");
    put(&game, C2_ROOK, C2_RED, 0, 4);
    expect(c2_in_check(&game, C2_WHITE) && !can(&game, 2, 3, 2, 2), "a side in check must answer it");
    expect(!can(&game, 2, 4, 1, 4) && can(&game, 2, 4, 1, 3), "a king does not move into check");
}

static void endings(void)
{
    c2_game game = board(&OPEN);
    put(&game, C2_KING, C2_RED, 0, 0);
    put(&game, C2_ROOK, C2_WHITE, 4, 1);
    put(&game, C2_ROOK, C2_WHITE, 3, 2);
    put(&game, C2_KING, C2_WHITE, 4, 4);
    c2_game mate = game;
    expect(play(&mate, 3, 2, 3, 0) && mate.result == C2_CHECKMATE && mate.turn == C2_RED, "checkmate ends the game");
    c2_moves moves;
    c2_all_moves(&mate, &moves);
    expect(moves.count == 0 && !play(&mate, 0, 0, 0, 1), "nobody moves after the game ends");

    c2_game stalemate = game;
    expect(play(&stalemate, 3, 2, 1, 2) && stalemate.result == C2_STALEMATE, "a side with no legal move and no check draws");

    c2_game repeated = game;
    put(&repeated, C2_ROOK, C2_WHITE, 4, 2);
    repeated.board[at(&repeated, 4, 1)] = repeated.board[at(&repeated, 3, 2)] = (c2_piece){ C2_EMPTY, C2_NOBODY, false };
    int count = 0;
    while (repeated.result == C2_PLAYING && count < 20) {
        bool out = count % 4 < 2;
        if (count % 2 == 0) play(&repeated, 4, out ? 4 : 3, 4, out ? 3 : 4);
        else play(&repeated, 0, out ? 0 : 1, 0, out ? 1 : 0);
        count++;
    }
    expect(repeated.result == C2_REPETITION, "the third time in one position is a draw");

    c2_game quiet = game;
    quiet.quiet = C2_QUIET_MAX - 1;
    expect(play(&quiet, 4, 4, 3, 4) && quiet.result == C2_FIFTY_MOVES, "50 quiet moves each are a draw");
}

static void castling(void)
{
    c2_map map = { .width = 8, .height = 3, .terrain = "........" "........" "........" };
    c2_game game = board(&map);
    put(&game, C2_KING, C2_WHITE, 4, 2);
    put(&game, C2_ROOK, C2_WHITE, 0, 2);
    put(&game, C2_ROOK, C2_WHITE, 7, 2);
    put(&game, C2_KING, C2_RED, 0, 0);

    c2_game short_side = game, long_side = game;
    expect(play(&short_side, 4, 2, 6, 2) && short_side.board[at(&game, 5, 2)].type == C2_ROOK
               && short_side.board[at(&game, 7, 2)].type == C2_EMPTY, "a king castles on the short side");
    expect(play(&long_side, 4, 2, 2, 2) && long_side.board[at(&game, 3, 2)].type == C2_ROOK, "a king castles on the long side");

    c2_game changed = game;
    changed.board[at(&game, 7, 2)].moved = true;
    expect(!can(&changed, 4, 2, 6, 2) && can(&changed, 4, 2, 2, 2), "a rook that moved cannot castle");
    changed.board[at(&game, 4, 2)].moved = true;
    expect(!can(&changed, 4, 2, 2, 2), "a king that moved cannot castle");

    changed = game;
    put(&changed, C2_KNIGHT, C2_WHITE, 6, 2);
    expect(!can(&changed, 4, 2, 6, 2), "a king does not castle over a piece");

    changed = game;
    put(&changed, C2_ROOK, C2_RED, 5, 0);
    expect(!can(&changed, 4, 2, 6, 2) && can(&changed, 4, 2, 2, 2), "a king does not castle through an attacked square");
    put(&changed, C2_ROOK, C2_RED, 4, 0);
    expect(!can(&changed, 4, 2, 2, 2), "a king in check does not castle");

    map.terrain = "........" "........" ".....^^^";
    expect(!can(&game, 4, 2, 6, 2), "a king does not castle over a ledge");
}

static int stairs_end(const c2_map *map, int cell, int sign)
{
    int key = map->terrain[cell] - '1';
    int x = cell % map->width + sign * (key % 3 - 1), y = cell / map->width + sign * (1 - key / 3);
    bool inside = x >= 0 && x < map->width && y >= 0 && y < map->height;
    return inside ? y * map->width + x : -1;
}

static bool stairs_join_levels(const c2_map *map, int cell)
{
    int top = stairs_end(map, cell, 1), bottom = stairs_end(map, cell, -1);
    return map->terrain[cell] != '5' && c2_is_floor(map, top) && c2_is_floor(map, bottom)
        && c2_top_level(map, bottom) == c2_low_level(map, cell);
}

static bool king_reaches_all(const c2_map *map)
{
    c2_map empty = *map;
    empty.start[C2_WHITE][0].letters = empty.start[C2_RED][0].letters = NULL;
    int queue[C2_CELLS_MAX], count = 0, floor = 0;
    bool seen[C2_CELLS_MAX] = { false };
    for (int cell = 0; cell < map->width * map->height; cell++) {
        if (!c2_is_floor(map, cell)) continue;
        if (floor++ == 0) queue[count++] = cell;
    }
    seen[queue[0]] = true;
    for (int i = 0; i < count; i++) {
        c2_game game = board(&empty);
        game.board[queue[i]] = (c2_piece){ C2_KING, C2_WHITE, true };
        c2_moves moves = { 0 };
        c2_moves_from(&game, queue[i], &moves);
        for (int m = 0; m < moves.count; m++) {
            int to = moves.items[m].to;
            if (!seen[to]) queue[count++] = to;
            seen[to] = true;
        }
    }
    return count == floor;
}

static bool opening_is_calm(const c2_game *game)
{
    for (int side = C2_WHITE; side <= C2_RED; side++) {
        c2_game opening = *game;
        opening.turn = side;
        c2_moves moves;
        c2_all_moves(&opening, &moves);
        for (int i = 0; i < moves.count; i++)
            if (game->board[moves.items[i].to].type != C2_EMPTY) return false;
    }
    return true;
}

static void shipped_map(const c2_map *map)
{
    int cells = map->width * map->height, length = 0;
    while (map->terrain[length]) length++;
    expect(map->width <= C2_SIDE_MAX && map->height <= C2_SIDE_MAX && length == cells, "the terrain fits the map size");
    if (length != cells) return;

    c2_game game = board(map);
    int kings[2] = { 0 }, army[2] = { 0 };
    bool on_floor = true, joined = true;
    for (int cell = 0; cell < cells; cell++) {
        c2_piece piece = game.board[cell];
        if (c2_is_stairs(map, cell)) joined &= stairs_join_levels(map, cell);
        if (piece.type == C2_EMPTY) continue;
        on_floor &= c2_is_floor(map, cell);
        kings[piece.side] += piece.type == C2_KING;
        army[piece.side]++;
    }
    expect(king_reaches_all(map), "a king can walk to every floor square");
    expect(opening_is_calm(&game), "no side can capture on its first move");
    expect(joined, "stairs join two floors that are one level apart");
    expect(on_floor, "each piece starts on floor");
    expect(kings[0] == 1 && kings[1] == 1, "each side has one king");
    expect(army[0] == C2_ARMY_MAX && army[1] == C2_ARMY_MAX, "each side has a full army");
}

int main(void)
{
    pawns();
    ledges();
    stairs();
    walls_and_pits();
    corners();
    turns();
    check();
    endings();
    castling();
    for (int i = 0; i < c2_map_count; i++) {
        int before = failures;
        shipped_map(&c2_maps[i]);
        if (failures > before) printf("     on map %s\n", c2_maps[i].name);
    }
    if (failures == 0) printf("all rules hold\n");
    return failures != 0;
}
