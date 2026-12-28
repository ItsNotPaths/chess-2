import { movesFrom, play } from './rules.js';

const VALUE = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };
const WIN = 1000;

function material(game, side) {
  return game.pieces.reduce((sum, p) => sum + (p.side === side ? 1 : -1) * VALUE[p.type], 0);
}

function results(game) {
  if (game.result) return [];
  return game.pieces.filter(p => p.side === game.turn)
    .flatMap(({ cell }) => movesFrom(game, cell).map(to => ({ from: cell, to, game: play(game, cell, to) })));
}

function outcome(game, side) {
  if (game.result === 1) return game.turn === side ? -WIN : WIN;
  return game.result ? 0 : material(game, side);
}

export function chooseMove(game, random = Math.random) {
  const side = game.turn;
  let best = null;
  for (const move of results(game)) {
    const replies = results(move.game);
    const worst = Math.min(outcome(move.game, side), ...replies.map(reply => outcome(reply.game, side)));
    const score = worst + (move.game.result === 1 ? 2 * WIN : 0) - replies.length * 0.02 + random() * 0.5;
    if (!best || score > best.score) best = { ...move, score };
  }
  return best;
}
