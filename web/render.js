// Canvas 2D board renderer. No GPU features: plain paths and fills, redrawn whole on each change.

import { boardOf, isWater, tideLevel } from '../src/game.js';
import { UNITS } from '../src/units.js';

export const SIDE_COLORS = ['#14a090', '#e2771d'];
const C = {
  bg: '#0f1720',
  sea: '#1b4a73',
  shallow: '#3a7fae',
  land: [null, '#e4d29f', '#b8cd8a', '#87a865'],
  edge: 'rgba(15, 23, 32, 0.45)',
  tree: '#2d5a33',
  fog: 'rgba(10, 15, 24, 0.52)',
  reach: 'rgba(255, 255, 255, 0.34)',
  path: 'rgba(255, 255, 255, 0.95)',
  select: '#ffe14d',
  target: '#ff4040',
  raise: '#ffd34d',
  hover: 'rgba(255, 255, 255, 0.9)',
  floodNext: 'rgba(30, 90, 170, 0.8)',
  neutral: '#9aa3ad',
};
const SQRT3 = Math.sqrt(3);

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let layout = null;

  function fit(state) {
    const b = boardOf(state);
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < b.n; i++) {
      const { x, y } = b.center(i);
      x0 = Math.min(x0, x - SQRT3 / 2);
      x1 = Math.max(x1, x + SQRT3 / 2);
      y0 = Math.min(y0, y - 1);
      y1 = Math.max(y1, y + 1);
    }
    const pad = 16;
    const size = Math.max(4, Math.min((w - 2 * pad) / (x1 - x0), (h - 2 * pad) / (y1 - y0)));
    layout = { b, dpr, w, h, size, ox: w / 2 - (size * (x0 + x1)) / 2, oy: h / 2 - (size * (y0 + y1)) / 2 };
    return layout;
  }

  const px = (pt) => ({ x: layout.ox + pt.x * layout.size, y: layout.oy + pt.y * layout.size });

  function hexPath(cx, cy, s) {
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI / 180) * (60 * k - 30);
      const x = cx + s * Math.cos(a);
      const y = cy + s * Math.sin(a);
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function draw(scene) {
    const { state } = scene;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!state) return;
    const L = fit(state);
    ctx.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
    const { b, size } = L;
    const level = tideLevel(state.round);
    const next = tideLevel(state.round + 1);
    const beaconAt = new Map(state.beacons.map((bc) => [bc.cell, bc]));

    for (let i = 0; i < b.n; i++) {
      const p = px(b.center(i));
      hexPath(p.x, p.y, size * 0.98);
      const e = state.elev[i];
      ctx.fillStyle = e === 0 ? C.sea : isWater(state, i, level) ? C.shallow : C.land[e];
      ctx.fill();
      ctx.strokeStyle = C.edge;
      ctx.lineWidth = 1;
      ctx.stroke();
      if (state.forest[i]) drawTrees(p.x, p.y, size);
      if (e > 0 && !isWater(state, i, level)) {
        // small height marks so heights stay readable without colour
        ctx.fillStyle = 'rgba(20, 30, 20, 0.45)';
        for (let k = 0; k < e; k++) ctx.fillRect(p.x - size * 0.55 + k * size * 0.14, p.y + size * 0.55, size * 0.09, size * 0.09);
      }
      if (scene.floodPreview && !isWater(state, i, level) && isWater(state, i, next)) hatch(p.x, p.y, size);
      const bc = beaconAt.get(i);
      if (bc) drawBeacon(p.x, p.y, size, bc.owner);
    }

    if (scene.visible) {
      for (let i = 0; i < b.n; i++) {
        if (scene.visible[i]) continue;
        const p = px(b.center(i));
        hexPath(p.x, p.y, size);
        ctx.fillStyle = C.fog;
        ctx.fill();
      }
    }

    if (scene.reach) {
      for (const c of scene.reach) {
        const p = px(b.center(c));
        hexPath(p.x, p.y, size * 0.9);
        ctx.fillStyle = C.reach;
        ctx.fill();
      }
    }
    if (scene.raise) {
      for (const c of scene.raise) {
        const p = px(b.center(c));
        hexPath(p.x, p.y, size * 0.8);
        ctx.strokeStyle = C.raise;
        ctx.lineWidth = 3;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    if (scene.path && scene.path.length > 1) {
      ctx.beginPath();
      scene.path.forEach((c, k) => {
        const p = px(b.center(c));
        if (k === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.strokeStyle = C.path;
      ctx.lineWidth = Math.max(2, size * 0.12);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    for (const u of state.units) {
      let centre = b.center(u.cell);
      if (scene.moving && scene.moving.unit === u.id) centre = scene.moving.at;
      const p = px(centre);
      const isSel = scene.selected === u.id;
      const isTarget = scene.targets && scene.targets.has(u.id);
      drawUnit(p.x, p.y, size, u, state, { isSel, isTarget, dim: u.acted && u.owner === state.turn });
    }

    if (scene.hover >= 0 && scene.hover < b.n) {
      const p = px(b.center(scene.hover));
      hexPath(p.x, p.y, size * 0.96);
      ctx.strokeStyle = C.hover;
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    for (const f of scene.flashes ?? []) {
      const p = px(b.center(f.cell));
      ctx.globalAlpha = Math.max(0, 1 - f.age);
      ctx.fillStyle = f.color;
      ctx.font = `bold ${Math.round(size * 0.7)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.lineWidth = 3;
      ctx.strokeText(f.text, p.x, p.y - size * (0.7 + 0.6 * f.age));
      ctx.fillText(f.text, p.x, p.y - size * (0.7 + 0.6 * f.age));
      ctx.globalAlpha = 1;
    }
  }

  function drawTrees(x, y, s) {
    ctx.fillStyle = C.tree;
    for (const [dx, dy] of [[-0.32, 0.12], [0.3, 0.1], [0, -0.3]]) {
      ctx.beginPath();
      ctx.moveTo(x + dx * s, y + (dy - 0.24) * s);
      ctx.lineTo(x + (dx + 0.17) * s, y + (dy + 0.12) * s);
      ctx.lineTo(x + (dx - 0.17) * s, y + (dy + 0.12) * s);
      ctx.closePath();
      ctx.fill();
    }
  }

  function hatch(x, y, s) {
    ctx.save();
    hexPath(x, y, s * 0.96);
    ctx.clip();
    ctx.strokeStyle = C.floodNext;
    ctx.lineWidth = 2;
    for (let k = -3; k <= 3; k++) {
      ctx.beginPath();
      ctx.moveTo(x - s + k * s * 0.35, y + s);
      ctx.lineTo(x + s + k * s * 0.35, y - s);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawBeacon(x, y, s, owner) {
    const color = owner >= 0 ? SIDE_COLORS[owner] : C.neutral;
    ctx.beginPath();
    ctx.arc(x, y, s * 0.78, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, s * 0.13);
    ctx.stroke();
    ctx.fillStyle = '#3b3f45';
    ctx.fillRect(x - s * 0.12, y - s * 0.35, s * 0.24, s * 0.6);
    ctx.beginPath();
    ctx.arc(x, y - s * 0.42, s * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function drawUnit(x, y, s, u, state, { isSel, isTarget, dim }) {
    const r = s * 0.56;
    ctx.globalAlpha = dim ? 0.6 : 1;
    if (!UNITS[u.type].swims && isWater(state, u.cell)) {
      ctx.beginPath();
      ctx.arc(x, y, r + s * 0.14, 0, Math.PI * 2);
      ctx.strokeStyle = '#bfe3ff';
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = SIDE_COLORS[u.owner];
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.round(s * 0.6)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(UNITS[u.type].glyph, x, y + 1);
    const frac = Math.max(0, u.hp / UNITS[u.type].hp);
    const bw = s * 1.1;
    const bh = Math.max(3, s * 0.13);
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(x - bw / 2, y + r + 2, bw, bh);
    ctx.fillStyle = frac > 0.6 ? '#5cd65c' : frac > 0.3 ? '#f0c419' : '#ff5a4f';
    ctx.fillRect(x - bw / 2, y + r + 2, bw * frac, bh);
    ctx.globalAlpha = 1;
    if (isSel || isTarget) {
      ctx.beginPath();
      ctx.arc(x, y, r + 4, 0, Math.PI * 2);
      ctx.strokeStyle = isSel ? C.select : C.target;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
  }

  return {
    draw,
    // The cell under a mouse position, or -1.
    pick(clientX, clientY) {
      if (!layout) return -1;
      const rect = canvas.getBoundingClientRect();
      return layout.b.pick((clientX - rect.left - layout.ox) / layout.size, (clientY - rect.top - layout.oy) / layout.size);
    },
    // Where a cell's centre is on screen (for tests and tooltips).
    cellCenter(cell) {
      if (!layout) return null;
      const rect = canvas.getBoundingClientRect();
      const p = px(layout.b.center(cell));
      return { x: rect.left + p.x, y: rect.top + p.y };
    },
  };
}
