// Browser tests: the real page in headless Chrome, driven with mouse and keyboard input. Skipped when no Chrome is
// found (set TIDEBREAK_CHROME to its path). Run with: npm run test:ui

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createGameServer } from '../../src/node/server.js';
import { findChrome, launchChrome } from './cdp.js';

const chromePath = typeof WebSocket === 'function' ? findChrome() : null;
const skip = chromePath ? false : 'no Chrome found (set TIDEBREAK_CHROME) or no WebSocket in this Node';

let server;
let base;
let page;

before(async () => {
  if (skip) return;
  server = createGameServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  page = await launchChrome(chromePath);
});

after(async () => {
  if (page) await page.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

async function open(query) {
  await page.goto(`${base}/?${query}`);
  await page.waitFor("document.body.dataset.ready === '1'");
}

const center = (cell) => page.evaluate(`window.tidebreak.cellCenter(${cell})`);
// The page redraws on the next animation frame; wait for two so panels and buttons are up to date.
const settle = () => page.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');

test('a game against the AI: select, move, undo, end the turn, the AI answers', { skip }, async () => {
  await open('mode=ai0&seed=7&speed=0');
  await page.waitFor("document.body.dataset.busy === '0' && document.body.dataset.turn === '0'");
  await settle();
  assert.match(await page.evaluate("document.getElementById('status').textContent"), /Round 1/);
  assert.ok(await page.evaluate("document.getElementById('board').width > 300"));

  const striker = await page.evaluate("window.tidebreak.state.units.find((u) => u.owner === 0 && u.type === 'striker')");
  let p = await center(striker.cell);
  await page.click(p.x, p.y);
  await settle();
  assert.equal(await page.evaluate('window.tidebreak.app.selected'), striker.id);
  assert.match(await page.evaluate("document.getElementById('unit').textContent"), /Striker/);

  const dests = await page.evaluate(`window.tidebreak.destinations(${striker.id})`);
  assert.ok(dests.length > 5);
  const to = dests[dests.length - 1];
  p = await center(to);
  await page.move(p.x, p.y);
  await settle();
  assert.match(await page.evaluate("document.getElementById('cell').textContent"), /Move here/);
  await page.click(p.x, p.y);
  await page.waitFor(`window.tidebreak.state.units.find((u) => u.id === ${striker.id}).cell === ${to}`);
  await settle();
  assert.equal(await page.evaluate("document.getElementById('btn-undo').disabled"), false);

  await page.key('u');
  await page.waitFor(`window.tidebreak.state.units.find((u) => u.id === ${striker.id}).cell === ${striker.cell}`);
  assert.equal(await page.evaluate(`window.tidebreak.state.units.find((u) => u.id === ${striker.id}).moved`), false);

  await page.key('e');
  await page.waitFor("document.body.dataset.round === '2' && document.body.dataset.turn === '0' && document.body.dataset.busy === '0'");
  await settle();
  const log = await page.evaluate("document.getElementById('log').textContent");
  assert.match(log, /Teal ends the turn/);
  assert.match(log, /Orange ends the turn/);
  assert.doesNotMatch(log, /Orange \w+ moves/, 'hidden AI moves are not shown to the player');
  assert.deepEqual(page.errors, []);
});

test('hovering an enemy shows the attack forecast; clicking attacks', { skip }, async () => {
  await open('mode=ai0&seed=7&speed=0');
  await page.waitFor("document.body.dataset.busy === '0'");
  // Put an Orange warden next to the Teal striker, then redraw.
  const setup = await page.evaluate(`(async () => {
    const g = await import('/src/game.js');
    const s = window.tidebreak.app.state;
    const b = g.boardOf(s);
    const st = s.units.find((u) => u.owner === 0 && u.type === 'striker');
    const wa = s.units.find((u) => u.owner === 1 && u.type === 'warden');
    wa.cell = b.neighborsOf(st.cell).find((c) => s.elev[c] >= 2 && !g.unitAt(s, c));
    window.dispatchEvent(new Event('resize'));
    const f = g.forecast(s, st, st.cell, wa);
    return { striker: st.id, warden: wa.id, cell: wa.cell, f };
  })()`);
  const { f } = setup;
  assert.ok(f.counter > 0 && !f.kills);
  await page.waitFor('window.tidebreak.cellCenter(0) !== null');
  let p = await center(await page.evaluate(`window.tidebreak.state.units.find((u) => u.id === ${setup.striker}).cell`));
  await page.click(p.x, p.y);
  p = await center(setup.cell);
  await page.move(p.x, p.y);
  const forecastText = await page.waitFor("document.querySelector('#cell .forecast')?.textContent");
  assert.ok(forecastText.includes(`Striker deals ${f.dealt}, Warden 10 -> ${f.targetHp}. It strikes back for ${f.counter}`), forecastText);
  await page.click(p.x, p.y);
  await page.waitFor(`window.tidebreak.state.units.find((u) => u.id === ${setup.warden}).hp === ${f.targetHp}`);
  await settle();
  assert.equal(await page.evaluate(`window.tidebreak.state.units.find((u) => u.id === ${setup.striker}).hp`), f.attackerHp);
  await page.waitFor(`document.getElementById('log').textContent.includes('Teal Striker hits Orange Warden for ${f.dealt}')`);
  assert.equal(await page.evaluate("document.getElementById('btn-undo').disabled"), true, 'attacks cannot be undone');
  assert.deepEqual(page.errors, []);
});

test('two players on one computer: a curtain hides the board between turns', { skip }, async () => {
  await open('mode=hotseat&seed=3&speed=0');
  await page.key('e');
  await page.waitFor("!document.getElementById('curtain').hidden");
  assert.match(await page.evaluate("document.getElementById('curtain-text').textContent"), /Orange's turn/);
  await page.key('Enter');
  await page.waitFor("document.getElementById('curtain').hidden");
  assert.equal(await page.evaluate('window.tidebreak.state.turn'), 1);
  assert.deepEqual(page.errors, []);
});

test('watching the AI play itself to the end, then stepping through the replay', { skip }, async () => {
  await open('mode=watch&seed=5&speed=0');
  await page.waitFor("document.getElementById('dlg-over').open", 90000);
  const result = await page.evaluate("document.getElementById('over-text').textContent");
  assert.match(result, /wins|Draw/);
  const total = await page.evaluate('window.tidebreak.app.actions.length');
  await page.clickSelector('#over-replay');
  await page.waitFor("!document.getElementById('replay-bar').hidden");
  assert.equal(await page.evaluate('window.tidebreak.app.replay.states.length'), total + 1);
  await page.key('ArrowRight');
  await page.key('ArrowRight');
  await page.waitFor(`document.getElementById('rp-label').textContent.startsWith('Action 2 of ${total},')`);
  await page.clickSelector('#rp-last');
  await page.waitFor('window.tidebreak.state.winner !== null');
  assert.deepEqual(page.errors, []);
});

test('first visit opens the new game dialog, and Start begins a game', { skip }, async () => {
  await page.goto(`${base}/?speed=0`);
  await page.waitFor("document.getElementById('dlg-new').open");
  await page.clickSelector('#new-start');
  await page.waitFor("window.tidebreak.state !== null && document.body.dataset.mode === 'ai'");
  assert.equal(await page.evaluate('window.tidebreak.state.round'), 1);
  assert.deepEqual(page.errors, []);
});
