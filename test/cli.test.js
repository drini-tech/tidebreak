import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../bin/tidebreak.js', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

test('map prints a map with both squads (6 units each) and three beacons', () => {
  const r = run('map', '--seed', '4');
  assert.equal(r.status, 0, r.stderr);
  const body = r.stdout.split('\n').slice(1).join('\n');
  assert.equal(body.match(/B/g).length, 3);
  assert.equal(body.match(/t/g).length, 6);
  assert.equal(body.match(/o/g).length, 6);
});

test('match plays games, reports results and saves replays that check out', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tidebreak-'));
  try {
    const r = run('match', '--a', 'greedy', '--b', 'random', '--games', '4', '--seed', '20', '--json', '--save', dir);
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.games, 4);
    assert.equal(out.wins[0] + out.wins[1] + out.draws, 4);
    assert.equal(out.tealWins + out.orangeWins + out.draws, 4);
    const files = readdirSync(dir);
    assert.equal(files.length, 4);
    const ok = run('replay', join(dir, files[0]));
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /matches/);

    const data = JSON.parse(readFileSync(join(dir, files[0]), 'utf8'));
    data.result.hash = 'ffffffffffffffff';
    const badFile = join(dir, 'bad.json');
    writeFileSync(badFile, JSON.stringify(data));
    const bad = run('replay', badFile);
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /MISMATCH/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('unknown commands and AIs fail clearly', () => {
  assert.equal(run('fly').status, 2);
  const r = run('match', '--a', 'oracle', '--games', '1');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown AI/);
});
