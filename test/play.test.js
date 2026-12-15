import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAI } from '../src/ai/index.js';
import { applyAction, boardOf, legalActions, newGame, observe, RULES } from '../src/game.js';
import { playMatch, verifyReplay } from '../src/match.js';
import { mixSeed } from '../src/rng.js';
import { UNITS } from '../src/units.js';

function checkInvariants(s, prevScore) {
  const cells = new Set();
  for (const u of s.units) {
    assert.ok(!cells.has(u.cell), `two units on cell ${u.cell}`);
    cells.add(u.cell);
    assert.ok(u.hp > 0 && u.hp <= UNITS[u.type].hp, `unit ${u.id} hp ${u.hp}`);
    if (!UNITS[u.type].swims) assert.ok(s.elev[u.cell] > 0, `land unit ${u.id} in the sea`);
    assert.ok(s.elev[u.cell] >= 0 && s.elev[u.cell] <= 3);
  }
  assert.ok(s.score[0] >= prevScore[0] && s.score[1] >= prevScore[1], 'scores never go down');
  assert.ok(s.round >= 1 && s.round <= RULES.maxRounds);
}

test('random games keep every rule invariant and always end', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const ais = [createAI('random', mixSeed(seed, 1)), createAI('random', mixSeed(seed, 2))];
    let s = newGame({ seed });
    let steps = 0;
    while (s.winner === null) {
      const prev = [...s.score];
      const action = ais[s.turn].choose(observe(s, s.turn));
      s = applyAction(s, action).state;
      checkInvariants(s, prev);
      assert.ok(++steps < 20000, 'game did not end');
    }
    assert.ok([0, 1, 'draw'].includes(s.winner));
  }
});

test('mid-game, every legal action applies without error', () => {
  const { replay } = playMatch({ seed: 3, players: ['random', 'random'] });
  let s = newGame({ seed: 3 });
  replay.actions.forEach((a, i) => {
    if (i % 25 === 0 && s.winner === null) for (const b of legalActions(s)) applyAction(s, b);
    s = applyAction(s, a).state;
  });
});

test('replays reproduce the game exactly, and a changed replay is caught', () => {
  const { state, replay } = playMatch({ seed: 11, players: ['greedy', 'random'] });
  const r = verifyReplay(JSON.parse(JSON.stringify(replay)));
  assert.ok(r.ok);
  assert.equal(r.state.winner, state.winner);

  const cut = structuredClone(replay);
  cut.actions.pop();
  assert.equal(verifyReplay(cut).ok, false);

  const bad = structuredClone(replay);
  const i = bad.actions.findIndex((a) => a.type === 'move');
  bad.actions[i] = { ...bad.actions[i], to: boardOf(newGame({ seed: 11 })).n + 5 };
  assert.throws(() => verifyReplay(bad), /action \d+/);
});

test('matches are deterministic', () => {
  const a = playMatch({ seed: 5, players: ['greedy', 'greedy'] }).replay;
  const b = playMatch({ seed: 5, players: ['greedy', 'greedy'] }).replay;
  assert.deepEqual(a, b);
});

test('the greedy AI beats the random player from either side', () => {
  let wins = 0;
  const games = 20;
  for (let g = 0; g < games; g++) {
    const greedySide = g % 2;
    const players = greedySide === 0 ? ['greedy', 'random'] : ['random', 'greedy'];
    const { state } = playMatch({ seed: 100 + g, players });
    if (state.winner === greedySide) wins++;
  }
  assert.ok(wins >= games - 1, `greedy won only ${wins} of ${games}`);
});

test('AIs only return legal actions for the side to move', () => {
  const ai = createAI('greedy');
  let s = newGame({ seed: 9 });
  for (let k = 0; k < 300 && s.winner === null; k++) {
    const view = observe(s, s.turn);
    const a = ai.choose(view);
    const legal = legalActions(view).map((x) => JSON.stringify(x));
    assert.ok(legal.includes(JSON.stringify(a)), `illegal ${JSON.stringify(a)}`);
    s = applyAction(s, a).state;
  }
});
