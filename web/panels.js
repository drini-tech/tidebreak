// Side panel: status, tide timeline, unit card, cell info with attack forecast, and the game log.

import { canActFrom, forecast, hasCover, isWater, PLAYERS, RULES, tideLevel, TIDE_NAMES } from '../src/game.js';
import { UNITS } from '../src/units.js';
import { SIDE_COLORS } from './render.js';

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

function side(p, text = PLAYERS[p]) {
  return h('span', { class: `side side-${p}` }, text);
}

export function renderStatus(el, state, info) {
  const over = state.winner !== null;
  el.replaceChildren(
    h('div', { class: 'round' }, `Round ${state.round} of ${RULES.maxRounds}`),
    over ? h('div', { class: 'turn' }, info.result) : h('div', { class: 'turn' }, side(state.turn), info.thinking ? ' is thinking...' : ' to move', info.youLabel ? ` (${info.youLabel})` : ''),
    h('div', { class: 'scores' }, [0, 1].map((p) => scoreBar(p, state.score[p]))),
    h('div', { class: 'units-left' }, `Units: Teal ${count(state, 0, info)}, Orange ${count(state, 1, info)}`),
  );
}

function count(state, p, info) {
  if (info.enemiesLeft !== undefined && info.viewer !== 'all' && p !== info.viewer) return info.enemiesLeft;
  return state.units.filter((u) => u.owner === p).length;
}

function scoreBar(p, score) {
  const pct = Math.min(100, (score / RULES.scoreToWin) * 100);
  const bar = h('div', { class: `bar bar-${p}` });
  bar.style.width = `${pct}%`;
  return h('div', { class: 'score' }, side(p), h('div', { class: 'track' }, bar), h('span', { class: 'pts' }, `${score}/${RULES.scoreToWin}`));
}

export function renderTide(el, round) {
  const cells = [];
  for (let k = 0; k < 8; k++) {
    const r = round + k;
    if (r > RULES.maxRounds) break;
    const lv = tideLevel(r);
    const col = h('div', { class: `tide-col${k === 0 ? ' now' : ''}`, title: `Round ${r}: ${TIDE_NAMES[lv]} tide` });
    const fill = h('div', { class: `tide-fill lv${lv}` });
    col.append(fill, h('div', { class: 'tide-r' }, String(r)));
    cells.push(col);
  }
  const lv = tideLevel(round);
  let change = '';
  for (let k = 1; k <= 8 && round + k <= RULES.maxRounds; k++) {
    const nl = tideLevel(round + k);
    if (nl !== lv) {
      change = `${nl > lv ? 'Rising' : 'Falling'} to ${TIDE_NAMES[nl]} in ${k} round${k === 1 ? '' : 's'}.`;
      break;
    }
  }
  el.replaceChildren(
    h('h2', {}, 'Tide'),
    h('div', { class: 'tide-row' }, cells),
    h('p', { class: 'hint' }, `Now ${TIDE_NAMES[lv]}: ${floodText(lv)}. ${change}`),
  );
}

function floodText(level) {
  if (level === 0) return 'only the sea is water';
  if (level === 1) return 'height 1 is under water';
  return 'heights 1 and 2 are under water';
}

export function renderUnit(el, unit, state) {
  if (!unit) {
    el.replaceChildren(h('h2', {}, 'Unit'), h('p', { class: 'hint' }, 'Click one of your units, or press N.'));
    return;
  }
  const t = UNITS[unit.type];
  const status = [];
  if (unit.owner === state.turn) status.push(unit.acted ? 'done this turn' : unit.moved ? 'moved, can still act' : 'ready');
  if (!t.swims && isWater(state, unit.cell)) status.push('in water: cannot act, loses 2 HP each turn');
  el.replaceChildren(
    h('h2', {}, side(unit.owner, `${PLAYERS[unit.owner]} ${t.name}`)),
    h('dl', { class: 'stats' },
      stat('HP', `${unit.hp}/${t.hp}`), stat('Move', t.move), stat('Attack', t.atk),
      stat('Range', t.min === t.max ? t.max : `${t.min}-${t.max}`), stat('Defence', t.def), stat('Sight', t.sight)),
    h('p', { class: 'hint' }, t.note),
    status.length ? h('p', { class: 'state' }, status.join('; ')) : null,
  );
}

function stat(k, v) {
  return h('div', {}, h('dt', {}, k), h('dd', {}, String(v)));
}

// Info about the hovered cell; with a unit selected, what moving or attacking there would do.
export function renderCell(el, ctx) {
  const { state, cell, unit, selected, moveCost, canAttack, visible } = ctx;
  if (cell < 0) {
    el.replaceChildren(h('h2', {}, 'Cell'), h('p', { class: 'hint' }, 'Point at a cell to see its height, cover and what an attack there would do.'));
    return;
  }
  const lines = [];
  const e = state.elev[cell];
  if (e === 0) lines.push('Sea: only the diver can enter.');
  else {
    const floods = e === 3 ? 'never floods' : `floods at ${TIDE_NAMES[e]} tide${e === 1 ? ' and above' : ''}`;
    lines.push(`Height ${e}, ${floods}.${isWater(state, cell) ? ' Under water now: wading costs 3.' : ''}`);
    const nextWater = nextChange(state, cell);
    if (nextWater) lines.push(nextWater);
  }
  if (state.forest[cell]) lines.push(`Forest: ${hasCover(state, cell) ? '1 less damage, ' : ''}blocks sight, hides units unless you are next to them.`);
  const bc = state.beacons.find((x) => x.cell === cell);
  if (bc) lines.push(bc.owner >= 0 ? `Beacon held by ${PLAYERS[bc.owner]}.` : 'Beacon, not held yet.');
  if (visible === false) lines.push('Not in sight.');
  const parts = [h('h2', {}, 'Cell'), ...lines.map((l) => h('p', {}, l))];
  if (unit) parts.push(h('p', {}, side(unit.owner, `${PLAYERS[unit.owner]} ${UNITS[unit.type].name}`), `, ${unit.hp} HP`));
  if (selected && canAttack && unit) {
    const f = forecast(state, selected, selected.cell, unit);
    const sname = UNITS[selected.type].name;
    const tname = UNITS[unit.type].name;
    const box = h('div', { class: 'forecast' },
      h('strong', {}, 'Attack: '),
      `${sname} deals ${f.dealt}, ${tname} ${unit.hp} -> ${f.targetHp}${f.kills ? ' (defeated)' : ''}. `,
      f.counter ? `It strikes back for ${f.counter}, ${sname} ${selected.hp} -> ${f.attackerHp}${f.attackerDies ? ' (defeated)' : ''}.` : 'No strike back.');
    parts.push(box);
  } else if (selected && moveCost !== undefined) {
    parts.push(h('p', { class: 'forecast' }, `Move here: ${moveCost} of ${UNITS[selected.type].move} moves.${!canActFrom(state, selected, cell) ? ' It could not act from the water.' : ''}`));
  }
  el.replaceChildren(...parts);
}

function nextChange(state, cell) {
  const now = isWater(state, cell);
  for (let k = 1; k <= 8; k++) {
    const r = state.round + k;
    if (r > RULES.maxRounds) return null;
    if (isWater(state, cell, tideLevel(r)) !== now) return `${now ? 'Dry again' : 'Under water'} from round ${r}.`;
  }
  return null;
}

// Log lines. Each entry is visible to 'all' or to one side only, so the log never gives away hidden moves.
export function describeEvents(events, before, after) {
  const name = (id) => {
    const u = before.units.find((x) => x.id === id) ?? after.units.find((x) => x.id === id);
    return u ? `${PLAYERS[u.owner]} ${UNITS[u.type].name}` : `unit ${id}`;
  };
  const ownerOf = (id) => (before.units.find((x) => x.id === id) ?? after.units.find((x) => x.id === id))?.owner;
  const out = [];
  for (const e of events) {
    if (e.type === 'move') {
      const text = e.ambushedBy ? `${name(e.unit)} runs into a hidden ${name(e.ambushedBy)} and stops` : `${name(e.unit)} moves`;
      out.push({ text, to: e.ambushedBy ? 'all' : ownerOf(e.unit), side: ownerOf(e.unit) });
    } else if (e.type === 'attack') {
      out.push({ text: `${name(e.unit)} hits ${name(e.target)} for ${e.damage}${e.killed ? ', defeated' : ''}`, to: 'all', side: ownerOf(e.unit) });
    } else if (e.type === 'counter') {
      out.push({ text: `${name(e.unit)} strikes back for ${e.damage}${e.killed ? ', defeated' : ''}`, to: 'all', side: ownerOf(e.unit) });
    } else if (e.type === 'raise') {
      out.push({ text: `${name(e.unit)} raises a cell to height ${e.height}`, to: 'all', side: ownerOf(e.unit) });
    } else if (e.type === 'chill') {
      out.push({ text: `${name(e.unit)} loses ${e.damage} HP in the water${e.killed ? ' and is lost' : ''}`, to: ownerOf(e.unit), side: ownerOf(e.unit) });
    } else if (e.type === 'capture') {
      out.push({ text: `${PLAYERS[e.player]} takes a beacon`, to: 'all', side: e.player });
    } else if (e.type === 'score') {
      out.push({ text: `${PLAYERS[e.player]} scores ${e.points} (${e.total})`, to: 'all', side: e.player });
    } else if (e.type === 'tide') {
      out.push({ text: `Round ${e.round}: ${TIDE_NAMES[e.level]} tide`, to: 'all', side: null });
    } else if (e.type === 'end') {
      out.push({ text: `${PLAYERS[e.player]} ends the turn`, to: 'all', side: e.player });
    } else if (e.type === 'over') {
      out.push({ text: 'Game over', to: 'all', side: null });
    }
  }
  return out;
}

export function renderLog(el, entries, viewer) {
  const shown = entries.filter((e) => e.to === 'all' || viewer === 'all' || e.to === viewer).slice(-60);
  el.replaceChildren(...shown.map((e) => {
    const li = h('li', {}, e.text);
    if (e.side === 0 || e.side === 1) li.style.borderLeftColor = SIDE_COLORS[e.side];
    return li;
  }));
  el.scrollTop = el.scrollHeight;
}
