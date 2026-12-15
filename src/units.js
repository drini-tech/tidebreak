// The five unit types. Range is min..max in hexes; sight is how far the unit sees (one more from high ground).

export const UNITS = Object.freeze({
  warden: Object.freeze({
    name: 'Warden', glyph: 'W', hp: 10, move: 3, atk: 4, min: 1, max: 1, def: 2, sight: 3, value: 10,
    note: 'Heavy guard. Strikes back at full strength.',
  }),
  striker: Object.freeze({
    name: 'Striker', glyph: 'K', hp: 7, move: 5, atk: 4, min: 1, max: 1, def: 1, sight: 3, value: 8,
    note: 'Fast raider.',
  }),
  slinger: Object.freeze({
    name: 'Slinger', glyph: 'S', hp: 6, move: 3, atk: 3, min: 2, max: 3, def: 0, sight: 4, value: 7,
    note: 'Hits at range 2-3 along a clear line. Cannot strike back up close.',
  }),
  diver: Object.freeze({
    name: 'Diver', glyph: 'D', hp: 7, move: 4, atk: 3, min: 1, max: 1, def: 1, sight: 3, value: 7, swims: true,
    note: 'Crosses water and sea at normal cost, fights from water, never chilled.',
  }),
  sapper: Object.freeze({
    name: 'Sapper', glyph: 'P', hp: 6, move: 3, atk: 2, min: 1, max: 1, def: 1, sight: 3, value: 6, raises: true,
    note: 'Can raise a neighbouring cell by one level instead of attacking.',
  }),
});

// Each side's squad, in the order units are placed on the start cells.
export const SQUAD = Object.freeze(['warden', 'striker', 'slinger', 'slinger', 'diver', 'sapper']);
