// Looking back over a cleared level: which move first left the best line.
//
// Every position has a best total: the moves made to reach it, plus the fewest still needed
// from there. It starts at par and can only go up, so the positions still on course for par
// are all at the front of the game, and a binary search finds the last of them in a handful
// of searches. The move made from that position is the first one that cost anything.

import { step } from "./engine";
import type { SolveStep } from "./solver";
import type { GameState, Level } from "./types";

export interface Slip {
  /** The position the costly move was made from (an index into those given): the last still on course for par. */
  at: number;
  /** How many moves it cost: the best total from the next position, less par. Null when that couldn't be worked out. */
  cost: number | null;
}

/**
 * `positions` are boards a cleared game passed through, oldest first: the start, any in
 * between (one for each time a hatch was picked up, say), and the cleared board last. `rest`
 * says the fewest moves still needed from one of them, or null when it can't tell. Returns
 * null when the game was cleared in par, or when `rest` couldn't tell where it left it.
 */
export async function firstSlip(positions: readonly GameState[], par: number, rest: (state: GameState, index: number) => Promise<number | null>): Promise<Slip | null> {
  const last = positions.length - 1;
  if (last < 1 || positions[last].moves <= par) return null;
  const known = new Map<number, number | null>([[last, positions[last].moves]]);
  const total = async (i: number) => {
    if (!known.has(i)) {
      const more = await rest(positions[i], i);
      known.set(i, more === null ? null : positions[i].moves + more);
    }
    return known.get(i)!;
  };
  // The start is on course for par, by what par means; the end is not.
  let good = 0;
  let bad = last;
  while (bad - good > 1) {
    const mid = (good + bad) >> 1;
    const best = await total(mid);
    if (best === null) return null;
    if (best <= par) good = mid;
    else bad = mid;
  }
  const after = await total(bad);
  return { at: good, cost: after === null ? null : after - par };
}

/**
 * How many more moves these steps take from `state`, played by the rules (so going on with the
 * hatch moved last costs nothing). Null if they don't play through to a cleared board.
 */
export function movesToPlay(level: Level, state: GameState, steps: readonly SolveStep[]): number | null {
  let now = state;
  for (const s of steps) {
    const out = step(level, now, s.hatch, s.dir);
    if (!out) return null;
    now = out.state;
  }
  return now.chickens.length ? null : now.moves - state.moves;
}

/**
 * Where one hatch went over a run of steps: the square its corner started on, the squares it
 * passed through, and the hatch as it ended up. Null if the steps don't play.
 */
export function trace(level: Level, state: GameState, steps: readonly SolveStep[]): { from: { x: number; y: number }; path: { x: number; y: number }[]; end: GameState["hatches"][number] } | null {
  const first = steps.length ? state.hatches.find((t) => t.id === steps[0].hatch) : undefined;
  if (!first) return null;
  let now = state;
  let end = first;
  const path: { x: number; y: number }[] = [];
  for (const s of steps) {
    const out = step(level, now, s.hatch, s.dir);
    if (!out) return null;
    // A hatch that shut on this step is still listed among those that moved, where it ended up.
    const moved = out.moved.find((t) => t.id === first.id);
    if (moved) {
      end = moved;
      path.push({ x: moved.x, y: moved.y });
    }
    now = out.state;
  }
  return { from: { x: first.x, y: first.y }, path: path.slice(0, -1), end };
}
