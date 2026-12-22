// Level growing. Builds random boards, then improves each one by small changes (move a
// chicken, reshape a hatch, drop in a hay bale, freeze or padlock a hatch...), keeping a change
// whenever the solver says the level is still winnable and needs at least as many moves.
//
// Shared by `npm run levels` (scripts/find-levels.ts), which searches for minutes and prints the
// best boards for levels.ts, and by the game's endless mode, which grows one coop at a time in a
// worker in a second or two.

import { parseLevel, startState, step } from "./engine";
import { solve } from "./solver";
import { COLORS, DIRS } from "./types";
import type { Axis, Color, Dir, Feather, GameState, Level, LevelDef } from "./types";

type Shape = string[];
const RECT = { dot: ["x"], wide: ["xx"], tall: ["x", "x"], long: ["xxx"], high: ["x", "x", "x"], square: ["xx", "xx"] } satisfies Record<string, Shape>;
const ELLS: Shape[] = [["x.", "xx"], [".x", "xx"], ["xx", "x."], ["xx", ".x"], ["x.", "x.", "xx"], [".x", ".x", "xx"], ["xx", "x.", "x."], ["xx", ".x", ".x"], ["xxx", "x.."], ["xxx", "..x"], ["x..", "xxx"], ["..x", "xxx"]];
const TEES: Shape[] = [["xxx", ".x."], [".x.", "xxx"], ["x.", "xx", "x."], [".x", "xx", ".x"]];
const PLAIN: Shape[] = [RECT.dot, RECT.wide, RECT.tall, RECT.wide, RECT.tall, RECT.long, RECT.high, RECT.square];
const isRect = (s: Shape) => s.every((r) => !r.includes("."));

export interface Tier {
  name: string;
  w: [number, number];
  h: [number, number];
  colors: [number, number];
  hatches: [number, number];
  shapes: Shape[];
  cap: [number, number];
  bales: [number, number];
  rail: number; // chance a hatch starts railed
  /** Stop improving a board once it needs this many moves. */
  target: number;
  /** Harder pieces this tier must use. */
  odd?: number; // at least this many hatches that are not rectangles
  ice?: boolean; // at least one frozen hatch
  lock?: boolean; // a key and at least one padlocked hatch
  eggs?: number; // share of chickens still in their eggs
  crack?: [number, number]; // how many cracked boards
  wild?: number; // share of chickens that are white
  link?: boolean; // one chained pair of hatches
  paint?: [number, number]; // how many paint puddles
  gate?: boolean; // a pressure plate and some gate squares
  arrows?: [number, number]; // how many one-way squares
  slick?: [number, number]; // how many squares of slippery floor
  crates?: [number, number]; // how many crates
  turns?: [number, number]; // how many turntables
  burrow?: boolean; // one burrow
  skittish?: number; // share of chickens that are skittish
  mirror?: boolean; // one mirrored pair of hatches
  lever?: boolean; // a lever or two, and some doors
  tired?: [number, number]; // how many tired hatches
  order?: [number, number]; // how many chickens in the pecking order
  fences?: [number, number]; // how many fences
  stack?: [number, number]; // how many chickens underneath others
  mud?: [number, number]; // how many squares of mud
  bridges?: [number, number]; // how many narrow bridges
  fox?: boolean; // a fox
  belts?: [number, number]; // how many belts
  curious?: number; // share of chickens that are curious
  fickle?: [number, number]; // how many changeable chickens
  asleep?: [number, number]; // how many sleeping chickens
  magnets?: [number, number]; // how many magnets
  blades?: [number, number]; // how many blades
  bombs?: [number, number]; // how many bombs
  layers?: [number, number]; // how many layered hatches
  /** Hard tiers climb for longer and let the solver look further (still within what a hint can search). */
  hard?: boolean;
}

export const TIERS: Tier[] = [
  { name: "tiny", w: [4, 4], h: [4, 5], colors: [2, 2], hatches: [2, 3], shapes: [RECT.dot, RECT.wide, RECT.tall], cap: [1, 3], bales: [0, 1], rail: 0, target: 4 },
  { name: "small", w: [5, 5], h: [5, 5], colors: [2, 3], hatches: [3, 4], shapes: PLAIN.slice(0, 7), cap: [1, 3], bales: [0, 2], rail: 0, target: 7 },
  { name: "medium", w: [5, 5], h: [6, 6], colors: [3, 4], hatches: [4, 6], shapes: PLAIN, cap: [1, 3], bales: [1, 3], rail: 0.15, target: 10 },
  { name: "large", w: [6, 6], h: [6, 7], colors: [4, 5], hatches: [5, 7], shapes: PLAIN, cap: [1, 3], bales: [1, 4], rail: 0.15, target: 14 },
  { name: "shapes", w: [5, 6], h: [6, 6], colors: [3, 4], hatches: [4, 6], shapes: [...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [0, 3], rail: 0.1, target: 13, odd: 2 },
  { name: "ice", w: [5, 6], h: [6, 6], colors: [3, 4], hatches: [4, 6], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0.1, target: 13, ice: true },
  { name: "lock", w: [5, 6], h: [6, 6], colors: [3, 4], hatches: [4, 6], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0.1, target: 13, lock: true },
  { name: "mix", w: [6, 6], h: [6, 7], colors: [4, 5], hatches: [5, 7], shapes: [...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [1, 4], rail: 0.1, target: 16, odd: 1, ice: true, lock: true, eggs: 0.35 },
  { name: "eggs", w: [5, 6], h: [5, 6], colors: [3, 4], hatches: [4, 5], shapes: [...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0, target: 12, eggs: 0.5 },
  { name: "crack", w: [5, 6], h: [5, 6], colors: [3, 4], hatches: [3, 5], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 2], rail: 0, target: 12, crack: [2, 6] },
  { name: "wild", w: [5, 6], h: [5, 6], colors: [3, 4], hatches: [3, 5], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0, target: 12, wild: 0.25 },
  { name: "link", w: [5, 6], h: [5, 6], colors: [3, 4], hatches: [4, 5], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0, target: 12, link: true },
  { name: "crack-ice", w: [5, 6], h: [5, 6], colors: [3, 4], hatches: [4, 5], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 2], rail: 0, target: 14, crack: [2, 5], ice: true },
  { name: "wild-eggs", w: [5, 6], h: [5, 6], colors: [3, 4], hatches: [4, 5], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0, target: 14, wild: 0.2, eggs: 0.4 },
  { name: "link-lock", w: [5, 6], h: [5, 6], colors: [3, 4], hatches: [4, 5], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0, target: 14, link: true, lock: true },
  { name: "link-shapes", w: [5, 6], h: [5, 6], colors: [3, 4], hatches: [4, 5], shapes: [...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [0, 3], rail: 0, target: 14, link: true, odd: 2 },
  { name: "medley", w: [6, 6], h: [6, 7], colors: [4, 5], hatches: [5, 6], shapes: [...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [0, 3], rail: 0, target: 22, crack: [2, 6], wild: 0.2, link: true, hard: true },
  { name: "xl", w: [6, 6], h: [6, 7], colors: [4, 5], hatches: [5, 7], shapes: PLAIN, cap: [1, 3], bales: [1, 5], rail: 0.2, target: 26, hard: true },
  { name: "shapes-hard", w: [6, 6], h: [6, 7], colors: [4, 5], hatches: [5, 7], shapes: [...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [0, 4], rail: 0.1, target: 26, odd: 3, hard: true },
  { name: "ice-hard", w: [6, 6], h: [6, 7], colors: [4, 5], hatches: [5, 7], shapes: [...PLAIN, ...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [0, 4], rail: 0.1, target: 24, ice: true, hard: true },
  { name: "lock-hard", w: [6, 6], h: [6, 7], colors: [4, 5], hatches: [5, 7], shapes: [...PLAIN, ...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [0, 4], rail: 0.1, target: 24, lock: true, hard: true },
  { name: "paint", w: [5, 6], h: [5, 6], colors: [3, 4], hatches: [3, 5], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0.1, target: 16, paint: [1, 3] },
  { name: "gate", w: [5, 6], h: [5, 6], colors: [3, 4], hatches: [4, 5], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [1, 4], rail: 0.1, target: 16, gate: true },
  { name: "arrow", w: [5, 6], h: [5, 6], colors: [3, 4], hatches: [3, 5], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0.1, target: 16, arrows: [2, 5] },
  { name: "workshop", w: [6, 6], h: [6, 7], colors: [4, 5], hatches: [5, 6], shapes: [...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [0, 4], rail: 0.1, target: 26, paint: [1, 2], gate: true, arrows: [2, 4], hard: true },
  // A newer piece paired with an older one, hard; then two expert mixes.
  { name: "gate-link", w: [6, 6], h: [6, 6], colors: [3, 4], hatches: [4, 6], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 4], rail: 0.1, target: 19, gate: true, link: true, hard: true },
  { name: "arrow-crack", w: [6, 6], h: [6, 6], colors: [3, 4], hatches: [4, 6], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0.1, target: 19, arrows: [2, 4], crack: [2, 5], hard: true },
  { name: "paint-eggs", w: [6, 6], h: [6, 6], colors: [3, 4], hatches: [4, 5], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0.1, target: 19, paint: [1, 3], eggs: 0.4, hard: true },
  { name: "frost-gate", w: [6, 6], h: [6, 7], colors: [4, 5], hatches: [5, 6], shapes: [...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [0, 4], rail: 0.1, target: 28, odd: 2, ice: true, gate: true, hard: true },
  { name: "locks-paint", w: [6, 6], h: [6, 7], colors: [4, 5], hatches: [5, 6], shapes: [...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [0, 4], rail: 0.1, target: 28, odd: 1, lock: true, paint: [1, 2], eggs: 0.3, hard: true },
  // The later pieces, one tier each.
  { name: "slick", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: PLAIN, cap: [1, 2], bales: [1, 4], rail: 0, target: 10, slick: [5, 12] },
  { name: "crate", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: [...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0, target: 11, crates: [2, 4] },
  { name: "turn", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: [...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [0, 3], rail: 0, target: 10, odd: 2, turns: [1, 3] },
  { name: "burrow", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 5], shapes: [RECT.dot, RECT.dot, ...PLAIN], cap: [1, 3], bales: [1, 4], rail: 0, target: 10, burrow: true },
  { name: "skittish", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: PLAIN, cap: [1, 3], bales: [0, 3], rail: 0, target: 10, skittish: 0.4 },
  // The later pieces again, each with an older one, hard; then all five on one board, expert.
  { name: "slick-crack", w: [6, 6], h: [6, 6], colors: [3, 4], hatches: [4, 5], shapes: PLAIN, cap: [1, 3], bales: [1, 4], rail: 0, target: 16, slick: [5, 12], crack: [2, 4], hard: true },
  { name: "crate-lock", w: [6, 6], h: [6, 6], colors: [3, 4], hatches: [4, 5], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0, target: 17, crates: [2, 4], lock: true, hard: true },
  { name: "turn-hard", w: [6, 6], h: [6, 7], colors: [3, 4], hatches: [4, 6], shapes: [...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [0, 4], rail: 0, target: 18, odd: 3, turns: [2, 4], hard: true },
  { name: "burrow-paint", w: [6, 6], h: [6, 6], colors: [3, 4], hatches: [4, 6], shapes: [RECT.dot, RECT.dot, ...PLAIN, ...ELLS], cap: [1, 3], bales: [1, 4], rail: 0, target: 16, burrow: true, paint: [1, 3], hard: true },
  { name: "skittish-slick", w: [6, 6], h: [6, 6], colors: [3, 4], hatches: [4, 5], shapes: PLAIN, cap: [1, 3], bales: [1, 4], rail: 0, target: 15, skittish: 0.35, slick: [4, 10], hard: true },
  { name: "funhouse", w: [6, 6], h: [6, 7], colors: [3, 4], hatches: [4, 6], shapes: [RECT.dot, ...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [0, 3], rail: 0, target: 22, odd: 1, slick: [3, 8], crates: [1, 3], turns: [1, 2], burrow: true, skittish: 0.25, hard: true },
  // The six newest pieces, one tier each.
  { name: "mirror", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 5], shapes: PLAIN, cap: [1, 3], bales: [1, 4], rail: 0, target: 11, mirror: true },
  { name: "lever", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0, target: 11, lever: true },
  { name: "tired", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: PLAIN, cap: [1, 3], bales: [0, 3], rail: 0, target: 11, tired: [1, 2] },
  { name: "order", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: PLAIN, cap: [1, 3], bales: [0, 3], rail: 0, target: 10, order: [3, 5] },
  { name: "fence", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 2], rail: 0, target: 11, fences: [4, 9] },
  { name: "stack", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: PLAIN, cap: [1, 3], bales: [0, 3], rail: 0, target: 10, stack: [2, 4] },
  // Six more: mud, narrow bridges, a fox, belts, curious and changeable chickens.
  { name: "mud", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: PLAIN, cap: [1, 3], bales: [0, 3], rail: 0, target: 11, mud: [3, 8] },
  { name: "bridge", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 5], shapes: [...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [1, 4], rail: 0, target: 11, bridges: [2, 6] },
  { name: "fox", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: PLAIN, cap: [1, 3], bales: [0, 4], rail: 0, target: 9, fox: true },
  { name: "belt", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: PLAIN, cap: [1, 3], bales: [0, 3], rail: 0, target: 10, belts: [3, 8] },
  { name: "curious", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: PLAIN, cap: [1, 3], bales: [0, 3], rail: 0, target: 10, curious: 0.4 },
  { name: "fickle", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: PLAIN, cap: [1, 3], bales: [0, 3], rail: 0, target: 10, fickle: [1, 3] },
  // Four more: sleeping chickens, magnets, blades and bombs.
  { name: "asleep", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: PLAIN, cap: [1, 3], bales: [0, 3], rail: 0, target: 10, asleep: [2, 4] },
  { name: "magnet", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: PLAIN, cap: [1, 3], bales: [0, 3], rail: 0, target: 10, magnets: [1, 2] },
  { name: "blade", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [2, 3], shapes: [RECT.wide, RECT.tall, RECT.wide, RECT.tall, RECT.dot, RECT.long], cap: [2, 3], bales: [1, 4], rail: 0, target: 10, blades: [1, 3] },
  { name: "bomb", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: PLAIN, cap: [1, 3], bales: [4, 8], rail: 0, target: 10, bombs: [1, 3] },
  // Layered hatches: a second hatch, of another colour, under the first.
  { name: "layer", w: [5, 6], h: [5, 6], colors: [2, 3], hatches: [3, 4], shapes: PLAIN, cap: [1, 3], bales: [0, 3], rail: 0, target: 10, layers: [1, 2] },
  // The newest pieces in pairs, hard.
  { name: "fox-mud", w: [6, 6], h: [6, 6], colors: [3, 4], hatches: [4, 5], shapes: PLAIN, cap: [1, 3], bales: [0, 4], rail: 0, target: 14, fox: true, mud: [3, 7], hard: true },
  { name: "belt-fence", w: [6, 6], h: [6, 6], colors: [3, 4], hatches: [4, 5], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 3], rail: 0, target: 15, belts: [3, 8], fences: [4, 9], hard: true },
  { name: "mirror-lever", w: [6, 6], h: [6, 6], colors: [3, 4], hatches: [4, 5], shapes: PLAIN, cap: [1, 3], bales: [0, 3], rail: 0, target: 16, mirror: true, lever: true, hard: true },
  { name: "order-stack", w: [6, 6], h: [6, 6], colors: [3, 4], hatches: [4, 5], shapes: [...PLAIN, ...PLAIN, ...ELLS], cap: [1, 3], bales: [0, 4], rail: 0, target: 15, order: [3, 6], stack: [2, 4], hard: true },
  { name: "bridge-curious", w: [6, 6], h: [6, 6], colors: [3, 4], hatches: [4, 5], shapes: [...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [1, 4], rail: 0, target: 15, bridges: [2, 6], curious: 0.35, hard: true },
  { name: "fickle-mud", w: [6, 6], h: [6, 6], colors: [3, 4], hatches: [4, 5], shapes: PLAIN, cap: [1, 3], bales: [0, 4], rail: 0, target: 14, fickle: [2, 4], mud: [3, 7], hard: true },
  { name: "mix-hard", w: [6, 7], h: [7, 7], colors: [5, 5], hatches: [6, 8], shapes: [...PLAIN, ...ELLS, ...TEES], cap: [1, 3], bales: [1, 5], rail: 0.1, target: 30, odd: 2, ice: true, lock: true, eggs: 0.35, hard: true },
];

/** A level while it is still being changed: every piece is its own record. */
export interface Draft {
  w: number;
  h: number;
  bales: Set<number>;
  cracks: Set<number>;
  key: number | null;
  paint: Map<number, Color>;
  plates: Set<number>;
  gates: Set<number>;
  arrows: Map<number, Dir>;
  slick: Set<number>;
  crates: Set<number>;
  turns: Set<number>;
  burrow: [number, number] | null;
  levers: Set<number>;
  /** Doors, and whether each starts shut. */
  doors: Map<number, boolean>;
  /** Fences, as "k:right" or "k:down". */
  fences: Set<string>;
  mud: Set<number>;
  bridges: Set<number>;
  fox: number | null;
  /** Belts lie under whatever else is on their square. */
  belts: Map<number, Dir>;
  birds: { color: Feather; k: number; hidden: boolean; skittish?: boolean; order?: number; curious?: boolean; alt?: Color; asleep?: boolean }[];
  magnets: Set<number>;
  blades: Set<number>;
  bombs: Set<number>;
  /** Chickens underneath others, on those birds' squares. */
  under: { color: Color; k: number }[];
  /** `extra` is room beyond the hatch's share of its own colour: room that white chickens must fill. */
  /** `under` is the colour of the hatch underneath a layered one. */
  hatches: { color: Color; x: number; y: number; shape: Shape; axis?: Axis; ice?: number; locked?: boolean; link?: string; mirror?: string; uses?: number; extra?: number; under?: Color }[];
}

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CHAR: Record<Feather, string> = { red: "r", gold: "y", teal: "t", blue: "b", plum: "p", any: "w" };

const copy = (d: Draft): Draft => ({
  ...d,
  bales: new Set(d.bales),
  cracks: new Set(d.cracks),
  paint: new Map(d.paint),
  plates: new Set(d.plates),
  gates: new Set(d.gates),
  arrows: new Map(d.arrows),
  slick: new Set(d.slick),
  crates: new Set(d.crates),
  turns: new Set(d.turns),
  burrow: d.burrow ? [...d.burrow] : null,
  levers: new Set(d.levers),
  doors: new Map(d.doors),
  fences: new Set(d.fences),
  mud: new Set(d.mud),
  bridges: new Set(d.bridges),
  belts: new Map(d.belts),
  magnets: new Set(d.magnets),
  blades: new Set(d.blades),
  bombs: new Set(d.bombs),
  birds: d.birds.map((b) => ({ ...b })),
  under: d.under.map((u) => ({ ...u })),
  hatches: d.hatches.map((t) => ({ ...t })),
});
const ARROW: Record<Dir, string> = { up: "^", down: "v", left: "<", right: ">" };

const cellsOf = (d: Draft, t: Draft["hatches"][number], x = t.x, y = t.y) => t.shape.flatMap((row, dy) => [...row].flatMap((ch, dx) => (ch === "x" ? [(y + dy) * d.w + x + dx] : [])));

function taken(d: Draft, skipHatch = -1): Set<number> {
  const out = new Set<number>([...d.bales, ...d.cracks, ...d.paint.keys(), ...d.plates, ...d.gates, ...d.arrows.keys(), ...d.slick, ...d.crates, ...d.turns, ...(d.burrow ?? []), ...d.levers, ...d.doors.keys(), ...d.mud, ...d.bridges, ...(d.fox === null ? [] : [d.fox]), ...d.magnets, ...d.blades, ...d.bombs]);
  if (d.key !== null) out.add(d.key);
  for (const b of d.birds) out.add(b.k);
  d.hatches.forEach((t, i) => i !== skipHatch && cellsOf(d, t).forEach((k) => out.add(k)));
  return out;
}

function freeCell(d: Draft, rnd: () => number): number | null {
  const used = taken(d);
  const open = [];
  for (let k = 0; k < d.w * d.h; k++) if (!used.has(k)) open.push(k);
  return open.length ? open[Math.floor(rnd() * open.length)] : null;
}

/** Find room for hatch `i` at its current shape, or report failure. */
function seat(d: Draft, i: number, rnd: () => number): boolean {
  const t = d.hatches[i];
  const used = taken(d, i);
  const bw = t.shape[0].length;
  const bh = t.shape.length;
  if (bw > d.w || bh > d.h) return false;
  for (let tries = 0; tries < 40; tries++) {
    const x = Math.floor(rnd() * (d.w - bw + 1));
    const y = Math.floor(rnd() * (d.h - bh + 1));
    if (cellsOf(d, t, x, y).every((k) => !used.has(k))) {
      t.x = x;
      t.y = y;
      return true;
    }
  }
  return false;
}

/** Does the draft use every harder piece its tier asks for? */
function fits(d: Draft, tier: Tier): boolean {
  if (tier.odd && d.hatches.filter((t) => !isRect(t.shape)).length < tier.odd) return false;
  if (tier.ice && !d.hatches.some((t) => t.ice)) return false;
  if (tier.lock && (d.key === null || !d.hatches.some((t) => t.locked))) return false;
  if (!tier.ice && d.hatches.some((t) => t.ice)) return false;
  if (!tier.lock && (d.key !== null || d.hatches.some((t) => t.locked))) return false;
  if (d.hatches.some((t) => t.axis && !isRect(t.shape))) return false;
  if (d.hatches.filter((t) => t.ice || t.locked).length > Math.ceil(d.hatches.length / 2)) return false;
  if (d.cracks.size < (tier.crack?.[0] ?? 0) || d.cracks.size > (tier.crack?.[1] ?? 0)) return false;
  if (d.hatches.filter((t) => t.link).length !== (tier.link ? 2 : 0)) return false;
  const white = d.birds.filter((b) => b.color === "any").length;
  if (white !== d.hatches.reduce((n, t) => n + (t.extra ?? 0), 0)) return false;
  if (tier.wild ? white < 1 || white > Math.ceil(d.birds.length / 2) : white > 0) return false;
  if (d.paint.size < (tier.paint?.[0] ?? 0) || d.paint.size > (tier.paint?.[1] ?? 0)) return false;
  if (tier.gate ? !d.plates.size || !d.gates.size || d.plates.size > 2 || d.gates.size > 4 : d.plates.size || d.gates.size) return false;
  if (d.arrows.size < (tier.arrows?.[0] ?? 0) || d.arrows.size > (tier.arrows?.[1] ?? 0)) return false;
  if (d.slick.size < (tier.slick?.[0] ?? 0) || d.slick.size > (tier.slick?.[1] ?? 0)) return false;
  if (d.crates.size < (tier.crates?.[0] ?? 0) || d.crates.size > (tier.crates?.[1] ?? 0)) return false;
  if (d.turns.size < (tier.turns?.[0] ?? 0) || d.turns.size > (tier.turns?.[1] ?? 0)) return false;
  if (!!tier.burrow !== (d.burrow !== null)) return false;
  // A burrow is only worth having with a one-square hatch to use it.
  if (tier.burrow && !d.hatches.some((t) => t.shape.length === 1 && t.shape[0] === "x")) return false;
  if (d.hatches.filter((t) => t.mirror).length !== (tier.mirror ? 2 : 0)) return false;
  if (d.hatches.some((t) => t.mirror && t.link)) return false;
  const tired = d.hatches.filter((t) => t.uses).length;
  if (tired < (tier.tired?.[0] ?? 0) || tired > (tier.tired?.[1] ?? 0)) return false;
  if (tier.lever ? !d.levers.size || d.levers.size > 2 || !d.doors.size || d.doors.size > 4 : d.levers.size || d.doors.size) return false;
  const ordered = d.birds.filter((b) => b.order).length;
  if (ordered < (tier.order?.[0] ?? 0) || ordered > (tier.order?.[1] ?? 0)) return false;
  if (d.fences.size < (tier.fences?.[0] ?? 0) || d.fences.size > (tier.fences?.[1] ?? 0)) return false;
  if (d.under.length < (tier.stack?.[0] ?? 0) || d.under.length > (tier.stack?.[1] ?? 0)) return false;
  if (d.mud.size < (tier.mud?.[0] ?? 0) || d.mud.size > (tier.mud?.[1] ?? 0)) return false;
  if (d.bridges.size < (tier.bridges?.[0] ?? 0) || d.bridges.size > (tier.bridges?.[1] ?? 0)) return false;
  if (!!tier.fox !== (d.fox !== null)) return false;
  if (d.belts.size < (tier.belts?.[0] ?? 0) || d.belts.size > (tier.belts?.[1] ?? 0)) return false;
  const sleepy = d.birds.filter((b) => b.asleep).length;
  if (sleepy < (tier.asleep?.[0] ?? 0) || sleepy > (tier.asleep?.[1] ?? 0)) return false;
  if (d.magnets.size < (tier.magnets?.[0] ?? 0) || d.magnets.size > (tier.magnets?.[1] ?? 0)) return false;
  if (d.blades.size < (tier.blades?.[0] ?? 0) || d.blades.size > (tier.blades?.[1] ?? 0)) return false;
  if (d.bombs.size < (tier.bombs?.[0] ?? 0) || d.bombs.size > (tier.bombs?.[1] ?? 0)) return false;
  const layered = d.hatches.filter((t) => t.under).length;
  if (layered < (tier.layers?.[0] ?? 0) || layered > (tier.layers?.[1] ?? 0)) return false;
  if (d.hatches.some((t) => t.under === t.color)) return false;
  const nosy = d.birds.filter((b) => b.curious).length;
  if (tier.curious ? nosy < 1 || nosy > Math.ceil(d.birds.length / 2) : nosy > 0) return false;
  const changing = d.birds.filter((b) => b.alt).length;
  if (changing < (tier.fickle?.[0] ?? 0) || changing > (tier.fickle?.[1] ?? 0)) return false;
  if (d.birds.some((b) => b.alt && (b.color === "any" || b.alt === b.color))) return false;
  const jumpy = d.birds.filter((b) => b.skittish).length;
  if (tier.skittish ? jumpy < 1 || jumpy > Math.ceil(d.birds.length / 2) : jumpy > 0) return false;
  return true;
}

function toDef(d: Draft): LevelDef | null {
  const grid: string[] = new Array(d.w * d.h).fill(".");
  for (const k of d.bales) grid[k] = "#";
  for (const k of d.cracks) grid[k] = "~";
  if (d.key !== null) grid[d.key] = "k";
  for (const [k, c] of d.paint) grid[k] = String(COLORS.indexOf(c) + 1);
  for (const k of d.plates) grid[k] = "o";
  for (const k of d.gates) grid[k] = "=";
  for (const [k, dir] of d.arrows) grid[k] = ARROW[dir];
  for (const k of d.slick) grid[k] = "_";
  for (const k of d.crates) grid[k] = "@";
  for (const k of d.turns) grid[k] = "*";
  if (d.burrow) {
    grid[d.burrow[0]] = "(";
    grid[d.burrow[1]] = ")";
  }
  for (const k of d.magnets) grid[k] = "&";
  for (const k of d.blades) grid[k] = "/";
  for (const k of d.bombs) grid[k] = "!";
  for (const k of d.mud) grid[k] = "m";
  for (const k of d.bridges) grid[k] = ":";
  if (d.fox !== null) grid[d.fox] = "f";
  for (const k of d.levers) grid[k] = "%";
  for (const [k, shut] of d.doors) grid[k] = shut ? "+" : "-";
  for (const b of d.birds) grid[b.k] = b.hidden ? CHAR[b.color].toUpperCase() : CHAR[b.color];
  const hatches: LevelDef["hatches"] = d.hatches.map((t) => {
    const rect = isRect(t.shape);
    const bw = t.shape[0].length;
    const bh = t.shape.length;
    return {
      color: t.color,
      x: t.x,
      y: t.y,
      ...(rect && bw > 1 ? { w: bw } : {}),
      ...(rect && bh > 1 ? { h: bh } : {}),
      ...(rect ? {} : { shape: t.shape }),
      cap: 0,
      ...(t.axis ? { axis: t.axis } : {}),
      ...(t.ice ? { ice: t.ice } : {}),
      ...(t.locked ? { locked: true } : {}),
      ...(t.link ? { link: t.link } : {}),
      ...(t.mirror ? { mirror: t.mirror } : {}),
      ...(t.uses ? { uses: t.uses } : {}),
    };
  });
  // The places to fill: one for each hatch, and one more for the hatch under a layered one.
  const slots = d.hatches.flatMap((t, of) => [{ of, color: t.color, cap: 0, under: false }, ...(t.under ? [{ of, color: t.under, cap: 0, under: true }] : [])]);
  if (d.paint.size) {
    // Paint changes colours mid-game, so only the totals have to agree: each hatch takes one
    // chicken of its own colour if there is one (or any other), then the rest go to hatches
    // of their colour, or round the hatches in turn when no hatch starts in it.
    const pool = [...d.birds.filter((b) => b.color !== "any").map((b) => b.color as Color), ...d.under.map((u) => u.color)];
    if (pool.length < slots.length) return null;
    for (const t of slots) {
      const i = pool.indexOf(t.color);
      pool.splice(i >= 0 ? i : 0, 1);
      t.cap = 1;
    }
    pool.forEach((color, n) => {
      const mine = slots.filter((t) => t.color === color);
      (mine.length ? mine[n % mine.length] : slots[n % slots.length]).cap++;
    });
  }
  // Each colour's chickens are shared out between its hatches, one at a time.
  for (const color of d.paint.size ? [] : COLORS) {
    const mine = slots.filter((t) => t.color === color);
    let birds = d.birds.filter((b) => b.color === color).length + d.under.filter((u) => u.color === color).length;
    if (!mine.length && !birds) continue;
    if (birds < mine.length || !mine.length) return null;
    mine.forEach((t) => (t.cap = 1));
    birds -= mine.length;
    for (let i = 0; birds > 0; i = (i + 1) % mine.length, birds--) mine[i].cap++;
  }
  for (const slot of slots) {
    if (slot.under) hatches[slot.of].next = { color: slot.color, cap: slot.cap };
    else hatches[slot.of].cap = slot.cap + (d.hatches[slot.of].extra ?? 0);
  }
  const rows: string[] = [];
  for (let y = 0; y < d.h; y++) rows.push(grid.slice(y * d.w, (y + 1) * d.w).join(""));
  const xy = (k: number): [number, number] => [k % d.w, Math.floor(k / d.w)];
  const skittish = d.birds.filter((b) => b.skittish).map((b) => xy(b.k));
  const order = d.birds.filter((b) => b.order).sort((a, b) => a.order! - b.order!).map((b) => xy(b.k));
  const under = d.under.map((u): [number, number, string] => [...xy(u.k), CHAR[u.color]]);
  const fences = [...d.fences].map((f): [number, number, "right" | "down"] => {
    const [k, side] = f.split(":");
    return [...xy(Number(k)), side as "right" | "down"];
  });
  return {
    id: "untitled",
    name: "untitled",
    rows,
    hatches,
    par: 0,
    ...(skittish.length ? { skittish } : {}),
    ...(order.length ? { order } : {}),
    ...(under.length ? { under } : {}),
    ...(fences.length ? { fences } : {}),
    ...(d.birds.some((b) => b.curious) ? { curious: d.birds.filter((b) => b.curious).map((b) => xy(b.k)) } : {}),
    ...(d.birds.some((b) => b.alt) ? { fickle: d.birds.filter((b) => b.alt).map((b): [number, number, string] => [...xy(b.k), CHAR[b.alt!]]) } : {}),
    ...(d.birds.some((b) => b.asleep) ? { asleep: d.birds.filter((b) => b.asleep).map((b) => xy(b.k)) } : {}),
    ...(d.belts.size ? { belts: [...d.belts].map(([k, dir]): [number, number, Dir] => [...xy(k), dir]) } : {}),
  };
}

export function build(tier: Tier, rnd: () => number): Draft | null {
  const int = ([lo, hi]: [number, number]) => lo + Math.floor(rnd() * (hi - lo + 1));
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const d: Draft = { w: int(tier.w), h: int(tier.h), bales: new Set(), cracks: new Set(), key: null, paint: new Map(), plates: new Set(), gates: new Set(), arrows: new Map(), slick: new Set(), crates: new Set(), turns: new Set(), burrow: null, levers: new Set(), doors: new Map(), fences: new Set(), mud: new Set(), bridges: new Set(), fox: null, belts: new Map(), magnets: new Set(), blades: new Set(), bombs: new Set(), birds: [], under: [], hatches: [] };
  for (let i = int(tier.bales); i > 0; i--) d.bales.add(Math.floor(rnd() * d.w * d.h));
  for (let i = tier.crack ? int(tier.crack) : 0; i > 0; i--) {
    const k = freeCell(d, rnd);
    if (k !== null) d.cracks.add(k);
  }
  if (tier.lock) d.key = freeCell(d, rnd);
  if (tier.gate) {
    const plate = freeCell(d, rnd);
    if (plate !== null) d.plates.add(plate);
    for (let i = int([1, 3]); i > 0; i--) {
      const k = freeCell(d, rnd);
      if (k !== null) d.gates.add(k);
    }
  }
  for (let i = tier.arrows ? int(tier.arrows) : 0; i > 0; i--) {
    const k = freeCell(d, rnd);
    if (k !== null) d.arrows.set(k, pick(DIRS));
  }

  for (const [want, into] of [[tier.slick, d.slick], [tier.crates, d.crates], [tier.turns, d.turns]] as const) {
    for (let i = want ? int(want) : 0; i > 0; i--) {
      const k = freeCell(d, rnd);
      if (k !== null) into.add(k);
    }
  }
  for (const [want, into] of [[tier.mud, d.mud], [tier.bridges, d.bridges]] as const) {
    for (let i = want ? int(want) : 0; i > 0; i--) {
      const k = freeCell(d, rnd);
      if (k !== null) into.add(k);
    }
  }
  /** A free square, beside a hay bale if there is one free: where a bomb does something. */
  const besideHay = () => {
    const used = taken(d);
    const open = [...d.bales].flatMap((k) => [k % d.w > 0 ? k - 1 : -1, k % d.w < d.w - 1 ? k + 1 : -1, k - d.w, k + d.w]).filter((k) => k >= 0 && k < d.w * d.h && !used.has(k));
    return open.length ? pick(open) : freeCell(d, rnd);
  };
  for (const [want, into] of [[tier.magnets, d.magnets], [tier.blades, d.blades]] as const) {
    for (let i = want ? int(want) : 0; i > 0; i--) {
      const k = freeCell(d, rnd);
      if (k !== null) into.add(k);
    }
  }
  for (let i = tier.bombs ? int(tier.bombs) : 0; i > 0; i--) {
    const k = besideHay();
    if (k !== null) d.bombs.add(k);
  }
  if (tier.fox) d.fox = freeCell(d, rnd);
  for (let i = tier.belts ? int(tier.belts) : 0; i > 0; i--) d.belts.set(Math.floor(rnd() * d.w * d.h), pick(DIRS));
  if (tier.lever) {
    for (let i = int([1, 2]); i > 0; i--) {
      const k = freeCell(d, rnd);
      if (k !== null) d.levers.add(k);
    }
    for (let i = int([1, 3]); i > 0; i--) {
      const k = freeCell(d, rnd);
      if (k !== null) d.doors.set(k, rnd() < 0.6);
    }
  }
  for (let i = tier.fences ? int(tier.fences) : 0; i > 0; i--) d.fences.add(randomFence(d, rnd));
  if (tier.burrow) {
    const a = freeCell(d, rnd);
    if (a === null) return null;
    d.burrow = [a, a];
    const b = freeCell(d, rnd);
    if (b === null) return null;
    d.burrow = [a, b];
  }

  const colors = [...COLORS].sort(() => rnd() - 0.5).slice(0, int(tier.colors));
  const count = Math.max(colors.length, int(tier.hatches));
  const owners = [...colors];
  while (owners.length < count) owners.push(pick(colors));
  owners.forEach((color, i) => {
    const odd = tier.odd && i < tier.odd;
    const shape = odd ? pick([...ELLS, ...TEES]) : pick(tier.shapes);
    const axis: Axis | undefined = isRect(shape) && rnd() < tier.rail ? (rnd() < 0.5 ? "h" : "v") : undefined;
    d.hatches.push({ color, x: 0, y: 0, shape, ...(axis ? { axis } : {}) });
  });
  if (tier.ice) pick(d.hatches).ice = 1 + Math.floor(rnd() * 3);
  if (tier.lock) pick(d.hatches).locked = true;
  if (tier.link) {
    const a = Math.floor(rnd() * d.hatches.length);
    const b = (a + 1 + Math.floor(rnd() * (d.hatches.length - 1))) % d.hatches.length;
    d.hatches[a].link = d.hatches[b].link = "a";
  }
  if (tier.mirror) {
    const a = Math.floor(rnd() * d.hatches.length);
    const b = (a + 1 + Math.floor(rnd() * (d.hatches.length - 1))) % d.hatches.length;
    d.hatches[a].mirror = d.hatches[b].mirror = "m";
  }
  for (let i = tier.tired ? int(tier.tired) : 0; i > 0; i--) pick(d.hatches).uses = int([1, 3]);
  // Layered hatches: a hatch of another colour underneath, with a chicken or two of its own.
  if (tier.layers) for (const t of [...d.hatches].sort(() => rnd() - 0.5).slice(0, int(tier.layers))) t.under = pick(colors.filter((c) => c !== t.color));
  for (let i = 0; i < d.hatches.length; i++) {
    if (!seat(d, i, rnd)) return null;
    for (let n = int(tier.cap); n > 0; n--) {
      const k = freeCell(d, rnd);
      if (k === null) return null;
      d.birds.push({ color: d.hatches[i].color, k, hidden: rnd() < (tier.eggs ?? 0), ...(rnd() < (tier.skittish ?? 0) ? { skittish: true } : {}) });
    }
    for (let n = d.hatches[i].under ? int([1, 2]) : 0; n > 0; n--) {
      const k = freeCell(d, rnd);
      if (k === null) return null;
      d.birds.push({ color: d.hatches[i].under!, k, hidden: false });
    }
  }
  // Paint: puddles of the colours in play, or of one no hatch starts in, and some chickens
  // turned that colour so that a hatch has to be painted to take them.
  if (tier.paint) {
    const spare = COLORS.filter((c) => !colors.includes(c));
    const palette = [...colors, ...spare.slice(0, 1)];
    for (let i = int(tier.paint); i > 0; i--) {
      const k = freeCell(d, rnd);
      if (k === null) return null;
      d.paint.set(k, pick(palette));
    }
    const colours = [...new Set(d.paint.values())];
    for (const b of d.birds) if (rnd() < 0.3) b.color = pick(colours);
  }
  if (tier.asleep) for (const b of [...d.birds].sort(() => rnd() - 0.5).slice(0, int(tier.asleep))) b.asleep = true;
  if (tier.curious) for (const b of d.birds) if (rnd() < tier.curious) b.curious = true;
  if (tier.fickle) {
    for (const b of [...d.birds].sort(() => rnd() - 0.5).slice(0, int(tier.fickle))) {
      const others = d.hatches.map((t) => t.color).filter((c) => c !== b.color);
      if (others.length) b.alt = pick(others);
    }
  }
  // The pecking order: some chickens numbered, in a random order.
  if (tier.order) {
    const chosen = [...d.birds].sort(() => rnd() - 0.5).slice(0, int(tier.order));
    chosen.forEach((b, i) => (b.order = i + 1));
  }
  // Chickens underneath others, in the colour of some hatch.
  for (let i = tier.stack ? int(tier.stack) : 0; i > 0; i--) {
    const free = d.birds.filter((b) => !d.under.some((u) => u.k === b.k));
    if (!free.length) break;
    d.under.push({ k: pick(free).k, color: pick(d.hatches).color });
  }
  // White chickens: each needs a spare place in some hatch.
  for (let n = tier.wild ? Math.max(1, Math.round(d.birds.length * tier.wild)) : 0; n > 0; n--) {
    const k = freeCell(d, rnd);
    if (k === null) return null;
    d.birds.push({ color: "any", k, hidden: false });
    const t = pick(d.hatches);
    t.extra = (t.extra ?? 0) + 1;
  }
  return fits(tidy(d), tier) ? d : null;
}

/** A fence on the right or bottom edge of some square, not on the board's own edge. */
function randomFence(d: Draft, rnd: () => number): string {
  for (;;) {
    const k = Math.floor(rnd() * d.w * d.h);
    const side = rnd() < 0.5 ? "right" : "down";
    if (side === "right" && k % d.w === d.w - 1) continue;
    if (side === "down" && k >= d.w * (d.h - 1)) continue;
    return `${k}:${side}`;
  }
}

/** The colour of every place a chicken can go: each hatch's own, and the one underneath a layered hatch. */
const roomColours = (d: Draft): Color[] => d.hatches.flatMap((t) => [t.color, ...(t.under ? [t.under] : [])]);

/** Keep the pecking order numbered 1, 2, 3... and chickens underneath only under chickens. */
function tidy(d: Draft): Draft {
  d.under = d.under.filter((u, i) => d.birds.some((b) => b.k === u.k) && d.under.findIndex((o) => o.k === u.k) === i);
  d.birds
    .filter((b) => b.order)
    .sort((a, b) => a.order! - b.order!)
    .forEach((b, i) => (b.order = i + 1));
  return d;
}

/** One small random change. Returns null when the change does not fit. */
export function mutate(src: Draft, tier: Tier, rnd: () => number): Draft | null {
  const d = copy(src);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const special = rnd();
  if (special < 0.3 && tier.layers) {
    // a layered hatch: change the colour underneath, give the layer to another hatch, add one or take one away
    const layered = d.hatches.filter((t) => t.under);
    const plain = d.hatches.filter((t) => !t.under);
    const colours = [...new Set(d.hatches.flatMap((t) => [t.color, ...(t.under ? [t.under] : [])]))];
    const roll = rnd();
    if (roll < 0.35 && layered.length) {
      const t = pick(layered);
      t.under = pick(colours.filter((c) => c !== t.color));
    } else if (roll < 0.65 && layered.length && plain.length) {
      const from = pick(layered);
      const to = pick(plain);
      if (from.under === to.color) return null;
      to.under = from.under;
      delete from.under;
    } else if (roll < 0.85 && plain.length) {
      const t = pick(plain);
      t.under = pick(colours.filter((c) => c !== t.color));
    } else if (layered.length) delete pick(layered).under;
    if (d.hatches.some((t) => "under" in t && !t.under)) return null;
    return fits(d, tier) ? d : null;
  }
  if (special < 0.3 && (tier.asleep || tier.magnets || tier.blades || tier.bombs)) {
    const kinds = [tier.asleep ? "asleep" : "", tier.magnets ? "magnets" : "", tier.blades ? "blades" : "", tier.bombs ? "bombs" : ""].filter(Boolean);
    const kind = pick(kinds);
    const roll = rnd();
    if (kind === "asleep") {
      const b = pick(d.birds);
      if (b.asleep) delete b.asleep;
      else b.asleep = true;
    } else {
      const set = kind === "magnets" ? d.magnets : kind === "blades" ? d.blades : d.bombs;
      const place = () => {
        if (kind !== "bombs" || !d.bales.size || rnd() < 0.25) return freeCell(d, rnd);
        const used = taken(d);
        const open = [...d.bales].flatMap((k) => [k % d.w > 0 ? k - 1 : -1, k % d.w < d.w - 1 ? k + 1 : -1, k - d.w, k + d.w]).filter((k) => k >= 0 && k < d.w * d.h && !used.has(k));
        return open.length ? pick(open) : freeCell(d, rnd);
      };
      if (roll < 0.45 && set.size) {
        set.delete(pick([...set]));
        const k = place();
        if (k === null) return null;
        set.add(k);
      } else if (roll < 0.75) {
        const k = place();
        if (k === null) return null;
        set.add(k);
      } else if (set.size) set.delete(pick([...set]));
    }
    tidy(d);
    if (d.w * d.h - taken(d).size < 3) return null;
    return fits(d, tier) ? d : null;
  }
  if (special < 0.3 && (tier.mud || tier.bridges || tier.fox || tier.belts || tier.curious || tier.fickle)) {
    const kinds = [tier.mud ? "mud" : "", tier.bridges ? "bridges" : "", tier.fox ? "fox" : "", tier.belts ? "belts" : "", tier.curious ? "curious" : "", tier.fickle ? "fickle" : ""].filter(Boolean);
    const kind = pick(kinds);
    const roll = rnd();
    if (kind === "mud" || kind === "bridges") {
      const set = kind === "mud" ? d.mud : d.bridges;
      if (roll < 0.4 && set.size) {
        set.delete(pick([...set]));
        const k = freeCell(d, rnd);
        if (k === null) return null;
        set.add(k);
      } else if (roll < 0.75) {
        const k = freeCell(d, rnd);
        if (k === null) return null;
        set.add(k);
      } else if (set.size) set.delete(pick([...set]));
    } else if (kind === "fox") {
      const k = freeCell(d, rnd);
      if (k === null) return null;
      d.fox = k;
    } else if (kind === "belts") {
      if (roll < 0.3 && d.belts.size) d.belts.set(pick([...d.belts.keys()]), pick(DIRS));
      else if (roll < 0.55 && d.belts.size) {
        const from = pick([...d.belts.keys()]);
        d.belts.delete(from);
        // More often than not under a chicken, where it does something.
        d.belts.set(rnd() < 0.6 ? pick(d.birds).k : Math.floor(rnd() * d.w * d.h), pick(DIRS));
      } else if (roll < 0.8) d.belts.set(rnd() < 0.6 ? pick(d.birds).k : Math.floor(rnd() * d.w * d.h), pick(DIRS));
      else if (d.belts.size) d.belts.delete(pick([...d.belts.keys()]));
    } else if (kind === "curious") {
      const b = pick(d.birds);
      if (b.curious) delete b.curious;
      else if (!b.skittish) b.curious = true;
    } else {
      const b = pick(d.birds);
      if (b.alt && roll < 0.4) delete b.alt;
      else if (b.color !== "any") {
        const others = d.hatches.map((t) => t.color).filter((c) => c !== b.color);
        if (!others.length) return null;
        b.alt = pick(others);
      }
    }
    tidy(d);
    if (d.w * d.h - taken(d).size < 3) return null;
    return fits(d, tier) ? d : null;
  }
  if (special < 0.3 && (tier.mirror || tier.lever || tier.tired || tier.order || tier.fences || tier.stack)) {
    // one of the six newest pieces
    const kinds = [tier.mirror ? "mirror" : "", tier.lever ? "lever" : "", tier.tired ? "tired" : "", tier.order ? "order" : "", tier.fences ? "fences" : "", tier.stack ? "stack" : ""].filter(Boolean);
    const kind = pick(kinds);
    const roll = rnd();
    if (kind === "mirror") {
      // pair a different two
      for (const t of d.hatches) delete t.mirror;
      const a = Math.floor(rnd() * d.hatches.length);
      const b = (a + 1 + Math.floor(rnd() * (d.hatches.length - 1))) % d.hatches.length;
      d.hatches[a].mirror = d.hatches[b].mirror = "m";
    } else if (kind === "lever") {
      if (roll < 0.25 && d.doors.size) {
        const k = pick([...d.doors.keys()]);
        d.doors.set(k, !d.doors.get(k));
      } else if (roll < 0.55) {
        const which = rnd() < 0.5 && d.levers.size ? "lever" : "door";
        const k = freeCell(d, rnd);
        if (k === null) return null;
        if (which === "lever") {
          d.levers.delete(pick([...d.levers]));
          d.levers.add(k);
        } else {
          const from = d.doors.size ? pick([...d.doors.keys()]) : null;
          const shut = from === null ? rnd() < 0.6 : d.doors.get(from)!;
          if (from !== null) d.doors.delete(from);
          d.doors.set(k, shut);
        }
      } else if (roll < 0.8) {
        const k = freeCell(d, rnd);
        if (k === null) return null;
        if (rnd() < 0.7) d.doors.set(k, rnd() < 0.6);
        else d.levers.add(k);
      } else if (rnd() < 0.5 && d.doors.size > 1) d.doors.delete(pick([...d.doors.keys()]));
      else if (d.levers.size > 1) d.levers.delete(pick([...d.levers]));
    } else if (kind === "tired") {
      const t = pick(d.hatches);
      if (roll < 0.4) t.uses = Math.max(1, Math.min(4, (t.uses ?? 2) + (rnd() < 0.5 ? -1 : 1)));
      else if (roll < 0.7 && t.uses) delete t.uses;
      else t.uses = 1 + Math.floor(rnd() * 3);
    } else if (kind === "order") {
      const ordered = d.birds.filter((b) => b.order);
      if (roll < 0.4 && ordered.length > 1) {
        // swap two places in the order
        const a = pick(ordered);
        const b = pick(ordered.filter((o) => o !== a));
        [a.order, b.order] = [b.order, a.order];
      } else if (roll < 0.7) {
        const loose = d.birds.filter((b) => !b.order);
        if (!loose.length) return null;
        pick(loose).order = ordered.length + 1 + (rnd() < 0.5 ? 0 : -0.5);
      } else if (ordered.length) delete pick(ordered).order;
    } else if (kind === "fences") {
      if (roll < 0.45 && d.fences.size) {
        d.fences.delete(pick([...d.fences]));
        d.fences.add(randomFence(d, rnd));
      } else if (roll < 0.75) d.fences.add(randomFence(d, rnd));
      else if (d.fences.size) d.fences.delete(pick([...d.fences]));
    } else {
      if (roll < 0.35 && d.under.length) pick(d.under).color = pick(d.hatches).color;
      else if (roll < 0.65 && d.under.length) {
        const free = d.birds.filter((b) => !d.under.some((u) => u.k === b.k));
        if (!free.length) return null;
        pick(d.under).k = pick(free).k;
      } else if (roll < 0.85) {
        const free = d.birds.filter((b) => !d.under.some((u) => u.k === b.k));
        if (!free.length) return null;
        d.under.push({ k: pick(free).k, color: pick(d.hatches).color });
      } else if (d.under.length) d.under.splice(Math.floor(rnd() * d.under.length), 1);
    }
    tidy(d);
    if (d.w * d.h - taken(d).size < 3) return null;
    return fits(d, tier) ? d : null;
  }
  if (special < 0.25 && (tier.slick || tier.crates || tier.turns || tier.burrow || tier.skittish)) {
    // one of the later pieces: add, move or remove a slippery square, a crate or a turntable,
    // move an end of the burrow, or make a chicken skittish or calm
    const kinds = [tier.slick ? "slick" : "", tier.crates ? "crates" : "", tier.turns ? "turns" : "", tier.burrow ? "burrow" : "", tier.skittish ? "skittish" : ""].filter(Boolean);
    const kind = pick(kinds);
    const roll = rnd();
    if (kind === "burrow") {
      const k = freeCell(d, rnd);
      if (k === null || !d.burrow) return null;
      d.burrow[rnd() < 0.5 ? 0 : 1] = k;
    } else if (kind === "skittish") {
      const b = pick(d.birds);
      if (b.skittish) delete b.skittish;
      else b.skittish = true;
    } else {
      const set = kind === "slick" ? d.slick : kind === "crates" ? d.crates : d.turns;
      if (roll < 0.4 && set.size) {
        set.delete(pick([...set]));
        const k = freeCell(d, rnd);
        if (k === null) return null;
        set.add(k);
      } else if (roll < 0.75) {
        // Slippery floor grows next to slippery floor, more often than not, so it forms runs.
        const used = taken(d);
        const beside = (k: number) => [k % d.w > 0 ? k - 1 : -1, k % d.w < d.w - 1 ? k + 1 : -1, k - d.w, k + d.w];
        const near = kind === "slick" && set.size && rnd() < 0.7 ? [...set].flatMap(beside).filter((k) => k >= 0 && k < d.w * d.h && !used.has(k)) : [];
        const k = near.length ? pick(near) : freeCell(d, rnd);
        if (k === null) return null;
        set.add(k);
      } else if (set.size) set.delete(pick([...set]));
    }
    if (d.w * d.h - taken(d).size < 3) return null;
    return fits(d, tier) ? d : null;
  }
  if (special < 0.22 && (tier.paint || tier.gate || tier.arrows)) {
    // one of the newest pieces: move, add or change a puddle, a plate, a gate square or an arrow
    const kinds = [tier.paint ? "paint" : "", tier.gate ? "gate" : "", tier.arrows ? "arrow" : ""].filter(Boolean);
    const kind = pick(kinds);
    const roll = rnd();
    if (kind === "paint") {
      const colours = [...new Set([...d.hatches.map((t) => t.color), ...d.paint.values()])];
      if (roll < 0.35 && d.paint.size) {
        // recolour a puddle
        d.paint.set(pick([...d.paint.keys()]), pick(COLORS));
      } else if (roll < 0.65 && d.paint.size) {
        // move a puddle
        const from = pick([...d.paint.keys()]);
        const c = d.paint.get(from)!;
        d.paint.delete(from);
        const k = freeCell(d, rnd);
        if (k === null) return null;
        d.paint.set(k, c);
      } else if (roll < 0.8) {
        const k = freeCell(d, rnd);
        if (k === null) return null;
        d.paint.set(k, pick(colours));
      } else if (d.paint.size) d.paint.delete(pick([...d.paint.keys()]));
      // keep the chickens to colours that can be taken
      const reachable = new Set<Feather>([...d.hatches.map((t) => t.color), ...d.paint.values(), "any"]);
      if (d.birds.some((b) => !reachable.has(b.color))) return null;
    } else if (kind === "gate") {
      if (roll < 0.3 && d.plates.size) {
        d.plates.delete(pick([...d.plates]));
        const k = freeCell(d, rnd);
        if (k === null) return null;
        d.plates.add(k);
      } else if (roll < 0.6 && d.gates.size) {
        d.gates.delete(pick([...d.gates]));
        const k = freeCell(d, rnd);
        if (k === null) return null;
        d.gates.add(k);
      } else if (roll < 0.8) {
        const k = freeCell(d, rnd);
        if (k === null) return null;
        (rnd() < 0.8 ? d.gates : d.plates).add(k);
      } else if (d.gates.size > 1) d.gates.delete(pick([...d.gates]));
      else return null;
    } else {
      if (roll < 0.35 && d.arrows.size) d.arrows.set(pick([...d.arrows.keys()]), pick(DIRS));
      else if (roll < 0.65 && d.arrows.size) {
        const from = pick([...d.arrows.keys()]);
        const dir = d.arrows.get(from)!;
        d.arrows.delete(from);
        const k = freeCell(d, rnd);
        if (k === null) return null;
        d.arrows.set(k, dir);
      } else if (roll < 0.82) {
        const k = freeCell(d, rnd);
        if (k === null) return null;
        d.arrows.set(k, pick(DIRS));
      } else if (d.arrows.size) d.arrows.delete(pick([...d.arrows.keys()]));
    }
    if (d.w * d.h - taken(d).size < 3) return null;
    return fits(d, tier) ? d : null;
  }
  if (special < 0.18 && (tier.crack || tier.wild || tier.link)) {
    // one of the later pieces: move a cracked board, a white chicken's place, or the chain
    const kinds = [tier.crack ? "crack" : "", tier.wild ? "wild" : "", tier.link ? "link" : ""].filter(Boolean);
    const kind = pick(kinds);
    if (kind === "crack") {
      if (d.cracks.size && rnd() < 0.5) d.cracks.delete(pick([...d.cracks]));
      if (rnd() < 0.75) {
        const k = freeCell(d, rnd);
        if (k === null) return null;
        d.cracks.add(k);
      }
    } else if (kind === "wild") {
      const spare = d.hatches.filter((t) => t.extra);
      if (rnd() < 0.5 && spare.length) {
        // give one white chicken's place to a different hatch
        pick(spare).extra!--;
        const t = pick(d.hatches);
        t.extra = (t.extra ?? 0) + 1;
      } else if (rnd() < 0.5) {
        const k = freeCell(d, rnd);
        if (k === null) return null;
        d.birds.push({ color: "any", k, hidden: false });
        const t = pick(d.hatches);
        t.extra = (t.extra ?? 0) + 1;
      } else if (spare.length) {
        d.birds.splice(d.birds.findIndex((b) => b.color === "any"), 1);
        pick(spare).extra!--;
      }
    } else {
      const chained = d.hatches.filter((t) => t.link);
      const loose = d.hatches.filter((t) => !t.link);
      if (!chained.length || !loose.length) return null;
      delete pick(chained).link;
      pick(loose).link = "a";
    }
    if (d.w * d.h - taken(d).size < 3) return null;
    return fits(d, tier) ? d : null;
  }
  const roll = rnd();
  if (roll < 0.26) {
    // move a chicken
    const k = freeCell(d, rnd);
    if (k === null) return null;
    pick(d.birds).k = k;
  } else if (roll < 0.44) {
    // move a hatch
    if (!seat(d, Math.floor(rnd() * d.hatches.length), rnd)) return null;
  } else if (roll < 0.56) {
    // reshape a hatch
    const i = Math.floor(rnd() * d.hatches.length);
    d.hatches[i].shape = pick(tier.shapes);
    if (!isRect(d.hatches[i].shape)) delete d.hatches[i].axis;
    if (!seat(d, i, rnd)) return null;
  } else if (roll < 0.66) {
    // add or remove a hay bale
    if (d.bales.size && rnd() < 0.5) d.bales.delete(pick([...d.bales]));
    else {
      const k = freeCell(d, rnd);
      if (k === null || d.bales.size >= tier.bales[1]) return null;
      d.bales.add(k);
    }
  } else if (roll < 0.76) {
    // one more chicken, or one fewer
    if (rnd() < 0.5) {
      const k = freeCell(d, rnd);
      if (k === null) return null;
      d.birds.push({ color: pick(roomColours(d)), k, hidden: rnd() < (tier.eggs ?? 0), ...(tier.skittish && rnd() < tier.skittish ? { skittish: true } : {}) });
    } else {
      const coloured = d.birds.map((b, i) => (b.color === "any" ? -1 : i)).filter((i) => i >= 0);
      if (!coloured.length) return null;
      d.birds.splice(pick(coloured), 1);
    }
  } else if (roll < 0.82) {
    // recolour a chicken (white ones stay white: their places are counted separately)
    const coloured = d.birds.filter((b) => b.color !== "any");
    if (!coloured.length) return null;
    pick(coloured).color = d.paint.size && rnd() < 0.4 ? pick([...d.paint.values()]) : pick(roomColours(d));
  } else if (roll < 0.87) {
    // add or remove a rail
    const t = pick(d.hatches);
    if (t.axis) delete t.axis;
    else if (tier.rail > 0 && isRect(t.shape)) t.axis = rnd() < 0.5 ? "h" : "v";
    else return null;
  } else if (roll < 0.94) {
    // freeze, thaw or re-time a hatch
    if (!tier.ice) return null;
    const t = pick(d.hatches);
    if (t.ice && rnd() < 0.4) delete t.ice;
    else t.ice = 1 + Math.floor(rnd() * 5);
  } else {
    // padlock or free a hatch, or move the key
    if (!tier.lock) return null;
    if (rnd() < 0.5) d.key = freeCell(d, rnd);
    else {
      const t = pick(d.hatches);
      if (t.locked) delete t.locked;
      else t.locked = true;
    }
  }
  tidy(d);
  // Keep a little bare floor so there is always somewhere to slide.
  if (d.w * d.h - taken(d).size < 3) return null;
  return fits(d, tier) ? d : null;
}

export function par(d: Draft, cap: number): { def: LevelDef; level: Level; moves: number; explored: number } | null {
  const def = toDef(d);
  if (!def) return null;
  let level: Level;
  try {
    level = parseLevel(def, 0);
  } catch {
    return null;
  }
  const r = solve(level, startState(level), cap);
  if (r.status !== "solved") return null;
  def.par = r.moves;
  return { def, level, moves: r.moves, explored: r.explored };
}

/**
 * How often careless play ruins the level. Play at random (but keen to drop chickens) until
 * half of them are down, then ask the solver whether the level can still be won. Returns the
 * share of such games that could not, from 0 to 1.
 */
export function traps(level: Level, rnd: () => number, games = 12, search = 20_000): number {
  let lost = 0;
  let judged = 0;
  for (let g = 0; g < games; g++) {
    let s: GameState = startState(level);
    const stopAt = Math.floor(level.chickens.length / 2);
    for (let i = 0; i < 250 && s.chickens.length > stopAt; i++) {
      const quiet: GameState[] = [];
      const drops: GameState[] = [];
      for (const t of s.hatches) {
        for (const dir of DIRS) {
          const out = step(level, s, t.id, dir);
          if (out) (out.dropped.length ? drops : quiet).push(out.state);
        }
      }
      const from = drops.length && (rnd() < 0.6 || !quiet.length) ? drops : quiet;
      if (!from.length) break;
      s = from[Math.floor(rnd() * from.length)];
    }
    if (s.chickens.length === 0) {
      judged++;
      continue;
    }
    const r = solve(level, s, search);
    if (r.status === "unknown") continue;
    judged++;
    if (r.status === "stuck") lost++;
  }
  return judged ? lost / judged : 0;
}


/**
 * Grow one level for the game: climb boards of `tier` towards `target` moves for at most
 * `budgetMs`, and keep the best board found. A board that careless play can ruin beats a
 * longer one that can't go wrong: once a board reaches the target, it is played carelessly a
 * few times, and the search goes on while time allows until one has traps. Returns null if
 * nothing solvable turned up.
 */
export function grow(tierName: string, seed: number, budgetMs: number, target: number): LevelDef | null {
  const chosen = TIERS.find((t) => t.name === tierName);
  if (!chosen) throw new Error(`no tier "${tierName}"`);
  const tier: Tier = { ...chosen, target };
  const rnd = mulberry32(seed);
  const until = Date.now() + budgetMs;
  let best: { def: LevelDef; moves: number; traps: number } | null = null;
  const worth = (b: { moves: number; traps: number }) => Math.min(b.moves, target) * (1 + b.traps) + b.moves / 100;
  while (Date.now() < until && !(best && best.moves >= target && best.traps > 0)) {
    const first = build(tier, rnd);
    let now = first && par(first, 15_000);
    if (!first || !now) continue;
    let draft = first;
    // Each climb gets a share of the time, so one dull board can't use it all.
    const climbUntil = Math.min(until, Date.now() + budgetMs / 3);
    while (now.moves < target && Date.now() < climbUntil) {
      const next = mutate(draft, tier, rnd);
      const scored = next && par(next, 30_000);
      if (next && scored && scored.moves >= now.moves) {
        draft = next;
        now = scored;
      }
    }
    // Only boards near the target are worth the time it takes to look for traps.
    const trapped = now.moves >= target * 0.75 ? traps(now.level, rnd, 6, 15_000) : 0;
    const found = { def: now.def, moves: now.moves, traps: trapped };
    if (!best || worth(found) > worth(best)) best = found;
  }
  return best && best.moves >= 2 ? best.def : null;
}
