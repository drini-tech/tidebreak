// Seeded map generator: a tidal coast, the same for both sides.
//
// Heights 0-3: 0 is sea (always water), 1 floods at mid and high tide, 2 floods at high tide, 3 never floods. The
// height field is a sum of random bumps plus its own half-turn image, so cell c and its mirror always match, and
// the sides are pushed down towards the top and bottom edges so the sea comes in from there. Heights are cut at
// fixed shares (15% sea, 25% low, 32% middle, 28% high). Forests sit on middle and high ground, in mirrored pairs.
// Three beacons: one on the centre cell (high ground) and a mirrored pair on middle ground that floods at high
// tide. Each side starts on a patch of high ground near its own end. A map is kept only when, at low tide, land
// units can walk from either start to the other and to every beacon; otherwise the next attempt is tried.

import { mixSeed, mulberry32 } from './rng.js';

const SHARES = [0.15, 0.4, 0.72]; // cumulative cut points for heights 0 | 1 | 2 | 3
const FOREST_CHANCE = 0.2;

export function generateMap(seed, board, maxAttempts = 50) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const map = attemptMap(mixSeed(seed, attempt), board);
    if (map) return { ...map, attempt };
  }
  throw new Error(`no playable map for seed ${seed} after ${maxAttempts} attempts`);
}

function attemptMap(seed, b) {
  const rnd = mulberry32(seed);
  const { n, R } = b;
  const centres = [];
  for (let k = 0; k < 10; k++) {
    centres.push({
      x: (rnd() * 2 - 1) * Math.sqrt(3) * (b.C + 1),
      y: (rnd() * 2 - 1) * 1.5 * (R + 1),
      amp: (rnd() < 0.7 ? 1 : -0.7) * (0.5 + rnd()),
      rad: 1.8 + rnd() * 3.2,
    });
  }
  const bump = (x, y) => {
    let v = 0;
    for (const c of centres) {
      const d2 = (x - c.x) ** 2 + (y - c.y) ** 2;
      v += c.amp * Math.exp(-d2 / (2 * c.rad * c.rad));
    }
    return v;
  };
  const field = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const { x, y } = b.center(i);
    const edge = Math.abs(b.r[i]) / R;
    field[i] = bump(x, y) + bump(-x, -y) - 1.6 * edge * edge;
  }
  const sorted = [...field].sort((a, c) => a - c);
  const cuts = SHARES.map((s) => sorted[Math.floor(s * n)]);
  const elev = Array.from(field, (v) => (v < cuts[0] ? 0 : v < cuts[1] ? 1 : v < cuts[2] ? 2 : 3));

  const forest = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const m = b.mirror[i];
    if (m < i) continue;
    if (elev[i] >= 2 && rnd() < FOREST_CHANCE) {
      forest[i] = 1;
      forest[m] = 1;
    }
  }

  // Start patches: the cell next to each end of the middle row, plus its neighbours.
  const startCentre = b.cellAt(-b.C + 1, 0);
  const startCells = [startCentre, ...b.neighborsOf(startCentre)]
    .sort((a, c) => b.dist(a, startCentre) - b.dist(c, startCentre) || a - c);
  for (const c of startCells) {
    elev[c] = 3;
    forest[c] = 0;
    elev[b.mirror[c]] = 3;
    forest[b.mirror[c]] = 0;
  }

  // Beacons.
  const centre = b.cellAt(0, 0);
  elev[centre] = 3;
  forest[centre] = 0;
  const candidates = [];
  for (let i = 0; i < n; i++) {
    if (b.r[i] > -2 || b.r[i] < -R + 1) continue; // upper half, off the edge row
    if (Math.abs(b.q[i] + b.r[i] / 2) > 3) continue; // near the middle column
    if (b.dist(i, centre) < 3) continue;
    candidates.push(i);
  }
  if (!candidates.length) throw new Error('board too small for beacons');
  const side = candidates[Math.floor(rnd() * candidates.length)];
  for (const c of [side, b.mirror[side]]) {
    elev[c] = 2;
    forest[c] = 0;
  }
  const beacons = [centre, side, b.mirror[side]];

  // Walkable at low tide?
  const seen = new Uint8Array(n);
  const stack = [startCentre];
  seen[startCentre] = 1;
  while (stack.length) {
    const c = stack.pop();
    for (const m of b.neighborsOf(c)) {
      if (!seen[m] && elev[m] >= 1) {
        seen[m] = 1;
        stack.push(m);
      }
    }
  }
  if (!seen[b.mirror[startCentre]] || beacons.some((c) => !seen[c])) return null;

  return {
    elev,
    forest,
    beacons,
    starts: [startCells, startCells.map((c) => b.mirror[c])],
  };
}
