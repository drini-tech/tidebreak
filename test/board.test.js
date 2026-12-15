import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getBoard, hexDistance, hexLine } from '../src/board.js';

const b = getBoard(5, 7);

test('the default board has staggered rows of 15 and 14 cells', () => {
  assert.equal(b.n, 5 * 15 + 6 * 14); // rows -5..5: five even rows of 15, six odd rows of 14
  for (let row = -5; row <= 5; row++) {
    const count = b.r.filter((r) => r === row).length;
    assert.equal(count, row % 2 === 0 ? 15 : 14, `row ${row}`);
  }
});

test('the half turn maps the board onto itself and keeps distances', () => {
  for (let i = 0; i < b.n; i++) {
    const m = b.mirror[i];
    assert.ok(m >= 0);
    assert.equal(b.mirror[m], i);
    for (let j = 0; j < b.n; j += 7) assert.equal(b.dist(i, j), b.dist(m, b.mirror[j]));
  }
});

test('neighbours are at distance 1 and symmetric', () => {
  for (let i = 0; i < b.n; i++) {
    for (const m of b.neighborsOf(i)) {
      assert.equal(b.dist(i, m), 1);
      assert.ok(b.neighborsOf(m).includes(i));
    }
  }
  assert.equal(b.neighborsOf(b.cellAt(0, 0)).length, 6);
});

test('picking a cell centre gives the cell back', () => {
  for (let i = 0; i < b.n; i++) {
    const { x, y } = b.center(i);
    assert.equal(b.pick(x, y), i);
    assert.equal(b.pick(x + 0.4, y - 0.3), i);
  }
  assert.equal(b.pick(100, 100), -1);
});

test('hex lines are contiguous and as long as the distance', () => {
  for (const [aq, ar, bq, br] of [[0, 0, 4, -2], [-3, 1, 3, -1], [2, 2, -2, -2], [0, 0, 0, 0], [-6, 0, 6, 0]]) {
    const line = hexLine(aq, ar, bq, br);
    const d = hexDistance(aq, ar, bq, br);
    assert.equal(line.length, d + 1);
    assert.deepEqual(line[0], [aq, ar]);
    assert.deepEqual(line[line.length - 1], [bq, br]);
    for (let k = 1; k < line.length; k++) assert.equal(hexDistance(...line[k - 1], ...line[k]), 1);
  }
  const a = b.cellAt(0, 0);
  const c = b.cellAt(3, 0);
  assert.deepEqual(b.between(a, c), [b.cellAt(1, 0), b.cellAt(2, 0)]);
  assert.deepEqual(b.between(a, b.cellAt(1, 0)), []);
});
