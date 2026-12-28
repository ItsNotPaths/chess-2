// WASM bridge for src/chess2.h. Supports switching maps dynamically.
const inNode = !globalThis.location;
const wasmUrl = new URL('chess2.wasm', import.meta.url);
const bytes = inNode
  ? await (await import('node:fs/promises')).readFile(wasmUrl)
  : await (await fetch(wasmUrl, { cache: 'no-store' })).arrayBuffer();
const c2 = (await WebAssembly.instantiate(bytes)).instance.exports;

const MAP_BYTES = 208, GAME_BYTES = 1592, BOARD = 16;
const GAME = c2.memory.buffer.byteLength, MOVES = GAME + 4096;
c2.memory.grow(1);
const u8 = new Uint8Array(c2.memory.buffer);
const i32 = new Int32Array(c2.memory.buffer);
const i16 = new Int16Array(c2.memory.buffer);

function readCstr(pointer) {
  const end = u8.indexOf(0, pointer);
  return new TextDecoder().decode(u8.subarray(pointer, end));
}

export const WHITE = 0, BLACK = 1;
export const SIDE_NAME = ['White', 'Black'];
export const RESULT = ['playing', 'checkmate', 'stalemate', 'draw by repetition', 'draw by the 50 move rule'];
const LETTER = ' PNBRQK';

const mapCount = i32[c2.c2_map_count.value / 4];
const mapTable = new Map();
export const MAPS = [];

for (let i = 0; i < mapCount; i++) {
  const ptr = c2.c2_maps.value + i * MAP_BYTES;
  const name = readCstr(i32[ptr / 4]);
  const width = i32[ptr / 4 + 1];
  const height = i32[ptr / 4 + 2];
  const cells = [...readCstr(i32[ptr / 4 + 3])];
  const info = {
    name,
    ptr,
    width,
    height,
    cells,
    cellAt: (x, y) => y * width + x,
    xy: cell => [cell % width, Math.floor(cell / width)],
    isFloor: cell => c2.c2_is_floor(ptr, cell) !== 0,
    isStairs: cell => c2.c2_is_stairs(ptr, cell) !== 0,
    heightOf: cell => (c2.c2_top_level(ptr, cell) + c2.c2_low_level(ptr, cell)) / 2,
    uphill: cell => [(cells[cell] - 1) % 3 - 1, 1 - Math.floor((cells[cell] - 1) / 3)],
    promotes: [WHITE, BLACK].map(side => cells.flatMap((_, cell) => c2.c2_promotes(ptr, side, cell) ? [cell] : [])),
  };
  MAPS.push(name);
  mapTable.set(name, info);
}

export function getMap(name) {
  return mapTable.get(name) ?? mapTable.get(MAPS[0]);
}

function readGame(map) {
  const [, turn, result] = i32.subarray(GAME / 4);
  const pieces = map.cells.flatMap((_, cell) => {
    const [type, side] = u8.subarray(GAME + BOARD + cell * 3);
    return type ? [{ type: LETTER[type], side, cell }] : [];
  });
  return {
    map,
    state: u8.slice(GAME, GAME + GAME_BYTES),
    turn,
    result,
    pieces,
    check: c2.c2_in_check(GAME, turn) !== 0,
  };
}

export function newGame(mapName) {
  const map = typeof mapName === 'string' ? getMap(mapName) : mapName;
  c2.c2_start(GAME, map.ptr);
  return readGame(map);
}

export function movesFrom(game, cell) {
  u8.set(game.state, GAME);
  i32[MOVES / 4] = 0;
  c2.c2_moves_from(GAME, cell, MOVES);
  return Array.from({ length: i32[MOVES / 4] }, (_, i) => i16[MOVES / 2 + 3 + i * 2]);
}

export function play(game, from, to) {
  u8.set(game.state, GAME);
  i16.set([from, to], MOVES / 2);
  if (!c2.c2_play(GAME, MOVES)) throw new Error(`illegal move ${from} ${to}`);
  return readGame(game.map);
}

export function replay(mapName, movePairs) {
  let game = newGame(mapName);
  for (const [from, to] of movePairs) {
    game = play(game, from, to);
  }
  return game;
}
