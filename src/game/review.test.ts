import { describe, expect, it } from "vitest";
import { parseLevel, startState, step } from "./engine";
import { firstSlip, movesToPlay, trace } from "./review";
import { solve } from "./solver";
import type { SolveStep } from "./solver";
import type { Dir, GameState, Level } from "./types";

// Two hatches, each with one chicken straight above it: par is 2.
const level = parseLevel({ id: "t", name: "t", rows: ["r.b", "...", "..."], hatches: [{ color: "red", x: 0, y: 2, cap: 1 }, { color: "blue", x: 2, y: 2, cap: 1 }], par: 2 }, 0);

/** Play grabs (a hatch and the ways it slides), keeping the board at the start of each, and the last one. */
function play(l: Level, grabs: [number, Dir[]][]): GameState[] {
  const states = [startState(l)];
  for (const [id, dirs] of grabs) {
    let s = states[states.length - 1];
    for (const d of dirs) s = step(l, s, id, d)!.state;
    states.push(s);
  }
  return states;
}
const rest = (l: Level) => async (s: GameState) => {
  const r = solve(l, s, 50_000);
  return r.status === "solved" ? r.moves : null;
};

describe("firstSlip", () => {
  it("says nothing of a game cleared in par", async () => {
    const states = play(level, [[0, ["up", "up"]], [1, ["up", "up"]]]);
    expect(await firstSlip(states, level.par, rest(level))).toBeNull();
  });
  it("finds the first move that cost something, and what it cost", async () => {
    // Red goes one up and stops; blue clears; red has to be picked up again: 3 moves.
    const states = play(level, [[0, ["up"]], [1, ["up", "up"]], [0, ["up"]]]);
    expect(states[states.length - 1].moves).toBe(3);
    // Stopping short cost nothing yet (red could have gone on): leaving it for blue did.
    expect(await firstSlip(states, level.par, rest(level))).toEqual({ at: 1, cost: 1 });
  });
  it("counts going on with the same hatch as the same move", async () => {
    // Red in two grabs, back to back: still one move, and par.
    const states = play(level, [[0, ["up"]], [0, ["up"]], [1, ["up", "up"]]]);
    expect(await firstSlip(states, level.par, rest(level))).toBeNull();
  });
  it("points at the first of several slips", async () => {
    const states = play(level, [[1, ["left"]], [0, ["up"]], [1, ["right"]], [0, ["up"]], [1, ["up", "up"]]]);
    expect(states[states.length - 1].moves).toBe(5);
    // Blue wandering left and stopping cost nothing by itself; picking red up before blue had gone on did.
    const slip = await firstSlip(states, level.par, rest(level));
    expect(slip).toEqual({ at: 1, cost: 1 });
  });
  it("gives up when it can't tell, and asks only a few times", async () => {
    const grabs: [number, Dir[]][] = [];
    for (let i = 0; i < 8; i++) grabs.push([1, ["left"]], [0, ["up"]], [1, ["right"]], [0, ["down"]]);
    grabs.push([0, ["up", "up"]], [1, ["up", "up"]]);
    const states = play(level, grabs);
    let asked = 0;
    const counting = async (s: GameState) => {
      asked++;
      return rest(level)(s);
    };
    expect(await firstSlip(states, level.par, counting)).toMatchObject({ at: 1 });
    expect(asked).toBeLessThanOrEqual(7); // 35 positions: a binary search, not one question each
    expect(await firstSlip(states, level.par, async () => null)).toBeNull();
  });
});

describe("movesToPlay", () => {
  const steps: SolveStep[] = [{ hatch: 0, dir: "up" }, { hatch: 1, dir: "up" }, { hatch: 1, dir: "up" }];
  it("counts by the rules, so going on with the hatch moved last is free", () => {
    const [, mid] = play(level, [[0, ["up"]]]);
    expect(movesToPlay(level, mid, steps)).toBe(1);
    expect(movesToPlay(level, { ...mid, lastHatch: 1 }, steps)).toBe(2);
  });
  it("is null when the steps don't clear the board", () => {
    expect(movesToPlay(level, startState(level), steps)).toBeNull();
    expect(movesToPlay(level, startState(level), [{ hatch: 0, dir: "left" }])).toBeNull();
  });
});

describe("trace", () => {
  it("follows a hatch square by square, to where it ended up, shut or not", () => {
    expect(trace(level, startState(level), [{ hatch: 0, dir: "right" }, { hatch: 0, dir: "up" }])).toMatchObject({ from: { x: 0, y: 2 }, path: [{ x: 1, y: 2 }], end: { x: 1, y: 1, left: 1 } });
    expect(trace(level, startState(level), [{ hatch: 0, dir: "up" }, { hatch: 0, dir: "up" }])).toMatchObject({ path: [{ x: 0, y: 1 }], end: { x: 0, y: 0, left: 0 } });
    expect(trace(level, startState(level), [{ hatch: 0, dir: "left" }])).toBeNull();
  });
});
