// Tidebreak rules. A game state is plain data (JSON-safe), so it can be copied, sent to a worker, saved and
// hashed. applyAction() never changes the state it is given; it returns the next state and what happened.
//
// Turn order: Teal (player 0), then Orange (player 1); the two turns make a round. The tide follows a fixed cycle
// that both players can see. At the start of each round the tide level is set for that round; a cell is water
// when its height is at or below the level (height 0 is always sea).
//
// On your turn each unit may move once and then act once (attack, or raise a cell for the sapper). Acting ends the
// unit's turn. Land units can wade into shallow water (costs 3 moves), cannot act from water, and lose 2 HP at
// the start of their turn while standing in it. Nobody but the diver enters the sea.
//
// Fog of war: you see a cell when one of your units is next to it, or when it is within sight with no forest on
// the cells in between and the cell itself is not forest. Units in forest are only seen from next door. The map,
// the tide, beacons and the score are public. A move is planned on what you can see; if the path runs into an
// enemy you couldn't see, the unit stops in front of it (an ambush).
//
// Beacons: a beacon becomes yours when you end your turn with a unit on it, and stays yours until the other side
// does the same. At the start of your turn you score one point per beacon you hold. First to 20 points wins, or
// the last side with units. After round 30 the higher score wins; equal scores are a draw.

import { getBoard } from './board.js';
import { generateMap } from './mapgen.js';
import { SQUAD, UNITS } from './units.js';

export const RULES = Object.freeze({
  tideCycle: Object.freeze([0, 0, 1, 1, 2, 2, 1, 1]),
  scoreToWin: 20,
  maxRounds: 30,
  chillDamage: 2,
  forestCost: 2,
  wadeCost: 3,
});
export const PLAYERS = Object.freeze(['Teal', 'Orange']);
export const TIDE_NAMES = Object.freeze(['low', 'mid', 'high']);

export function boardOf(state) {
  return getBoard(state.R, state.C);
}

export function tideLevel(round) {
  return RULES.tideCycle[(round - 1) % RULES.tideCycle.length];
}

export function newGame({ seed = 1, R = 5, C = 7 } = {}) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('seed must be a whole number 0-4294967295');
  const board = getBoard(R, C);
  const map = generateMap(seed, board);
  const units = [];
  let id = 1;
  for (let p = 0; p < 2; p++) {
    SQUAD.forEach((type, i) => {
      units.push({ id: id++, owner: p, type, hp: UNITS[type].hp, cell: map.starts[p][i], moved: false, acted: false });
    });
  }
  const state = {
    seed,
    R,
    C,
    round: 1,
    turn: 0,
    elev: map.elev,
    forest: map.forest,
    beacons: map.beacons.map((cell) => ({ cell, owner: -1 })),
    units,
    score: [0, 0],
    winner: null, // 0, 1 or 'draw' once the game is over
    reason: null,
  };
  beginTurn(state, []);
  return state;
}

// ---- terrain -----------------------------------------------------------------------------------------------

export function isWater(state, cell, level = tideLevel(state.round)) {
  return state.elev[cell] <= level;
}

// Height that counts in a fight: water counts as 0.
export function standing(state, cell) {
  return isWater(state, cell) ? 0 : state.elev[cell];
}

export function hasCover(state, cell) {
  return state.forest[cell] === 1 && !isWater(state, cell);
}

export function unitAt(state, cell) {
  return state.units.find((u) => u.cell === cell);
}

export function unitById(state, id) {
  return state.units.find((u) => u.id === id);
}

export function canActFrom(state, unit, cell = unit.cell) {
  return Boolean(UNITS[unit.type].swims) || !isWater(state, cell);
}

export function enterCost(state, unit, cell) {
  if (UNITS[unit.type].swims) return isWater(state, cell) ? 1 : state.forest[cell] ? RULES.forestCost : 1;
  if (state.elev[cell] === 0) return Infinity;
  if (isWater(state, cell)) return RULES.wadeCost;
  return state.forest[cell] ? RULES.forestCost : 1;
}

// ---- movement ----------------------------------------------------------------------------------------------

// Cells the unit can reach this turn. Units of the other side block the way (in a player's view, only the ones that
// player can see); your own units can be passed through but not stopped on.
export function reachable(state, unit) {
  const b = boardOf(state);
  const budget = UNITS[unit.type].move;
  const occupant = new Map(state.units.map((u) => [u.cell, u]));
  const cost = new Map([[unit.cell, 0]]);
  const prev = new Map();
  const open = [unit.cell];
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) {
      const ci = cost.get(open[i]);
      const cb = cost.get(open[bi]);
      if (ci < cb || (ci === cb && open[i] < open[bi])) bi = i;
    }
    const c = open.splice(bi, 1)[0];
    const base = cost.get(c);
    for (const m of b.neighborsOf(c)) {
      const occ = occupant.get(m);
      if (occ && occ.owner !== unit.owner) continue;
      const step = enterCost(state, unit, m);
      const total = base + step;
      if (total > budget) continue;
      const old = cost.get(m);
      if (old === undefined || total < old || (total === old && c < prev.get(m))) {
        if (old === undefined) open.push(m);
        cost.set(m, total);
        prev.set(m, c);
      }
    }
  }
  const destinations = [...cost.keys()].filter((c) => c !== unit.cell && !occupant.has(c)).sort((a, c) => a - c);
  return { cost, prev, destinations };
}

// The cells walked from the unit's cell to `to` (start excluded).
export function pathTo(reach, to) {
  const path = [];
  for (let c = to; reach.prev.has(c); c = reach.prev.get(c)) path.push(c);
  return path.reverse();
}

// ---- sight -------------------------------------------------------------------------------------------------

export function sightOf(state, unit) {
  return UNITS[unit.type].sight + (!isWater(state, unit.cell) && state.elev[unit.cell] >= 3 ? 1 : 0);
}

export function clearLine(state, a, c) {
  for (const m of boardOf(state).between(a, c)) if (state.forest[m]) return false;
  return true;
}

export function visibleCells(state, player) {
  const b = boardOf(state);
  const vis = new Uint8Array(b.n);
  for (const u of state.units) {
    if (u.owner !== player) continue;
    const s = sightOf(state, u);
    for (let c = 0; c < b.n; c++) {
      if (vis[c]) continue;
      const d = b.dist(u.cell, c);
      if (d <= 1) vis[c] = 1;
      else if (d <= s && !state.forest[c] && clearLine(state, u.cell, c)) vis[c] = 1;
    }
  }
  return vis;
}

// What one player knows: the state without the other side's units that player cannot see. AIs only ever get this.
export function observe(state, player) {
  const vis = visibleCells(state, player);
  const enemies = state.units.filter((u) => u.owner !== player).length;
  const view = structuredClone({ ...state, units: state.units.filter((u) => u.owner === player || vis[u.cell]) });
  view.viewer = player;
  view.visible = Array.from(vis);
  view.enemiesLeft = enemies;
  return view;
}

// ---- combat ------------------------------------------------------------------------------------------------

export function inRange(state, unit, from, to) {
  const t = UNITS[unit.type];
  const d = boardOf(state).dist(from, to);
  if (d < t.min || d > t.max) return false;
  return d === 1 || clearLine(state, from, to);
}

// Damage of one blow: attack - defence, -1 in forest cover, +1 from higher ground; at least 1.
export function blow(state, attacker, from, defender, at) {
  let dmg = UNITS[attacker.type].atk - UNITS[defender.type].def;
  if (hasCover(state, at)) dmg -= 1;
  if (standing(state, from) > standing(state, at)) dmg += 1;
  return Math.max(1, dmg);
}

// What happens if `attacker`, standing on `from`, attacks `defender`. A defender that survives strikes back when the
// attacker is in its own range and it is not stuck in water: a warden at full strength, others one point less.
export function forecast(state, attacker, from, defender) {
  const dealt = blow(state, attacker, from, defender, defender.cell);
  const kills = defender.hp - dealt <= 0;
  let counter = 0;
  if (!kills && canActFrom(state, defender) && inRange(state, defender, defender.cell, from)) {
    const full = blow(state, defender, defender.cell, attacker, from);
    counter = defender.type === 'warden' ? full : Math.max(1, full - 1);
  }
  return {
    dealt,
    kills,
    targetHp: Math.max(0, defender.hp - dealt),
    counter,
    attackerHp: Math.max(0, attacker.hp - counter),
    attackerDies: attacker.hp - counter <= 0,
  };
}

// Units of the other side in `state` that `unit` could attack from `from`.
export function attackTargets(state, unit, from = unit.cell) {
  if (!canActFrom(state, unit, from)) return [];
  return state.units.filter((e) => e.owner !== unit.owner && inRange(state, unit, from, e.cell));
}

export function raiseTargets(state, unit) {
  if (!UNITS[unit.type].raises || !canActFrom(state, unit)) return [];
  const beaconCells = new Set(state.beacons.map((bc) => bc.cell));
  return boardOf(state)
    .neighborsOf(unit.cell)
    .filter((c) => state.elev[c] < 3 && !unitAt(state, c) && !beaconCells.has(c))
    .sort((a, c) => a - c);
}

// ---- actions -----------------------------------------------------------------------------------------------

// Every legal action for the side to move, planned on what that side can see. Works on a state or on a view.
export function legalActions(stateOrView) {
  if (stateOrView.winner !== null) return [];
  const p = stateOrView.turn;
  const view = stateOrView.viewer === p ? stateOrView : observe(stateOrView, p);
  const acts = [];
  for (const u of view.units) {
    if (u.owner !== p || u.acted) continue;
    if (!u.moved) for (const c of reachable(view, u).destinations) acts.push({ type: 'move', unit: u.id, to: c });
    for (const t of attackTargets(view, u)) acts.push({ type: 'attack', unit: u.id, target: t.id });
    for (const c of raiseTargets(view, u)) acts.push({ type: 'raise', unit: u.id, at: c });
  }
  acts.push({ type: 'end' });
  return acts;
}

export function applyAction(state, action) {
  if (state.winner !== null) throw new Error('the game is over');
  if (state.viewer !== undefined) throw new Error('actions apply to the full game state, not to a view');
  const s = structuredClone(state);
  const events = [];
  switch (action?.type) {
    case 'move':
      doMove(s, action, events);
      break;
    case 'attack':
      doAttack(s, action, events);
      break;
    case 'raise':
      doRaise(s, action, events);
      break;
    case 'end':
      endTurn(s, events);
      break;
    default:
      throw new Error(`unknown action ${JSON.stringify(action)}`);
  }
  return { state: s, events };
}

function ownUnit(s, id) {
  const u = unitById(s, id);
  if (!u) throw new Error(`no unit ${id}`);
  if (u.owner !== s.turn) throw new Error(`unit ${id} is not ${PLAYERS[s.turn]}'s`);
  return u;
}

function doMove(s, { unit: id, to }, events) {
  const u = ownUnit(s, id);
  if (u.moved || u.acted) throw new Error(`unit ${id} has already moved this turn`);
  const view = observe(s, s.turn);
  const reach = reachable(view, unitById(view, id));
  if (!reach.destinations.includes(to)) throw new Error(`unit ${id} cannot reach cell ${to}`);
  const walked = [u.cell];
  let ambushedBy = null;
  for (const step of pathTo(reach, to)) {
    const occ = unitAt(s, step);
    if (occ && occ.owner !== u.owner) {
      ambushedBy = occ.id;
      break;
    }
    walked.push(step);
  }
  while (walked.length > 1 && unitAt(s, walked[walked.length - 1])) walked.pop(); // can't stop on a friend
  u.cell = walked[walked.length - 1];
  u.moved = true;
  events.push({ type: 'move', unit: id, path: walked, ambushedBy });
}

function doAttack(s, { unit: id, target }, events) {
  const u = ownUnit(s, id);
  if (u.acted) throw new Error(`unit ${id} has already acted this turn`);
  const t = unitById(s, target);
  if (!t || t.owner === u.owner) throw new Error(`no enemy unit ${target}`);
  if (!visibleCells(s, s.turn)[t.cell]) throw new Error(`unit ${target} cannot be seen`);
  if (!canActFrom(s, u)) throw new Error(`unit ${id} cannot attack from water`);
  if (!inRange(s, u, u.cell, t.cell)) throw new Error(`unit ${target} is out of range`);
  const f = forecast(s, u, u.cell, t);
  t.hp -= f.dealt;
  events.push({ type: 'attack', unit: id, target, damage: f.dealt, killed: f.kills });
  if (f.kills) removeUnit(s, t);
  else if (f.counter) {
    u.hp -= f.counter;
    events.push({ type: 'counter', unit: target, target: id, damage: f.counter, killed: f.attackerDies });
    if (f.attackerDies) removeUnit(s, u);
  }
  u.moved = true;
  u.acted = true;
  checkElimination(s, events);
}

function doRaise(s, { unit: id, at }, events) {
  const u = ownUnit(s, id);
  if (u.acted) throw new Error(`unit ${id} has already acted this turn`);
  if (!raiseTargets(s, u).includes(at)) throw new Error(`unit ${id} cannot raise cell ${at}`);
  s.elev[at] += 1;
  u.moved = true;
  u.acted = true;
  events.push({ type: 'raise', unit: id, cell: at, height: s.elev[at] });
}

function endTurn(s, events) {
  for (const bc of s.beacons) {
    const u = unitAt(s, bc.cell);
    if (u && u.owner === s.turn && bc.owner !== s.turn) {
      bc.owner = s.turn;
      events.push({ type: 'capture', cell: bc.cell, player: s.turn });
    }
  }
  events.push({ type: 'end', player: s.turn });
  if (s.turn === 1) {
    s.round += 1;
    if (s.round > RULES.maxRounds) {
      s.round = RULES.maxRounds;
      const [a, b] = s.score;
      finish(s, a === b ? 'draw' : a > b ? 0 : 1, 'rounds', events);
      return;
    }
    events.push({ type: 'tide', round: s.round, level: tideLevel(s.round) });
  }
  s.turn = 1 - s.turn;
  beginTurn(s, events);
}

function beginTurn(s, events) {
  const p = s.turn;
  for (const u of [...s.units]) {
    if (u.owner !== p) continue;
    u.moved = false;
    u.acted = false;
    if (!UNITS[u.type].swims && isWater(s, u.cell)) {
      u.hp -= RULES.chillDamage;
      const killed = u.hp <= 0;
      events.push({ type: 'chill', unit: u.id, damage: RULES.chillDamage, killed });
      if (killed) removeUnit(s, u);
    }
  }
  checkElimination(s, events);
  if (s.winner !== null) return;
  const held = s.beacons.filter((bc) => bc.owner === p).length;
  if (held) {
    s.score[p] += held;
    events.push({ type: 'score', player: p, points: held, total: s.score[p] });
    if (s.score[p] >= RULES.scoreToWin) finish(s, p, 'beacons', events);
  }
}

function removeUnit(s, u) {
  s.units.splice(s.units.indexOf(u), 1);
}

function checkElimination(s, events) {
  if (s.winner !== null) return;
  const alive = [0, 0];
  for (const u of s.units) alive[u.owner]++;
  if (alive[0] === 0 || alive[1] === 0) finish(s, alive[0] === 0 ? 1 : 0, 'eliminated', events);
}

function finish(s, winner, reason, events) {
  s.winner = winner;
  s.reason = reason;
  events.push({ type: 'over', winner, reason });
}

// ---- hashing -----------------------------------------------------------------------------------------------

// A short fingerprint of everything that matters for play. Replays store it to prove they reproduce the game.
export function stateHash(state) {
  const text = JSON.stringify([
    state.seed, state.R, state.C, state.round, state.turn, state.elev, state.forest,
    state.beacons.map((bc) => [bc.cell, bc.owner]),
    [...state.units].sort((a, b) => a.id - b.id).map((u) => [u.id, u.owner, u.type, u.hp, u.cell, u.moved ? 1 : 0, u.acted ? 1 : 0]),
    state.score, state.winner, state.reason,
  ]);
  let h1 = 0x811c9dc5;
  let h2 = 0xc2b2ae35;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x27d4eb2f) ^ (h2 >>> 13);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function describeWinner(state) {
  if (state.winner === null) return null;
  if (state.winner === 'draw') return `Draw after ${RULES.maxRounds} rounds, ${state.score[0]} to ${state.score[1]}`;
  const who = PLAYERS[state.winner];
  if (state.reason === 'beacons') return `${who} wins with ${state.score[state.winner]} beacon points`;
  if (state.reason === 'eliminated') return `${who} wins: no ${PLAYERS[1 - state.winner]} units left`;
  return `${who} wins on points after ${RULES.maxRounds} rounds, ${state.score[0]} to ${state.score[1]}`;
}
