// Headless matches between two AIs, and replay files.
//
// A replay is { format: "tidebreak-replay/1", seed, R, C, players, actions, result: { winner, reason, rounds,
// score, hash } }. The game is fully determined by the seed and the actions, so replaying the actions must end in
// the same state; the hash proves it.

import { createAI } from './ai/index.js';
import { applyAction, newGame, observe, stateHash } from './game.js';
import { mixSeed } from './rng.js';

export const REPLAY_FORMAT = 'tidebreak-replay/1';

export function playMatch({ seed = 1, players = ['greedy', 'greedy'], maxActions = 20000 } = {}) {
  const ais = players.map((name, side) => createAI(name, mixSeed(seed, side + 1)));
  let state = newGame({ seed });
  const actions = [];
  const thinkMs = [[], []];
  while (state.winner === null) {
    const side = state.turn;
    const view = observe(state, side);
    const t0 = performance.now();
    const action = ais[side].choose(view);
    thinkMs[side].push(performance.now() - t0);
    state = applyAction(state, action).state;
    actions.push(action);
    if (actions.length > maxActions) throw new Error(`match ${seed} did not finish in ${maxActions} actions`);
  }
  return { state, replay: makeReplay(state, players, actions), thinkMs };
}

export function makeReplay(state, players, actions) {
  return {
    format: REPLAY_FORMAT,
    seed: state.seed,
    R: state.R,
    C: state.C,
    players: [...players],
    actions: actions.map((a) => ({ ...a })),
    result: { winner: state.winner, reason: state.reason, rounds: state.round, score: [...state.score], hash: stateHash(state) },
  };
}

// Every state of a replay, from the start to after the last action, and the events of each action.
export function replayTimeline(replay) {
  if (replay?.format !== REPLAY_FORMAT) throw new Error(`not a ${REPLAY_FORMAT} file`);
  if (!Array.isArray(replay.actions)) throw new Error('replay has no actions list');
  let state = newGame({ seed: replay.seed, R: replay.R, C: replay.C });
  const states = [state];
  const events = [];
  replay.actions.forEach((a, i) => {
    let res;
    try {
      res = applyAction(state, a);
    } catch (e) {
      throw new Error(`action ${i + 1} (${JSON.stringify(a)}): ${e.message}`);
    }
    state = res.state;
    states.push(state);
    events.push(res.events);
  });
  return { states, events };
}

export function replayStates(replay) {
  return replayTimeline(replay).states;
}

export function verifyReplay(replay) {
  const states = replayStates(replay);
  const last = states[states.length - 1];
  const hash = stateHash(last);
  return { ok: hash === replay.result?.hash, hash, expected: replay.result?.hash, state: last, actions: replay.actions.length };
}
