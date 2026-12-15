import assert from 'node:assert/strict';
import { request } from 'node:http';
import { after, before, test } from 'node:test';
import { createGameServer } from '../src/node/server.js';

let server;
let base;

before(async () => {
  server = createGameServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

// Raw request, so paths like /web/../x are sent exactly as written.
function get(path, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = request(`${base}${path}`, { method }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('serves the game page with a strict content security policy', async () => {
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /text\/html/);
  assert.match(r.headers['content-security-policy'], /script-src 'self'/);
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.match(r.body, /<canvas id="board"/);
});

test('serves the web files and the shared game modules', async () => {
  for (const path of ['/web/main.js', '/web/style.css', '/web/ai-worker.js', '/src/game.js', '/src/ai/greedy.js']) {
    const r = await get(path);
    assert.equal(r.status, 200, path);
  }
  assert.match((await get('/src/game.js')).headers['content-type'], /text\/javascript/);
});

test('refuses server code, other files and path tricks', async () => {
  for (const path of ['/src/node/server.js', '/package.json', '/web/../package.json', '/web/%2e%2e/package.json', '/web/missing.js', '/web/', '/test/rules.test.js', '/web/%00.js']) {
    assert.equal((await get(path)).status, 404, path);
  }
  assert.equal((await get('/web/%E0%A4%A.js')).status, 400);
  assert.equal((await get('/', 'POST')).status, 405);
});
