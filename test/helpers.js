// Test helpers: a flat sandbox board where a test places exactly the terrain and units it needs.

import { boardOf, newGame } from '../src/game.js';
import { UNITS } from '../src/units.js';

// units: [{ owner, type, at: [q, r], hp? }]; heights: [[[q, r], h], ...] on top of a flat `elev`;
// forest: [[q, r], ...]; beacons: [[q, r, owner?], ...].
export function sandbox({ units = [], elev = 2, heights = [], forest = [], beacons = [], round = 1, turn = 0 } = {}) {
  const s = newGame({ seed: 1 });
  const b = boardOf(s);
  const at = ([q, r]) => {
    const c = b.cellAt(q, r);
    if (c < 0) throw new Error(`no cell ${q},${r}`);
    return c;
  };
  s.elev = new Array(b.n).fill(elev);
  for (const [pos, h] of heights) s.elev[at(pos)] = h;
  s.forest = new Array(b.n).fill(0);
  for (const pos of forest) s.forest[at(pos)] = 1;
  s.beacons = beacons.map(([q, r, owner = -1]) => ({ cell: at([q, r]), owner }));
  s.units = units.map((u, i) => ({
    id: i + 1, owner: u.owner, type: u.type, hp: u.hp ?? UNITS[u.type].hp, cell: at(u.at), moved: false, acted: false,
  }));
  s.round = round;
  s.turn = turn;
  s.score = [0, 0];
  s.winner = null;
  s.reason = null;
  return { s, b, at };
}
