// Layered hatches.
import { describe, expect, it } from "vitest";
import { blockedBy, parseLevel, startState, step } from "./engine";
import { solve } from "./solver";
import type { Dir, GameState, Level, LevelDef } from "./types";

const level = (rows: string[], hatches: LevelDef["hatches"], extra: Partial<LevelDef> = {}) => parseLevel({ id: "t", name: "t", rows, hatches, par: 1, ...extra }, 0);
const go = (l: Level, s: GameState, id: number, ...dirs: Dir[]) => {
  for (const d of dirs) {
    const out = step(l, s, id, d);
    if (!out) throw new Error(`${id} ${d} refused: ${JSON.stringify(blockedBy(l, s, id, d))}`);
    s = out.state;
  }
  return s;
};

describe("layered hatches", () => {
  const l = level(["rb.", "..."], [{ color: "red", x: 0, y: 1, cap: 1, next: { color: "blue", cap: 1 } }]);
  it("take their top colour first, then lift off and leave the hatch underneath", () => {
    const out = step(l, startState(l), 0, "up")!;
    expect(out.shut).toEqual([]);
    expect(out.peeled).toMatchObject([{ id: 0, color: "red", left: 0, x: 0, y: 0 }]);
    expect(out.peeled[0].next).toBeUndefined();
    expect(out.state.hatches).toMatchObject([{ id: 0, color: "blue", left: 1 }]);
    expect(out.state.hatches[0].next).toBeUndefined();
    const end = step(l, out.state, 0, "right")!;
    expect(end.shut).toHaveLength(1);
    expect(end.state.chickens).toEqual([]);
  });
  it("can't take the colour underneath while the top is still on", () => {
    const s = go(l, startState(l), 0, "right");
    expect(blockedBy(l, s, 0, "up")).toEqual({ kind: "chicken", id: 1, hatch: 0 });
  });
  it("judge the chickens of one step by the colour on top", () => {
    // A two-square hatch sliding under a red and a blue chicken at once: the blue one is in the way.
    const m = level(["rb", ".."], [{ color: "red", x: 0, y: 1, w: 2, cap: 1, next: { color: "blue", cap: 1 } }]);
    expect(blockedBy(m, startState(m), 0, "up")).toEqual({ kind: "chicken", id: 1, hatch: 0 });
    expect(solve(m, startState(m), 10_000).status).toBe("stuck");
  });
  it("count all their room, and each layer's colour", () => {
    expect(() => level(["rr.", "..."], [{ color: "red", x: 0, y: 1, cap: 1, next: { color: "blue", cap: 1 } }])).toThrow(/2 red chickens but room for 1/);
    expect(() => level(["rb.", "..."], [{ color: "red", x: 0, y: 1, cap: 1, next: { color: "blue", cap: 2 } }])).toThrow(/2 chickens but room for 3/);
    expect(() => level(["rb.", "..."], [{ color: "red", x: 0, y: 1, cap: 1, next: { color: "blue", cap: 0 } }])).toThrow(/nothing underneath/);
  });
  it("stay frozen by the chickens dropped, and can thaw on their own lower layer's account", () => {
    // Frozen until one has dropped: the other hatch has to go first.
    const m = level(["rb.", "..t"], [{ color: "red", x: 0, y: 1, cap: 1, ice: 1, next: { color: "blue", cap: 1 } }, { color: "teal", x: 1, y: 1, cap: 1 }]);
    expect(blockedBy(m, startState(m), 0, "up")).toEqual({ kind: "ice", hatch: 0 });
    expect(solve(m, startState(m), 10_000)).toMatchObject({ status: "solved", moves: 2 });
    expect(() => level(["rb.", "..."], [{ color: "red", x: 0, y: 1, cap: 1, ice: 1, next: { color: "blue", cap: 1 } }])).toThrow(/can never thaw/);
  });
  it("take paint on the layer that is showing, and the layer underneath keeps its own colour", () => {
    const m = level(["4bt", "..."], [{ color: "red", x: 0, y: 1, cap: 1, next: { color: "teal", cap: 1 } }]);
    const out = step(m, startState(m), 0, "up")!;
    expect(out.painted).toMatchObject([{ color: "blue" }]);
    expect(out.state.hatches).toMatchObject([{ color: "blue", left: 1, next: { color: "teal", left: 1 } }]);
    const s = go(m, out.state, 0, "right");
    expect(s.hatches).toMatchObject([{ color: "teal", left: 1 }]);
    expect(go(m, s, 0, "right").chickens).toEqual([]);
  });
  it("are too thick for a blade until the top has gone", () => {
    const m = level(["/rb", "..b"], [{ color: "red", x: 0, y: 1, w: 2, cap: 1, next: { color: "blue", cap: 2 } }]);
    const kept = step(m, startState(m), 0, "up")!; // onto the blade with the top still on, though this step fills it
    expect(kept.split).toBe(false);
    expect(kept.peeled).toHaveLength(1);
    const n = level(["r./", "..b", "..b"], [{ color: "red", x: 0, y: 1, w: 2, cap: 1, next: { color: "blue", cap: 2 } }]);
    const s = go(n, startState(n), 0, "up"); // the top fills and lifts
    expect(step(n, s, 0, "right")!.split).toBe(true);
  });
  it("are told apart by the solver before and after the top lifts", () => {
    // Red on top of red: the same colour and room before and after, but a different position.
    const m = level(["r.r", "..."], [{ color: "red", x: 1, y: 1, cap: 1, next: { color: "red", cap: 1 } }]);
    expect(solve(m, startState(m), 10_000)).toMatchObject({ status: "solved", moves: 1 });
  });
});
