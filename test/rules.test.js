import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseGreedy } from '../src/ai/greedy.js';
import {
  applyAction, attackTargets, forecast, legalActions, observe, raiseTargets, reachable, RULES, tideLevel, unitById,
  visibleCells,
} from '../src/game.js';
import { sandbox } from './helpers.js';

const T = 0;
const O = 1;

test('the tide follows its eight-round cycle', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(tideLevel), [0, 0, 1, 1, 2, 2, 1, 1, 0, 0]);
});

test('movement: open ground, forest, wading, sea', () => {
  const { s, at } = sandbox({ elev: 3, units: [{ owner: T, type: 'striker', at: [0, 0] }] });
  assert.equal(reachable(s, s.units[0]).destinations.length, 90); // every cell within 5, but its own

  const w = sandbox({
    elev: 3, round: 3, // mid tide: height 1 is water
    heights: [[[1, 0], 1], [[-1, 0], 0]],
    forest: [[0, -1]],
    units: [{ owner: T, type: 'warden', at: [0, 0] }, { owner: T, type: 'diver', at: [0, 1] }],
  });
  const reach = reachable(w.s, w.s.units[0]);
  assert.equal(reach.cost.get(w.at([0, -1])), RULES.forestCost);
  assert.equal(reach.cost.get(w.at([1, 0])), RULES.wadeCost);
  assert.equal(reach.cost.get(w.at([-1, 0])), undefined, 'land units never enter the sea');
  const swim = reachable(w.s, w.s.units[1]);
  assert.equal(swim.cost.get(w.at([-1, 0])), 2, 'the diver swims (one step over land, one into the sea)');
  assert.equal(swim.cost.get(w.at([1, 0])), 1, 'shallow water costs the diver 1');
});

test('enemies block the way; friends can be passed but not stopped on', () => {
  const { s, at } = sandbox({
    units: [
      { owner: T, type: 'warden', at: [0, 0] },
      { owner: T, type: 'slinger', at: [1, 0] },
      { owner: O, type: 'warden', at: [0, 1] },
    ],
  });
  const reach = reachable(s, s.units[0]);
  assert.ok(!reach.destinations.includes(at([1, 0])));
  assert.ok(reach.destinations.includes(at([2, 0])), 'through the friend');
  assert.ok(!reach.cost.has(at([0, 1])), 'not onto the enemy');
});

test('moving into a hidden enemy stops the unit in front of it (ambush)', () => {
  const { s, at } = sandbox({
    units: [{ owner: T, type: 'striker', at: [-4, 0] }, { owner: O, type: 'warden', at: [0, 0] }],
  });
  assert.equal(observe(s, T).units.length, 1, 'the warden is out of sight');
  const { state, events } = applyAction(s, { type: 'move', unit: 1, to: at([1, 0]) });
  assert.equal(unitById(state, 1).cell, at([-1, 0]));
  assert.equal(events[0].ambushedBy, 2);
  assert.ok(unitById(state, 1).moved);
  assert.ok(attackTargets(state, unitById(state, 1)).some((u) => u.id === 2), 'it can still attack after the ambush');
});

test('fog: sight range, forest hiding and blocked lines', () => {
  const { s, at } = sandbox({
    forest: [[2, 0], [1, -1]],
    units: [
      { owner: T, type: 'slinger', at: [0, 0] }, // sight 4 on height 2
      { owner: O, type: 'warden', at: [2, 0] }, // in forest, two cells away: hidden
      { owner: O, type: 'striker', at: [2, -2] }, // behind the forest at 1,-1: hidden
      { owner: O, type: 'diver', at: [-4, 0] }, // in plain sight at 4
      { owner: O, type: 'sapper', at: [5, 0] }, // too far
    ],
  });
  const seen = observe(s, T).units.filter((u) => u.owner === O).map((u) => u.type).sort();
  assert.deepEqual(seen, ['diver']);
  const vis = visibleCells(s, T);
  assert.equal(vis[at([2, 0])], 0);
  assert.equal(vis[at([1, -1])], 1, 'next door is always seen');

  const near = sandbox({ forest: [[1, 0]], units: [{ owner: T, type: 'warden', at: [0, 0] }, { owner: O, type: 'striker', at: [1, 0] }] });
  assert.equal(observe(near.s, T).units.length, 2, 'units in forest are seen from next door');

  const high = sandbox({ elev: 3, units: [{ owner: T, type: 'warden', at: [0, 0] }, { owner: O, type: 'striker', at: [4, 0] }] });
  assert.equal(observe(high.s, T).units.length, 2, 'high ground adds one to sight');
  const low = sandbox({ elev: 2, units: [{ owner: T, type: 'warden', at: [0, 0] }, { owner: O, type: 'striker', at: [4, 0] }] });
  assert.equal(observe(low.s, T).units.length, 1);
});

test('a view leaks nothing about hidden units, so the AI cannot depend on them', () => {
  const base = {
    units: [
      { owner: T, type: 'warden', at: [-5, 0] },
      { owner: T, type: 'striker', at: [-4, 1] },
      { owner: O, type: 'striker', at: [4, 0] },
      { owner: O, type: 'slinger', at: [2, 2] },
    ],
    beacons: [[0, 0]],
  };
  const a = sandbox(base).s;
  const moved = structuredClone(base);
  moved.units[2].at = [5, -2];
  moved.units[3] = { owner: O, type: 'slinger', at: [3, -3], hp: 2 };
  const b = sandbox(moved).s;
  assert.deepEqual(observe(a, T), observe(b, T));
  assert.deepEqual(chooseGreedy(observe(a, T)), chooseGreedy(observe(b, T)));
});

test('damage: attack minus defence, cover, high ground, at least 1', () => {
  const { s, at } = sandbox({
    heights: [[[0, 0], 3]],
    forest: [[1, -1]],
    units: [
      { owner: T, type: 'striker', at: [0, 0] }, // on height 3
      { owner: O, type: 'warden', at: [1, 0] }, // height 2
      { owner: O, type: 'slinger', at: [1, -1] }, // in forest, height 2
      { owner: O, type: 'sapper', at: [-1, 0] },
    ],
  });
  const st = s.units[0];
  assert.equal(forecast(s, st, st.cell, s.units[1]).dealt, 4 - 2 + 1);
  assert.equal(forecast(s, st, st.cell, s.units[2]).dealt, 4 - 0 - 1 + 1);
  const weak = sandbox({ units: [{ owner: T, type: 'sapper', at: [0, 0] }, { owner: O, type: 'warden', at: [1, 0] }] });
  assert.equal(forecast(weak.s, weak.s.units[0], weak.s.units[0].cell, weak.s.units[1]).dealt, 1);
  assert.ok(at([0, 0]) >= 0);
});

test('strike back: wardens at full strength, others one less, slingers not up close', () => {
  const { s } = sandbox({
    units: [
      { owner: T, type: 'striker', at: [0, 0] },
      { owner: O, type: 'warden', at: [1, 0] },
      { owner: O, type: 'striker', at: [-1, 0] },
      { owner: O, type: 'slinger', at: [0, 1] },
    ],
  });
  const st = s.units[0];
  const vsWarden = forecast(s, st, st.cell, s.units[1]);
  assert.deepEqual([vsWarden.dealt, vsWarden.counter], [2, 3]);
  const vsStriker = forecast(s, st, st.cell, s.units[2]);
  assert.deepEqual([vsStriker.dealt, vsStriker.counter], [3, 2]);
  assert.equal(forecast(s, st, st.cell, s.units[3]).counter, 0);

  const { state, events } = applyAction(s, { type: 'attack', unit: 1, target: 2 });
  assert.equal(unitById(state, 2).hp, 8);
  assert.equal(unitById(state, 1).hp, 4);
  assert.deepEqual(events.map((e) => e.type), ['attack', 'counter']);
  assert.ok(unitById(state, 1).acted);
});

test('slingers need a clear line at range 2-3; a kill removes the unit', () => {
  const { s, at } = sandbox({
    units: [
      { owner: T, type: 'slinger', at: [0, 0] },
      { owner: O, type: 'striker', at: [3, 0], hp: 2 },
      { owner: O, type: 'warden', at: [0, -3] },
      { owner: O, type: 'sapper', at: [-2, 0] },
    ],
    forest: [[0, -1]],
  });
  const sl = s.units[0];
  assert.deepEqual(attackTargets(s, sl).map((u) => u.id).sort(), [2, 4]);
  const { state, events } = applyAction(s, { type: 'attack', unit: 1, target: 2 });
  assert.equal(unitById(state, 2), undefined);
  assert.ok(events[0].killed);
  assert.throws(() => applyAction(s, { type: 'attack', unit: 1, target: 3 }));
  assert.ok(at([0, -1]) >= 0);
});

test('land units cannot act from water; divers can', () => {
  const { s } = sandbox({
    round: 5, // high tide
    heights: [[[0, 0], 2], [[0, 1], 1]],
    elev: 3,
    units: [
      { owner: T, type: 'warden', at: [0, 0] },
      { owner: T, type: 'diver', at: [0, 1] },
      { owner: O, type: 'striker', at: [1, 0] },
    ],
  });
  assert.deepEqual(attackTargets(s, s.units[0]), []);
  assert.throws(() => applyAction(s, { type: 'attack', unit: 1, target: 3 }), /water/);
  assert.equal(attackTargets(s, s.units[1]).length, 1);
});

test('only units you can see can be attacked', () => {
  const { s } = sandbox({
    forest: [[1, 0]],
    units: [{ owner: T, type: 'slinger', at: [-1, 0] }, { owner: O, type: 'warden', at: [1, 0] }],
  });
  assert.throws(() => applyAction(s, { type: 'attack', unit: 1, target: 2 }), /cannot be seen/);
});

test('sappers raise a neighbouring empty cell by one, up to 3', () => {
  const { s, at } = sandbox({
    heights: [[[1, -1], 3], [[0, 1], 0]],
    beacons: [[-1, 0]],
    units: [{ owner: T, type: 'sapper', at: [0, 0] }, { owner: T, type: 'warden', at: [1, 0] }],
  });
  const cells = raiseTargets(s, s.units[0]);
  assert.ok(!cells.includes(at([1, 0])), 'not under a unit');
  assert.ok(!cells.includes(at([1, -1])), 'not above 3');
  assert.ok(!cells.includes(at([-1, 0])), 'not a beacon');
  assert.ok(cells.includes(at([0, 1])), 'sea can be raised into sand');
  const { state, events } = applyAction(s, { type: 'raise', unit: 1, at: at([0, 1]) });
  assert.equal(state.elev[at([0, 1])], 1);
  assert.equal(events[0].height, 1);
  assert.ok(unitById(state, 1).acted);
  assert.throws(() => applyAction(state, { type: 'raise', unit: 1, at: at([0, 1]) }), /already acted/);
});

test('standing in water costs land units 2 HP at the start of their turn', () => {
  const { s } = sandbox({
    round: 2, turn: O, elev: 3,
    heights: [[[0, 0], 1], [[0, 1], 1]],
    units: [
      { owner: T, type: 'warden', at: [0, 0] },
      { owner: T, type: 'diver', at: [0, 1] },
      { owner: O, type: 'striker', at: [5, 0] },
    ],
  });
  const { state, events } = applyAction(s, { type: 'end' });
  assert.equal(state.round, 3);
  assert.equal(state.turn, T);
  assert.equal(unitById(state, 1).hp, 8);
  assert.equal(unitById(state, 2).hp, 7);
  assert.ok(events.some((e) => e.type === 'tide' && e.level === 1));
  assert.ok(events.some((e) => e.type === 'chill' && e.unit === 1));

  s.units[0].hp = 2;
  s.units.splice(1, 1);
  const lost = applyAction(s, { type: 'end' }).state;
  assert.equal(lost.winner, O);
  assert.equal(lost.reason, 'eliminated');
});

test('beacons: taken when you end your turn on them, scored at the start of your turn', () => {
  const { s, at } = sandbox({
    beacons: [[0, 0], [3, 0]],
    units: [{ owner: T, type: 'warden', at: [0, 0] }, { owner: O, type: 'warden', at: [5, 0] }],
  });
  let r = applyAction(s, { type: 'end' });
  assert.equal(r.state.beacons[0].owner, T);
  assert.ok(r.events.some((e) => e.type === 'capture' && e.cell === at([0, 0])));
  assert.deepEqual(r.state.score, [0, 0]);
  r = applyAction(r.state, { type: 'end' });
  assert.deepEqual(r.state.score, [1, 0]);

  const near = structuredClone(r.state);
  near.score[T] = RULES.scoreToWin - 1;
  near.turn = O;
  const won = applyAction(near, { type: 'end' }).state;
  assert.equal(won.winner, T);
  assert.equal(won.reason, 'beacons');
  assert.throws(() => applyAction(won, { type: 'end' }), /over/);
});

test('after the last round the higher score wins, equal scores draw', () => {
  const { s } = sandbox({ round: RULES.maxRounds, turn: O, units: [{ owner: T, type: 'warden', at: [0, 0] }, { owner: O, type: 'warden', at: [5, 0] }] });
  s.score = [3, 1];
  const a = applyAction(s, { type: 'end' }).state;
  assert.deepEqual([a.winner, a.reason], [T, 'rounds']);
  s.score = [2, 2];
  assert.equal(applyAction(s, { type: 'end' }).state.winner, 'draw');
});

test('defeating the last enemy unit wins', () => {
  const { s } = sandbox({ units: [{ owner: T, type: 'striker', at: [0, 0] }, { owner: O, type: 'slinger', at: [1, 0], hp: 1 }] });
  const { state } = applyAction(s, { type: 'attack', unit: 1, target: 2 });
  assert.deepEqual([state.winner, state.reason], [T, 'eliminated']);
});

test('illegal actions are refused and nothing is changed', () => {
  const { s, at } = sandbox({ units: [{ owner: T, type: 'striker', at: [0, 0] }, { owner: O, type: 'striker', at: [5, 0] }] });
  const before = JSON.stringify(s);
  const moved = applyAction(s, { type: 'move', unit: 1, to: at([2, 0]) }).state;
  assert.equal(JSON.stringify(s), before, 'applyAction does not change its input');
  assert.throws(() => applyAction(moved, { type: 'move', unit: 1, to: at([3, 0]) }), /already moved/);
  assert.throws(() => applyAction(s, { type: 'move', unit: 2, to: at([4, 0]) }), /not Teal's/);
  assert.throws(() => applyAction(s, { type: 'move', unit: 1, to: at([6, 0]) }), /cannot reach/);
  assert.throws(() => applyAction(s, { type: 'jump' }), /unknown action/);
  assert.throws(() => applyAction(observe(s, T), { type: 'end' }), /view/);
});

test('every listed legal action can be applied', () => {
  const { s } = sandbox({
    forest: [[1, 1]],
    units: [
      { owner: T, type: 'striker', at: [0, 0] },
      { owner: T, type: 'slinger', at: [-1, 0] },
      { owner: T, type: 'sapper', at: [0, 1] },
      { owner: O, type: 'warden', at: [2, 0] },
      { owner: O, type: 'diver', at: [1, 1] },
    ],
  });
  const acts = legalActions(s);
  assert.ok(acts.some((a) => a.type === 'attack'));
  assert.ok(acts.some((a) => a.type === 'raise'));
  for (const a of acts) applyAction(s, a);
});
