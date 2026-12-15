// The starter AI: one unit at a time, it picks the single best "move here, then maybe attack" plan by a hand-tuned
// score, plays the first step of it, and asks again. It only ever sees its own side's view (observe()), so it
// cannot cheat, but it also does not reason about units it cannot see, never raises cells and never plans more
// than one turn ahead. It is the baseline a stronger AI has to beat.

import {
  boardOf, blow, canActFrom, forecast, inRange, isWater, reachable, standing, tideLevel,
} from '../game.js';
import { UNITS } from '../units.js';

const W = Object.freeze({
  takeBeacon: 9,
  holdBeacon: 4,
  beaconDistance: 0.6,
  enemyDistance: 0.3,
  wading: 4,
  floodsNext: 7,
  height: 0.4,
  cover: 0.8,
  threat: 0.6,
  damage: 2,
  killBonus: 8,
  counter: 1.5,
  suicide: 12,
  minGain: 0.05,
});

export function createGreedy() {
  return { name: 'greedy', choose: chooseGreedy };
}

export function chooseGreedy(view) {
  const me = view.turn;
  const b = boardOf(view);
  const enemies = view.units.filter((u) => u.owner !== me);
  let best = null;
  for (const u of view.units) {
    if (u.owner !== me || u.acted) continue;
    const here = positionValue(view, b, u, u.cell, enemies);
    const cells = u.moved ? [u.cell] : [u.cell, ...reachable(view, u).destinations];
    for (const c of cells) {
      const pv = positionValue(view, b, u, c, enemies);
      consider(u, c, null, pv - here);
      if (!canActFrom(view, u, c)) continue;
      for (const e of enemies) {
        if (!inRange(view, u, c, e.cell)) continue;
        const f = forecast(view, u, c, e);
        let v = pv + W.damage * f.dealt - W.counter * f.counter;
        if (f.kills) v += W.killBonus + 0.5 * UNITS[e.type].value;
        if (f.attackerDies) v -= W.suicide;
        consider(u, c, e, v - here);
      }
    }
  }
  if (!best || best.gain <= W.minGain) return { type: 'end' };
  if (best.cell !== best.unit.cell) return { type: 'move', unit: best.unit.id, to: best.cell };
  if (best.target) return { type: 'attack', unit: best.unit.id, target: best.target.id };
  return { type: 'end' };

  function consider(unit, cell, target, gain) {
    if (cell === unit.cell && !target) return; // standing still is the baseline, not a plan
    if (!best || gain > best.gain) best = { unit, cell, target, gain };
  }
}

function positionValue(view, b, u, cell, enemies) {
  const t = UNITS[u.type];
  let v = 0;
  let nearest = Infinity;
  for (const bc of view.beacons) {
    const d = b.dist(cell, bc.cell);
    if (d === 0) v += bc.owner === view.turn ? W.holdBeacon : W.takeBeacon;
    if (bc.owner !== view.turn && d < nearest) nearest = d;
  }
  if (nearest < Infinity) v -= W.beaconDistance * nearest;
  else if (enemies.length) v -= W.enemyDistance * Math.min(...enemies.map((e) => b.dist(cell, e.cell)));
  if (!t.swims) {
    if (isWater(view, cell)) v -= W.wading;
    if (view.elev[cell] <= tideLevel(view.round + 1)) v -= W.floodsNext;
  }
  v += W.height * standing(view, cell);
  if (view.forest[cell] && !isWater(view, cell)) v += W.cover;
  const moved = { ...u, cell };
  for (const e of enemies) {
    const te = UNITS[e.type];
    if (b.dist(e.cell, cell) <= te.move + te.max) v -= W.threat * blow(view, e, e.cell, moved, cell);
  }
  return v;
}
