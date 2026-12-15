# Tidebreak

A turn-based tactics game on a tidal coast, played in the browser against an AI or another person.

Two small squads fight over three beacons on a hex map. The tide rises and falls on a schedule both players can see:
low ground floods, units get cut off, and a good plan looks two or three rounds ahead. Fog of war hides the other
squad. Everything runs locally: a Canvas 2D board in the browser, the same rules and AI in Node for headless
AI-vs-AI matches, no dependencies and no network.

## Quick start

Needs Node 22 or newer. There is nothing to install.

```sh
npm test                          # 40 tests, about 6 seconds
node bin/tidebreak.js serve       # then open http://127.0.0.1:8080/
npm run test:ui                   # 5 browser tests in headless Chrome, about 10 seconds
```

The browser tests drive a real Chrome through the DevTools protocol with Node's own `fetch` and `WebSocket`, so
they also need no packages. They look for Chrome in the usual places (and in Playwright's browser folder); set
`TIDEBREAK_CHROME=/path/to/chrome` to point at another one. Without Chrome they are skipped.

## How to play

- **Turns.** Teal moves first, then Orange; the two turns make a round. On your turn each unit may move once and
  then act once (attack, or raise a cell if it is a sapper). Acting ends that unit's turn. Press End turn when done.
- **Tide.** It follows an 8-round cycle: low, low, mid, mid, high, high, mid, mid. Cells have heights 0 to 3:
  0 is always sea, 1 is under water at mid and high tide, 2 at high tide, 3 never floods. The tide panel shows the
  next 8 rounds, and Flood preview (T) hatches the cells that go under at the next change.
- **Water.** Land units can wade into shallow water (costs 3 moves), cannot act from it, and lose 2 HP at the start
  of each of their turns while standing in it. Nobody but the diver enters the sea.
- **Fog of war.** You see cells next to your units, and cells within sight along a line with no forest in between.
  Units in forest are only seen from next door. High ground adds 1 to sight. Moves are planned on what you can see;
  if a path runs into a hidden enemy, your unit stops in front of it.
- **Fighting.** Damage = attack - defence, 1 less against a unit in forest, 1 more from higher ground, never below 1.
  A unit that survives strikes back when the attacker is in its own range: a warden at full strength, others one
  less. Slingers hit at range 2-3 along a clear line and cannot strike back up close. Hover an enemy with a unit
  selected to see the exact numbers before you commit.
- **Beacons.** End your turn on a beacon to take it; it stays yours until the other side does the same. At the start
  of your turn you score 1 point per beacon you hold. The centre beacon is on high ground; the other two flood at
  high tide.
- **Winning.** First to 20 points, or the last side with units. After round 30 the higher score wins (equal is a
  draw).

| Unit | HP | Move | Attack | Range | Defence | Sight | Special |
|---|---:|---:|---:|---:|---:|---:|---|
| Warden (W) | 10 | 3 | 4 | 1 | 2 | 3 | strikes back at full strength |
| Striker (K) | 7 | 5 | 4 | 1 | 1 | 3 | fast |
| Slinger (S) | 6 | 3 | 3 | 2-3 | 0 | 4 | needs a clear line |
| Diver (D) | 7 | 4 | 3 | 1 | 1 | 3 | swims at normal cost, fights from water |
| Sapper (P) | 6 | 3 | 2 | 1 | 1 | 3 | raises a neighbouring cell by 1 (sea becomes sand) |

Each squad has a warden, a striker, two slingers, a diver and a sapper. Maps come from a seed and are the same for
both sides (a half turn about the centre maps the board onto itself).

**Controls.** Click a unit to select it, click a lit cell to move, click a red-ringed enemy to attack. Keys: N next
unit, E end turn, U or Ctrl+Z undo, R raise, T flood preview, Esc cancel. Undo takes back moves made this turn,
but not attacks, raises, or a move that revealed an enemy. Modes: against the AI on either side, two players on one
computer (a curtain hides the board between turns), or watch the AI play itself. At the end you can save the replay
or step through it, from either side's view or seeing everything.

## Command line

```sh
node bin/tidebreak.js serve --port 8080
node bin/tidebreak.js match --a greedy --b random --games 100 --seed 1   # sides swap every other game
node bin/tidebreak.js match --a greedy --b greedy --games 100 --save replays
node bin/tidebreak.js map --seed 7                                       # a map as text
node bin/tidebreak.js replay replays/match-7.json                        # replay it and check the result
```

## How it is built

| File | What it does |
|---|---|
| `src/board.js` | hex geometry: axial coordinates, distances, lines, the mirror map |
| `src/mapgen.js` | seeded, symmetric coast maps; rejected and retried until both starts and all beacons connect at low tide |
| `src/game.js` | the rules: state, legal actions, `applyAction` (never changes its input), fog (`observe`), state hash |
| `src/ai/greedy.js` | the starter AI |
| `src/ai/random.js` | random legal play, the floor |
| `src/match.js` | headless matches and replays |
| `web/` | the browser game: Canvas 2D renderer, side panel, controller, AI in a Web Worker |
| `bin/tidebreak.js`, `src/node/server.js` | command line and a static server with a strict content security policy |

The modules in `src/` (except `src/node/`) run unchanged in Node, in the page and in the worker. A game state is
plain JSON, so it can be copied, sent to the worker, saved and hashed.

**The AI only sees its own side's view.** Every AI gets `observe(state, side)`: the state with the other side's
units it cannot see removed. A test moves hidden units around and checks that the view and the AI's choice do not
change. The **greedy AI** looks at one unit at a time. It scores every "move here, then maybe attack" plan by
beacons, distance, damage, strike back, threat, cover, height and flooding next round, then plays the best one.
It doesn't plan more than one turn ahead, ignores units it can't see, and never raises cells.

**Replays.** A replay is the seed plus the list of actions, and a hash of the final state. Replaying the actions
must end in the same hash (`tidebreak replay FILE`).

## Measured

`node bin/tidebreak.js match --games 100 --seed 1` on Node 22, sides swapped every other game:

| match | result | how games end | rounds (median, min-max) | per decision |
|---|---|---|---|---|
| greedy vs random | 100-0 | beacons 70, eliminated 30 | 9 (6-11) | 0.21 ms mean, 0.43 ms p95 |
| greedy vs greedy | 48-52; Teal 50, Orange 50 | beacons 50, eliminated 50 | 11 (6-16) | 0.13 ms mean, 0.36 ms p95 |
| random vs random | 49-45, 6 draws | beacons 65, rounds 20, eliminated 15 | 26 (13-30) | 0.09 ms mean |

Moving first gave no measurable edge between equal players in these 100 games.

## Not done yet

- The AI is a one-turn greedy player: no search, no guessing where hidden units are, no use of the sapper or of
  the tide beyond the next round.
- No campaign or map editor; maps come only from seeds.
- Keyboard play needs the mouse to pick cells (there are shortcuts, but no cell cursor yet); screen reader support
  is basic.
- No sound (by design for now) and simple animations: moves and damage numbers only.
- The map and its height changes are public: a sapper's raise is seen by both sides.

## License

MIT, see `LICENSE`.
