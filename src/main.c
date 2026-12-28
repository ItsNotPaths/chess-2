// A terminal board to try the rules by hand.
#include "chess2.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char *SIDE_NAME[] = { "White", "Red" };
static const char *RESULT_NAME[] = {
    [C2_CHECKMATE] = "checkmate",
    [C2_STALEMATE] = "stalemate, a draw",
    [C2_REPETITION] = "the same position three times, a draw",
    [C2_FIFTY_MOVES] = "50 moves each without a capture or a promotion, a draw",
};

static const c2_map *find_map(const char *name)
{
    for (int i = 0; i < c2_map_count; i++)
        if (strcmp(c2_maps[i].name, name) == 0) return &c2_maps[i];
    return NULL;
}

static char terrain_glyph(char kind)
{
    switch (kind) {
    case 'q': case 'c': return '/';
    case 'e': case 'z': return '\\';
    default: return kind;
    }
}

static void print_board(const c2_game *game, const c2_moves *marked)
{
    const c2_map *map = game->map;
    bool is_marked[C2_CELLS_MAX] = { false };
    for (int i = 0; i < marked->count; i++) is_marked[marked->items[i].to] = true;
    for (int y = 0; y < map->height; y++) {
        printf("%3d ", map->height - y);
        for (int x = 0; x < map->width; x++) {
            int cell = y * map->width + x;
            c2_piece piece = game->board[cell];
            char glyph = terrain_glyph(map->terrain[cell]);
            if (piece.type != C2_EMPTY) glyph = (piece.side == C2_WHITE ? " PNBRQK" : " pnbrqk")[piece.type];
            printf(is_marked[cell] ? "[%c]" : " %c ", glyph);
        }
        printf("\n");
    }
    printf("    ");
    for (int x = 0; x < map->width; x++) printf(" %c ", 'a' + x);
    printf("\n");
}

// "c4" is the third column, on the fourth row from the bottom.
static int parse_cell(const c2_map *map, const char *text)
{
    char column, rest;
    int row;
    if (sscanf(text, "%c%d%c", &column, &row, &rest) != 2) return -1;
    int x = column - 'a', y = map->height - row;
    bool inside = x >= 0 && x < map->width && y >= 0 && y < map->height;
    return inside ? y * map->width + x : -1;
}

static void play(const c2_map *map)
{
    c2_game game;
    c2_moves marked = { 0 };
    c2_start(&game, map);
    print_board(&game, &marked);
    while (game.result == C2_PLAYING) {
        char line[64], from_text[8], to_text[8];
        printf("%s%s> ", SIDE_NAME[game.turn], c2_in_check(&game, game.turn) ? " (check)" : "");
        fflush(stdout);
        if (!fgets(line, sizeof line, stdin)) return;
        int words = sscanf(line, "%7s %7s", from_text, to_text);
        if (words < 1) continue;
        if (strcmp(from_text, "quit") == 0) return;
        int from = parse_cell(map, from_text), to = words == 2 ? parse_cell(map, to_text) : -1;
        marked.count = 0;
        if (from < 0 || (words == 2 && to < 0)) {
            printf("Type a square to see its moves (\"c4\"), two squares to move (\"c4 c5\"), or \"quit\".\n");
            continue;
        }
        if (words == 1) c2_moves_from(&game, from, &marked);
        else if (!c2_play(&game, (c2_move){ from, to })) {
            printf("%s to %s is not a legal move.\n", from_text, to_text);
            continue;
        }
        print_board(&game, &marked);
    }
    if (game.result == C2_CHECKMATE) printf("%s wins: ", SIDE_NAME[game.turn == C2_WHITE ? C2_RED : C2_WHITE]);
    printf("%s.\n", RESULT_NAME[game.result]);
}

static unsigned long long count_games(const c2_game *game, int depth)
{
    if (depth == 0) return 1;
    c2_moves moves;
    c2_all_moves(game, &moves);
    unsigned long long total = 0;
    for (int i = 0; i < moves.count; i++) {
        c2_game next = *game;
        c2_play(&next, moves.items[i]);
        total += count_games(&next, depth - 1);
    }
    return total;
}

static int usage(void)
{
    fprintf(stderr, "usage: chess2 [map]            play both sides\n"
                    "       chess2 <map> <depth>    count the move sequences of that length\nmaps:");
    for (int i = 0; i < c2_map_count; i++) fprintf(stderr, " %s", c2_maps[i].name);
    fprintf(stderr, "\n");
    return 2;
}

int main(int argc, char **argv)
{
    const c2_map *map = argc > 1 ? find_map(argv[1]) : &c2_maps[0];
    if (!map || argc > 3) return usage();
    if (argc < 3) {
        play(map);
        return 0;
    }
    char *end;
    long depth = strtol(argv[2], &end, 10);
    if (*end || depth < 1) return usage();
    c2_game game;
    c2_start(&game, map);
    for (int n = 1; n <= depth; n++) printf("%d %llu\n", n, count_games(&game, n));
    return 0;
}
