// AI players by name. Every AI is an object with choose(view) -> action, where view = observe(state, side).

import { createGreedy } from './greedy.js';
import { createRandom } from './random.js';

export const AI_NAMES = Object.freeze(['greedy', 'random']);

export function createAI(name, seed = 1) {
  if (name === 'greedy') return createGreedy();
  if (name === 'random') return createRandom(seed);
  throw new Error(`unknown AI "${name}" (have: ${AI_NAMES.join(', ')})`);
}
