// A player that picks a random legal action (ending its turn one time in ten). Seeded, so matches repeat exactly.
// Useful as the floor every real AI must beat, and for shaking out rule bugs.

import { legalActions } from '../game.js';
import { mulberry32 } from '../rng.js';

export function createRandom(seed = 1) {
  const rnd = mulberry32(seed);
  return {
    name: 'random',
    choose(view) {
      const acts = legalActions(view).filter((a) => a.type !== 'end');
      if (!acts.length || rnd() < 0.1) return { type: 'end' };
      return acts[Math.floor(rnd() * acts.length)];
    },
  };
}
