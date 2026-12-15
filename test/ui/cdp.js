// A tiny Chrome DevTools Protocol client for the browser tests: no packages, just Node 22's fetch and WebSocket.
// It starts a headless Chrome, opens one page, and drives it with real mouse and keyboard input.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export function findChrome() {
  const fromEnv = process.env.TIDEBREAK_CHROME || process.env.CHROME_PATH;
  if (fromEnv) return existsSync(fromEnv) ? fromEnv : null;
  const list = [];
  if (process.platform === 'win32') {
    for (const base of [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA, 'C:\\Program Files', 'D:\\Program Files']) {
      if (base) list.push(join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
  } else if (process.platform === 'darwin') {
    list.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium');
  } else {
    list.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium');
    const pw = process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), '.cache', 'ms-playwright');
    try {
      for (const d of readdirSync(pw).filter((n) => n.startsWith('chromium')).sort().reverse()) {
        list.push(join(pw, d, 'chrome-linux', 'chrome'), join(pw, d, 'chrome-linux64', 'chrome'));
      }
    } catch {
      // no Playwright browsers
    }
  }
  return list.find((p) => existsSync(p)) ?? null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launchChrome(chromePath, { width = 1400, height = 900 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tidebreak-chrome-'));
  const args = [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--disable-sync',
    '--mute-audio', `--window-size=${width},${height}`, 'about:blank',
  ];
  if (process.platform === 'linux' && process.getuid?.() === 0) args.unshift('--no-sandbox');
  const proc = spawn(chromePath, args, { stdio: 'ignore' });
  const portFile = join(dir, 'DevToolsActivePort');
  const deadline = Date.now() + 30000;
  let port = 0;
  while (!port) {
    if (Date.now() > deadline) throw new Error('Chrome did not start');
    if (existsSync(portFile)) port = Number(readFileSync(portFile, 'utf8').split('\n')[0]) || 0;
    if (!port) await sleep(50);
  }
  let page = null;
  while (!page) {
    if (Date.now() > deadline) throw new Error('Chrome has no page');
    try {
      page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
    } catch {
      // not listening yet
    }
    if (!page) await sleep(50);
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('cannot connect to Chrome'));
  });
  let nextId = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${msg.error.message} ${msg.error.data ?? ''}`));
      else p.resolve(msg.result);
    } else for (const fn of listeners) fn(msg);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  const errors = [];
  listeners.push((msg) => {
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      errors.push(d.exception?.description ?? d.text);
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
    } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      errors.push(`${msg.params.entry.text} ${msg.params.entry.url ?? ''}`);
    }
  });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`in page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };

  return {
    errors,
    send,
    evaluate,
    async goto(url) {
      errors.length = 0;
      const loaded = new Promise((resolve) => {
        const fn = (msg) => {
          if (msg.method === 'Page.loadEventFired') {
            listeners.splice(listeners.indexOf(fn), 1);
            resolve();
          }
        };
        listeners.push(fn);
      });
      await send('Page.navigate', { url });
      await loaded;
    },
    async waitFor(expression, timeout = 20000) {
      const end = Date.now() + timeout;
      for (;;) {
        const v = await evaluate(expression);
        if (v) return v;
        if (Date.now() > end) throw new Error(`timed out waiting for: ${expression}`);
        await sleep(40);
      }
    },
    async move(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    },
    async click(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    },
    async clickSelector(selector) {
      const box = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await this.click(box.x, box.y);
    },
    async key(key) {
      const named = { Enter: 13, Escape: 27, ArrowLeft: 37, ArrowRight: 39 };
      const code = named[key] ? key : `Key${key.toUpperCase()}`;
      const vk = named[key] ?? key.toUpperCase().charCodeAt(0);
      const text = named[key] ? (key === 'Enter' ? '\r' : undefined) : key;
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, text });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
    },
    async close() {
      try {
        ws.close();
      } catch {
        // already closed
      }
      proc.kill();
      await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(3000)]);
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch {
        // Chrome may still hold a file on Windows; the temp folder is harmless
      }
    },
  };
}
