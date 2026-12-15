// Hex board geometry. Cells use axial coordinates (q, r) with pointy-top hexes. The board is the set of cells with
// |r| <= R and |q + r/2| <= C: rows of 2C+1 and 2C cells, staggered, so it looks like a rectangle on screen. That
// shape is symmetric under (q, r) -> (-q, -r), a half turn about the centre cell, which is how both sides get the
// same map. Cells are numbered 0..n-1 row by row; distances and neighbours are precomputed.

export const DIRECTIONS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const SQRT3 = Math.sqrt(3);
const cache = new Map();

export function getBoard(R = 5, C = 7) {
  const cacheKey = `${R}x${C}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey);

  const q = [];
  const r = [];
  const index = new Map();
  const key = (cq, cr) => (cq + 128) * 512 + (cr + 128);
  for (let row = -R; row <= R; row++) {
    const lo = Math.ceil(-C - row / 2);
    const hi = Math.floor(C - row / 2);
    for (let col = lo; col <= hi; col++) {
      index.set(key(col, row), q.length);
      q.push(col);
      r.push(row);
    }
  }
  const n = q.length;
  const cellAt = (cq, cr) => index.get(key(cq, cr)) ?? -1;

  const neighbors = new Int16Array(n * 6).fill(-1);
  const mirror = new Int16Array(n);
  const dist = new Uint8Array(n * n);
  for (let i = 0; i < n; i++) {
    DIRECTIONS.forEach(([dq, dr], k) => {
      neighbors[i * 6 + k] = cellAt(q[i] + dq, r[i] + dr);
    });
    mirror[i] = cellAt(-q[i], -r[i]);
    for (let j = 0; j < n; j++) dist[i * n + j] = hexDistance(q[i], r[i], q[j], r[j]);
  }

  const lines = new Map();
  const board = {
    R,
    C,
    n,
    q,
    r,
    cellAt,
    mirror,
    dist: (a, b) => dist[a * n + b],
    neighborsOf(i) {
      const out = [];
      for (let k = 0; k < 6; k++) if (neighbors[i * 6 + k] >= 0) out.push(neighbors[i * 6 + k]);
      return out;
    },
    // Cells strictly between a and b on the straight hex line (only cells on the board).
    between(a, b) {
      const k = a < b ? a * n + b : b * n + a;
      let cells = lines.get(k);
      if (!cells) {
        cells = hexLine(q[a], r[a], q[b], r[b]).slice(1, -1).map(([lq, lr]) => cellAt(lq, lr)).filter((c) => c >= 0);
        lines.set(k, cells);
      }
      return cells;
    },
    // Centre of a cell in hex units (multiply by the hex radius for pixels).
    center(i) {
      return { x: SQRT3 * (q[i] + r[i] / 2), y: 1.5 * r[i] };
    },
    // The cell under a point in hex units, or -1.
    pick(x, y) {
      const fq = (SQRT3 / 3) * x - y / 3;
      const fr = (2 / 3) * y;
      const [cq, cr] = cubeRound(fq, -fq - fr, fr);
      return cellAt(cq, cr);
    },
    label(i) {
      return `${q[i]},${r[i]}`;
    },
  };
  cache.set(cacheKey, board);
  return board;
}

export function hexDistance(aq, ar, bq, br) {
  const dq = aq - bq;
  const dr = ar - br;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

// Cells on the straight line from a to b, both ends included. The tiny nudge breaks ties the same way every time
// when the line runs exactly along a cell edge.
export function hexLine(aq, ar, bq, br) {
  const n = hexDistance(aq, ar, bq, br);
  if (n === 0) return [[aq, ar]];
  const ax = aq + 1e-6;
  const ay = -aq - ar + 2e-6;
  const az = ar - 3e-6;
  const bx = bq + 1e-6;
  const by = -bq - br + 2e-6;
  const bz = br - 3e-6;
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push(cubeRound(ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t));
  }
  return out;
}

function cubeRound(x, y, z) {
  let rx = Math.round(x);
  let ry = Math.round(y);
  let rz = Math.round(z);
  const dx = Math.abs(rx - x);
  const dy = Math.abs(ry - y);
  const dz = Math.abs(rz - z);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (dz >= dy) rz = -rx - ry; // when y is off the most, x and z are already right
  return [rx + 0, rz + 0];
}
