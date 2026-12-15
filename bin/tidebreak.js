#!/usr/bin/env node
// Tidebreak command line: serve the web game, run AI matches, print maps, check replays.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { AI_NAMES } from '../src/ai/index.js';
import { boardOf, describeWinner, newGame } from '../src/game.js';
import { playMatch, verifyReplay } from '../src/match.js';
import { createGameServer } from '../src/node/server.js';

const HELP = `Tidebreak: a turn-based hex tactics game on a tidal coast.

Usage:
  tidebreak serve [--port 8080] [--host 127.0.0.1]   play in the browser
  tidebreak match [--a greedy] [--b random] [--games 100] [--seed 1] [--save DIR] [--json]
                                                    AI against AI, sides swapped every other game
  tidebreak map [--seed 1]                          print a map
  tidebreak replay FILE                             replay a saved game and check it ends the same way

AIs: ${AI_NAMES.join(', ')}`;

const [command, ...rest] = process.argv.slice(2);
try {
  if (command === 'serve') serve(rest);
  else if (command === 'match') match(rest);
  else if (command === 'map') map(rest);
  else if (command === 'replay') replay(rest);
  else {
    console.log(HELP);
    if (command && command !== 'help' && command !== '--help') process.exitCode = 2;
  }
} catch (e) {
  console.error(`tidebreak: ${e.message}`);
  process.exitCode = 1;
}

function serve(args) {
  const { values } = parseArgs({ args, options: { port: { type: 'string', default: '8080' }, host: { type: 'string', default: '127.0.0.1' } } });
  const server = createGameServer();
  server.listen(Number(values.port), values.host, () => {
    const { port } = server.address();
    console.log(`Tidebreak is running at http://${values.host}:${port}/  (Ctrl+C to stop)`);
  });
}

function match(args) {
  const { values } = parseArgs({
    args,
    options: {
      a: { type: 'string', default: 'greedy' },
      b: { type: 'string', default: 'random' },
      games: { type: 'string', default: '100' },
      seed: { type: 'string', default: '1' },
      save: { type: 'string' },
      json: { type: 'boolean', default: false },
    },
  });
  const games = Number(values.games);
  const first = Number(values.seed);
  if (!Number.isInteger(games) || games < 1) throw new Error('--games must be a positive whole number');
  if (values.save) mkdirSync(values.save, { recursive: true });
  const names = [values.a, values.b];
  const wins = [0, 0];
  let draws = 0;
  const reasons = {};
  const rounds = [];
  const think = [[], []];
  const firstMoverWins = [0, 0];
  for (let g = 0; g < games; g++) {
    const seed = first + g;
    const swap = g % 2 === 1; // b plays Teal (moves first) in odd games
    const players = swap ? [names[1], names[0]] : [names[0], names[1]];
    const { state, replay: rep, thinkMs } = playMatch({ seed, players });
    const aiOf = (side) => (swap ? 1 - side : side);
    if (state.winner === 'draw') draws++;
    else {
      wins[aiOf(state.winner)]++;
      firstMoverWins[state.winner]++;
    }
    reasons[state.reason] = (reasons[state.reason] ?? 0) + 1;
    rounds.push(state.round);
    for (const side of [0, 1]) think[aiOf(side)].push(...thinkMs[side]);
    if (values.save) writeFileSync(join(values.save, `match-${seed}.json`), `${JSON.stringify(rep)}\n`);
  }
  const summary = {
    games,
    seeds: `${first}-${first + games - 1}`,
    ai: names,
    wins,
    draws,
    reasons,
    tealWins: firstMoverWins[0],
    orangeWins: firstMoverWins[1],
    rounds: stats(rounds),
    thinkMs: think.map((t) => stats(t)),
  };
  if (values.json) return console.log(JSON.stringify(summary, null, 2));
  console.log(`${games} games, seeds ${summary.seeds}, sides swapped every other game`);
  console.log(`  ${names[0]} (a): ${wins[0]} wins   ${names[1]} (b): ${wins[1]} wins   draws: ${draws}`);
  console.log(`  by side: Teal ${summary.tealWins}, Orange ${summary.orangeWins}   how: ${Object.entries(reasons).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  console.log(`  rounds: median ${summary.rounds.median}, min ${summary.rounds.min}, max ${summary.rounds.max}`);
  summary.thinkMs.forEach((t, i) => {
    console.log(`  ${names[i]} (${'ab'[i]}) per decision: mean ${t.mean.toFixed(2)} ms, p95 ${t.p95.toFixed(2)} ms, max ${t.max.toFixed(2)} ms`);
  });
}

function map(args) {
  const { values } = parseArgs({ args, options: { seed: { type: 'string', default: '1' } } });
  const state = newGame({ seed: Number(values.seed) });
  const b = boardOf(state);
  const beacons = new Set(state.beacons.map((x) => x.cell));
  const starts = new Map(state.units.map((u) => [u.cell, u.owner === 0 ? 't' : 'o']));
  const lines = [];
  for (let row = -b.R; row <= b.R; row++) {
    const chars = [];
    for (let i = 0; i < b.n; i++) {
      if (b.r[i] !== row) continue;
      const col = Math.round((b.q[i] + row / 2 + b.C) * 2);
      const ch = beacons.has(i) ? 'B' : starts.get(i) ?? (state.elev[i] === 0 ? '~' : state.forest[i] ? 'f' : String(state.elev[i]));
      chars[col] = ch;
    }
    lines.push(Array.from(chars, (c) => c ?? ' ').join('').replace(/\s+$/, ''));
  }
  console.log(`seed ${state.seed}: ~ sea, 1 floods at mid tide, 2 floods at high tide, 3 never floods, f forest, B beacon, t/o start`);
  console.log(lines.join('\n'));
}

function replay(args) {
  const { positionals } = parseArgs({ args, allowPositionals: true });
  if (positionals.length !== 1) throw new Error('give one replay file');
  const data = JSON.parse(readFileSync(positionals[0], 'utf8'));
  const r = verifyReplay(data);
  console.log(`${r.actions} actions, seed ${data.seed}: ${describeWinner(r.state) ?? 'game not finished'}`);
  console.log(r.ok ? `hash ${r.hash} matches` : `MISMATCH: replay ends with ${r.hash}, file says ${r.expected}`);
  if (!r.ok) process.exitCode = 1;
}

function stats(xs) {
  if (!xs.length) return { mean: 0, median: 0, p95: 0, min: 0, max: 0 };
  const s = [...xs].sort((a, b) => a - b);
  return {
    mean: s.reduce((a, b) => a + b, 0) / s.length,
    median: s[Math.floor(s.length / 2)],
    p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))],
    min: s[0],
    max: s[s.length - 1],
  };
}
