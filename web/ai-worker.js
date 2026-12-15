// Runs AI players off the main thread so the board stays responsive while they think.
// Message in: { id, name, seed, view }. Message out: { id, action } or { id, error }.

import { createAI } from '../src/ai/index.js';

const players = new Map();

self.onmessage = (event) => {
  const { id, name, seed, view } = event.data;
  try {
    const key = `${name}:${seed}`;
    if (!players.has(key)) players.set(key, createAI(name, seed));
    self.postMessage({ id, action: players.get(key).choose(view) });
  } catch (err) {
    self.postMessage({ id, error: err.message });
  }
};
