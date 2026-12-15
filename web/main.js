// The web game: new game dialog, turns for people and AIs, undo, hot-seat curtain, animations and replays.

import { createAI } from '../src/ai/index.js';
import {
  applyAction, attackTargets, boardOf, describeWinner, newGame, observe, pathTo, PLAYERS, raiseTargets, reachable,
  unitAt, unitById,
} from '../src/game.js';
import { makeReplay, replayTimeline } from '../src/match.js';
import { mixSeed } from '../src/rng.js';
import { UNITS } from '../src/units.js';
import { describeEvents, renderCell, renderLog, renderStatus, renderTide, renderUnit } from './panels.js';
import { createRenderer } from './render.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const SPEED = params.has('speed') ? Math.max(0, Number(params.get('speed')) || 0) : 1; // 0: no animation, no AI pause

const canvas = $('board');
const renderer = createRenderer(canvas);

const app = {
  mode: null, // 'ai' | 'hotseat' | 'watch' | 'replay'
  humans: [false, false],
  players: ['greedy', 'greedy'],
  state: null,
  actions: [],
  log: [],
  selected: null,
  hover: -1,
  raiseMode: false,
  floodPreview: false,
  undo: [], // snapshots taken before each of this turn's moves that can still be taken back
  busy: false,
  thinking: false,
  curtain: false,
  replay: null,
  moving: null,
  flashes: [],
  token: 0, // bumped by every new game, so a stale AI loop stops
};

// ---- whose eyes --------------------------------------------------------------------------------------------

function viewer() {
  if (!app.state) return 'all';
  if (app.mode === 'replay') return app.replay.viewer;
  if (app.state.winner !== null || app.mode === 'watch') return 'all';
  if (app.mode === 'hotseat') return app.state.turn;
  return app.humans[0] ? 0 : 1;
}

function shown() {
  const v = viewer();
  if (v === 'all') return { state: app.state, visible: null, viewer: 'all' };
  const view = observe(app.state, v);
  return { state: view, visible: view.visible, viewer: v, enemiesLeft: view.enemiesLeft };
}

function isHumanTurn() {
  return Boolean(app.state) && app.mode !== 'replay' && app.state.winner === null && app.humans[app.state.turn] && !app.curtain;
}

function selectedOwn(view) {
  if (app.selected === null || !isHumanTurn()) return null;
  const u = unitById(view, app.selected);
  return u && u.owner === app.state.turn ? u : null;
}

// ---- drawing -----------------------------------------------------------------------------------------------

let frame = 0;
function render() {
  if (!frame) frame = requestAnimationFrame(drawNow);
}

function drawNow() {
  frame = 0;
  const sh = app.state ? shown() : null;
  const scene = {
    state: app.curtain ? null : sh?.state,
    visible: sh?.visible,
    selected: app.selected,
    hover: app.hover,
    floodPreview: app.floodPreview,
    moving: app.moving,
    flashes: app.flashes,
  };
  let reach = null;
  let selUnit = null;
  if (sh && !app.busy) {
    selUnit = selectedOwn(sh.state);
    if (selUnit && !selUnit.acted) {
      if (app.raiseMode) scene.raise = new Set(raiseTargets(sh.state, selUnit));
      else {
        if (!selUnit.moved) {
          reach = reachable(sh.state, selUnit);
          scene.reach = new Set(reach.destinations);
          if (scene.reach.has(app.hover)) scene.path = [selUnit.cell, ...pathTo(reach, app.hover)];
        }
        scene.targets = new Set(attackTargets(sh.state, selUnit).map((t) => t.id));
      }
    }
  }
  renderer.draw(scene);

  if (app.flashes.length) {
    const now = performance.now();
    app.flashes = app.flashes.filter((f) => (f.age = (now - f.t0) / 900) < 1);
    if (app.flashes.length) render();
  }

  const body = document.body.dataset;
  body.busy = app.busy ? '1' : '0';
  body.mode = app.mode ?? '';
  if (!sh) return;
  body.turn = String(app.state.turn);
  body.round = String(app.state.round);
  body.over = app.state.winner !== null ? '1' : '0';

  const youLabel = app.mode === 'ai' ? (app.humans[app.state.turn] ? 'you' : 'AI') : app.mode === 'watch' ? 'AI' : app.mode === 'replay' ? 'replay' : null;
  renderStatus($('status'), app.state, {
    thinking: app.thinking,
    youLabel,
    result: describeWinner(app.state),
    viewer: sh.viewer,
    enemiesLeft: sh.enemiesLeft,
  });
  renderTide($('tide'), app.state.round);
  const shownUnit = (app.selected !== null && unitById(sh.state, app.selected)) || (app.hover >= 0 ? unitAt(sh.state, app.hover) : null);
  renderUnit($('unit'), shownUnit ?? null, sh.state);
  const hoverUnit = app.hover >= 0 ? unitAt(sh.state, app.hover) : null;
  renderCell($('cell'), {
    state: sh.state,
    cell: app.hover,
    unit: hoverUnit,
    selected: selUnit && !selUnit.acted ? selUnit : null,
    moveCost: reach && reach.destinations.includes(app.hover) ? reach.cost.get(app.hover) : undefined,
    canAttack: Boolean(hoverUnit && scene.targets?.has(hoverUnit.id)),
    visible: sh.visible ? Boolean(sh.visible[app.hover]) : true,
  });
  renderLog($('log'), app.log, sh.viewer);

  const human = isHumanTurn() && !app.busy;
  $('btn-end').disabled = !human;
  $('btn-undo').disabled = !human || app.undo.length === 0;
  $('btn-next').disabled = !human;
  $('btn-raise').disabled = !(human && selUnit && !selUnit.acted && raiseTargets(sh.state, selUnit).length);
  $('btn-raise').setAttribute('aria-pressed', String(app.raiseMode));
  $('btn-flood').setAttribute('aria-pressed', String(app.floodPreview));
  if (app.mode === 'replay') updateReplayBar();
}

// ---- playing -----------------------------------------------------------------------------------------------

function startGame(seed, modeKey) {
  app.token++;
  stopReplayPlay();
  const mode = modeKey.startsWith('ai') ? 'ai' : modeKey;
  app.mode = mode;
  app.humans = mode === 'hotseat' ? [true, true] : mode === 'watch' ? [false, false] : modeKey === 'ai0' ? [true, false] : [false, true];
  app.players = app.humans.map((isHuman) => (isHuman ? 'human' : 'greedy'));
  app.state = newGame({ seed });
  app.actions = [];
  app.log = [{ text: `New game on map ${seed}`, to: 'all', side: null }];
  Object.assign(app, { selected: null, hover: -1, raiseMode: false, undo: [], busy: false, thinking: false, curtain: false, replay: null, moving: null, flashes: [] });
  $('replay-bar').hidden = true;
  $('curtain').hidden = true;
  const url = new URL(location.href);
  url.searchParams.set('seed', String(seed));
  url.searchParams.set('mode', modeKey);
  history.replaceState(null, '', url);
  render();
  canvas.focus();
  if (!app.humans[app.state.turn]) runAI();
}

async function act(action) {
  if (!isHumanTurn() || app.busy) return;
  app.busy = true;
  try {
    await perform(action, true);
  } finally {
    app.busy = false;
  }
  render();
  if (app.state.winner !== null) gameOver();
  else if (!app.humans[app.state.turn]) runAI();
}

async function perform(action, byHuman) {
  const before = app.state;
  let res;
  try {
    res = applyAction(before, action);
  } catch (e) {
    toast(e.message);
    return false;
  }
  if (byHuman && action.type === 'move') {
    const ambush = res.events.some((e) => e.type === 'move' && e.ambushedBy);
    if (ambush || revealsEnemy(before, res.state, before.turn)) app.undo = [];
    else app.undo.push({ state: before, actions: app.actions.length, log: app.log.length });
    if (ambush) toast('Ambush: a hidden enemy blocked the way.');
  } else app.undo = [];
  app.actions.push(action);
  app.state = res.state;
  app.log.push(...describeEvents(res.events, before, res.state));
  await animate(res.events, before);
  const sel = app.selected !== null ? unitById(app.state, app.selected) : null;
  if (!sel || sel.acted || app.state.turn !== before.turn) {
    app.selected = null;
    app.raiseMode = false;
  }
  if (action.type === 'raise') app.raiseMode = false;
  if (app.state.turn !== before.turn) {
    app.undo = [];
    if (app.mode === 'hotseat' && app.state.winner === null) showCurtain();
  }
  render();
  return true;
}

function revealsEnemy(before, after, side) {
  const seen = new Set(observe(before, side).units.filter((u) => u.owner !== side).map((u) => u.id));
  return observe(after, side).units.some((u) => u.owner !== side && !seen.has(u.id));
}

async function runAI() {
  const token = app.token;
  app.busy = true;
  app.thinking = true;
  render();
  try {
    while (app.token === token && app.state.winner === null && !app.humans[app.state.turn]) {
      const side = app.state.turn;
      const action = await think(app.players[side], mixSeed(app.state.seed, side + 1), observe(app.state, side));
      if (app.token !== token) return;
      await perform(action, false);
      if (SPEED) await sleep((action.type === 'end' ? 320 : 150) * SPEED);
    }
  } catch (e) {
    toast(`The AI failed: ${e.message}`);
    console.error(e);
  } finally {
    if (app.token === token) {
      app.busy = false;
      app.thinking = false;
      render();
    }
  }
  if (app.token === token && app.state.winner !== null) gameOver();
}

// AI players run in a worker; if workers are unavailable they run here.
let worker = null;
try {
  worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
} catch {
  worker = null;
}
const pending = new Map();
let nextRequest = 1;
if (worker) {
  worker.onmessage = (e) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.error) p.reject(new Error(e.data.error));
    else p.resolve(e.data.action);
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'the AI worker stopped'));
    pending.clear();
  };
}
const localAIs = new Map();
function think(name, seed, view) {
  if (!worker) {
    const key = `${name}:${seed}`;
    if (!localAIs.has(key)) localAIs.set(key, createAI(name, seed));
    return Promise.resolve(localAIs.get(key).choose(view));
  }
  return new Promise((resolve, reject) => {
    const id = nextRequest++;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, name, seed, view });
  });
}

function undo() {
  if (!isHumanTurn() || app.busy || !app.undo.length) return;
  const snap = app.undo.pop();
  app.state = snap.state;
  app.actions.length = snap.actions;
  app.log.length = snap.log;
  app.selected = null;
  app.raiseMode = false;
  render();
}

function nextUnit() {
  if (!isHumanTurn() || app.busy) return;
  const mine = app.state.units.filter((u) => u.owner === app.state.turn && !u.acted).sort((a, b) => a.id - b.id);
  if (!mine.length) return;
  const i = mine.findIndex((u) => u.id === app.selected);
  app.selected = mine[(i + 1) % mine.length].id;
  app.raiseMode = false;
  render();
}

function toggleRaise() {
  if (!isHumanTurn() || app.busy) return;
  const u = selectedOwn(app.state);
  if (!u || u.acted || !UNITS[u.type].raises) return;
  app.raiseMode = !app.raiseMode;
  render();
}

function toggleFlood() {
  app.floodPreview = !app.floodPreview;
  render();
}

function onCellClick(cell) {
  if (cell < 0 || !isHumanTurn() || app.busy) return;
  const me = app.state.turn;
  const view = observe(app.state, me);
  const sel = selectedOwn(view);
  const there = unitAt(view, cell);
  if (sel && app.raiseMode) {
    if (raiseTargets(view, sel).includes(cell)) return act({ type: 'raise', unit: sel.id, at: cell });
    app.raiseMode = false;
  }
  if (there && there.owner === me) {
    app.selected = there.id === app.selected ? null : there.id;
    render();
    return;
  }
  if (sel && !sel.acted) {
    if (there && attackTargets(view, sel).some((t) => t.id === there.id)) return act({ type: 'attack', unit: sel.id, target: there.id });
    if (!sel.moved && reachable(view, sel).destinations.includes(cell)) return act({ type: 'move', unit: sel.id, to: cell });
  }
  app.selected = null;
  render();
}

// ---- animation ---------------------------------------------------------------------------------------------

async function animate(events, before) {
  if (!SPEED || document.hidden) return;
  const v = viewer();
  const seen = v === 'all' ? null : observe(app.state, v).visible;
  for (const e of events) {
    if (e.type === 'move' && e.path.length > 1) {
      const owner = before.units.find((u) => u.id === e.unit)?.owner;
      if (v === 'all' || owner === v) await tween(e.unit, e.path);
    } else if (e.type === 'attack' || e.type === 'counter' || e.type === 'chill') {
      const id = e.type === 'chill' ? e.unit : e.target;
      const cell = (app.state.units.find((u) => u.id === id) ?? before.units.find((u) => u.id === id))?.cell;
      if (cell === undefined || (seen && !seen[cell])) continue;
      app.flashes.push({ cell, text: `-${e.damage}`, color: e.type === 'chill' ? '#9fd3ff' : '#ff6b5f', t0: performance.now(), age: 0 });
    }
  }
  render();
}

function tween(unitId, path) {
  const b = boardOf(app.state);
  const total = (path.length - 1) * 90 * SPEED;
  return new Promise((resolve) => {
    const t0 = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - t0) / total);
      const f = t * (path.length - 1);
      const k = Math.min(path.length - 2, Math.floor(f));
      const a = b.center(path[k]);
      const c = b.center(path[k + 1]);
      app.moving = { unit: unitId, at: { x: a.x + (c.x - a.x) * (f - k), y: a.y + (c.y - a.y) * (f - k) } };
      drawNow();
      if (t < 1) requestAnimationFrame(tick);
      else {
        app.moving = null;
        resolve();
      }
    };
    requestAnimationFrame(tick);
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ---- dialogs, curtain, toast -------------------------------------------------------------------------------

function gameOver() {
  app.selected = null;
  render();
  $('over-text').textContent = describeWinner(app.state);
  if (!$('dlg-over').open) $('dlg-over').showModal();
}

function showCurtain() {
  app.curtain = true;
  $('curtain-text').textContent = `${PLAYERS[app.state.turn]}'s turn. Hand over the computer, then show the board.`;
  $('curtain').hidden = false;
  $('curtain-go').focus();
}

function hideCurtain() {
  app.curtain = false;
  $('curtain').hidden = true;
  canvas.focus();
  render();
}

let toastTimer = 0;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2800);
}

function openNew() {
  $('new-seed').value = String(randomSeed());
  $('new-replay').value = '';
  $('dlg-new').showModal();
}

function randomSeed() {
  return 1 + Math.floor(Math.random() * 99999);
}

function saveReplay() {
  const data = app.mode === 'replay' ? app.replay.data : makeReplay(app.state, app.players, app.actions);
  const blob = new Blob([`${JSON.stringify(data)}\n`], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `tidebreak-map${data.seed}-${data.actions.length}-actions.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---- replays -----------------------------------------------------------------------------------------------

function enterReplay(data) {
  let timeline;
  try {
    timeline = replayTimeline(data);
  } catch (e) {
    toast(`Cannot open this replay: ${e.message}`);
    return;
  }
  app.token++;
  stopReplayPlay();
  const lines = timeline.events.map((ev, i) => describeEvents(ev, timeline.states[i], timeline.states[i + 1]));
  Object.assign(app, {
    mode: 'replay', humans: [false, false], players: data.players ?? ['?', '?'], actions: data.actions.slice(),
    selected: null, raiseMode: false, undo: [], busy: false, thinking: false, curtain: false, moving: null, flashes: [],
  });
  app.replay = { data, states: timeline.states, lines, index: 0, viewer: 'all', timer: 0 };
  $('curtain').hidden = true;
  $('replay-bar').hidden = false;
  $('rp-slider').max = String(timeline.states.length - 1);
  $('rp-view').value = 'all';
  replayGo(0);
}

function replayGo(i) {
  const r = app.replay;
  if (!r) return;
  r.index = Math.max(0, Math.min(r.states.length - 1, i));
  app.state = r.states[r.index];
  app.log = [{ text: `Replay of map ${r.data.seed}: ${r.data.players?.join(' vs ') ?? ''}`, to: 'all', side: null }, ...r.lines.slice(0, r.index).flat()];
  render();
}

function updateReplayBar() {
  const r = app.replay;
  $('rp-slider').value = String(r.index);
  $('rp-label').textContent = `Action ${r.index} of ${r.states.length - 1}, round ${app.state.round}`;
  $('rp-play').textContent = r.timer ? 'Pause' : 'Play';
}

function stopReplayPlay() {
  if (app.replay?.timer) clearInterval(app.replay.timer);
  if (app.replay) app.replay.timer = 0;
}

function toggleReplayPlay() {
  const r = app.replay;
  if (!r) return;
  if (r.timer) stopReplayPlay();
  else {
    if (r.index >= r.states.length - 1) replayGo(0);
    r.timer = setInterval(() => {
      if (r.index >= r.states.length - 1) stopReplayPlay();
      else replayGo(r.index + 1);
      render();
    }, Math.max(30, 220 * SPEED));
  }
  render();
}

// ---- wiring ------------------------------------------------------------------------------------------------

canvas.addEventListener('pointermove', (e) => {
  const c = renderer.pick(e.clientX, e.clientY);
  if (c !== app.hover) {
    app.hover = c;
    render();
  }
});
canvas.addEventListener('pointerleave', () => {
  app.hover = -1;
  render();
});
canvas.addEventListener('click', (e) => onCellClick(renderer.pick(e.clientX, e.clientY)));
window.addEventListener('resize', render);

document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (app.curtain) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      hideCurtain();
    }
    return;
  }
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') {
    e.preventDefault();
    undo();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (app.mode === 'replay' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    e.preventDefault();
    replayGo(app.replay.index + (e.key === 'ArrowRight' ? 1 : -1));
    return;
  }
  if (k === 'e') act({ type: 'end' });
  else if (k === 'u') undo();
  else if (k === 'n') nextUnit();
  else if (k === 'r') toggleRaise();
  else if (k === 't') toggleFlood();
  else if (e.key === 'Escape') {
    app.selected = null;
    app.raiseMode = false;
    render();
  } else return;
  e.preventDefault();
});

$('btn-new').addEventListener('click', openNew);
$('btn-end').addEventListener('click', () => act({ type: 'end' }));
$('btn-undo').addEventListener('click', undo);
$('btn-next').addEventListener('click', nextUnit);
$('btn-raise').addEventListener('click', toggleRaise);
$('btn-flood').addEventListener('click', toggleFlood);
$('curtain-go').addEventListener('click', hideCurtain);

$('new-random').addEventListener('click', () => {
  $('new-seed').value = String(randomSeed());
});
$('new-cancel').setAttribute('formnovalidate', '');
$('dlg-new').addEventListener('close', () => {
  if ($('dlg-new').returnValue !== 'start') return;
  const seed = Number($('new-seed').value);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return toast('The seed must be a whole number from 0 to 4294967295.');
  startGame(seed, $('new-mode').value);
});
$('new-replay').addEventListener('change', async () => {
  const file = $('new-replay').files[0];
  if (!file) return;
  $('dlg-new').close('replay');
  try {
    enterReplay(JSON.parse(await file.text()));
  } catch (e) {
    toast(`Cannot read this file: ${e.message}`);
  }
});

$('over-replay').addEventListener('click', () => {
  $('dlg-over').close();
  enterReplay(makeReplay(app.state, app.players, app.actions));
});
$('over-save').addEventListener('click', saveReplay);
$('over-new').addEventListener('click', () => {
  $('dlg-over').close();
  openNew();
});

$('rp-first').addEventListener('click', () => replayGo(0));
$('rp-prev').addEventListener('click', () => replayGo(app.replay.index - 1));
$('rp-next').addEventListener('click', () => replayGo(app.replay.index + 1));
$('rp-last').addEventListener('click', () => replayGo(app.replay.states.length - 1));
$('rp-play').addEventListener('click', toggleReplayPlay);
$('rp-slider').addEventListener('input', () => replayGo(Number($('rp-slider').value)));
$('rp-view').addEventListener('change', () => {
  const v = $('rp-view').value;
  app.replay.viewer = v === 'all' ? 'all' : Number(v);
  render();
});

// Read-only handle for the browser tests.
window.tidebreak = {
  app,
  get state() {
    return app.state;
  },
  cellCenter: (cell) => renderer.cellCenter(cell),
  destinations(unitId) {
    const view = observe(app.state, app.state.turn);
    const u = unitById(view, unitId);
    return u && !u.moved ? reachable(view, u).destinations : [];
  },
};

const startMode = params.get('mode');
const startSeed = Number(params.get('seed'));
if (['ai0', 'ai1', 'hotseat', 'watch'].includes(startMode) && Number.isInteger(startSeed) && startSeed >= 0) startGame(startSeed, startMode);
else {
  render();
  openNew();
}
document.body.dataset.ready = '1';
