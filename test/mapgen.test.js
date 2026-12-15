import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getBoard } from '../src/board.js';
import { generateMap } from '../src/mapgen.js';

const b = getBoard(5, 7);

test('the same seed gives the same map, other seeds give other maps', () => {
  assert.deepEqual(generateMap(42, b), generateMap(42, b));
  const shapes = new Set();
  for (let seed = 1; seed <= 20; seed++) shapes.add(generateMap(seed, b).elev.join(''));
  assert.ok(shapes.size >= 19, `only ${shapes.size} different maps in 20 seeds`);
});

test('maps are the same for both sides (half-turn symmetric)', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const m = generateMap(seed, b);
    for (let i = 0; i < b.n; i++) {
      assert.equal(m.elev[i], m.elev[b.mirror[i]], `seed ${seed} height at ${b.label(i)}`);
      assert.equal(m.forest[i], m.forest[b.mirror[i]], `seed ${seed} forest at ${b.label(i)}`);
    }
    assert.deepEqual(m.starts[1], m.starts[0].map((c) => b.mirror[c]));
    assert.equal(m.beacons[2], b.mirror[m.beacons[1]]);
  }
});

test('starts are dry high ground; beacons sit on the centre and on ground that floods at high tide', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const m = generateMap(seed, b);
    for (const side of m.starts) {
      assert.equal(side.length, 7);
      for (const c of side) {
        assert.equal(m.elev[c], 3);
        assert.equal(m.forest[c], 0);
      }
    }
    assert.equal(m.beacons[0], b.cellAt(0, 0));
    assert.equal(m.elev[m.beacons[0]], 3);
    assert.equal(m.elev[m.beacons[1]], 2);
    for (const c of m.beacons) assert.equal(m.forest[c], 0);
  }
});

test('at low tide land units can walk from each start to the other and to every beacon', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const m = generateMap(seed, b);
    const seen = new Set([m.starts[0][0]]);
    const stack = [m.starts[0][0]];
    while (stack.length) {
      for (const n of b.neighborsOf(stack.pop())) {
        if (!seen.has(n) && m.elev[n] >= 1) {
          seen.add(n);
          stack.push(n);
        }
      }
    }
    assert.ok(seen.has(m.starts[1][0]), `seed ${seed}`);
    for (const c of m.beacons) assert.ok(seen.has(c), `seed ${seed} beacon ${b.label(c)}`);
  }
});

test('every height and some forest appear on a typical map', () => {
  const m = generateMap(7, b);
  for (const h of [0, 1, 2, 3]) assert.ok(m.elev.includes(h), `height ${h}`);
  assert.ok(m.forest.some(Boolean));
});
