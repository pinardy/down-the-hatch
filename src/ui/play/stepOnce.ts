import { step } from "../../game/engine";
import { DIRS } from "../../game/types";
import type { Dir, GameState, Level, StepResult } from "../../game/types";

const seen = new WeakMap<Level, WeakMap<GameState, Map<number, StepResult | null>>>();

/**
 * `step`, worked out once for each board, hatch and way. A drag asks the same questions on
 * every movement of the finger (is the way ahead open? may it turn here?), and the answers
 * only change when the board does. Boards are never changed in place, so they can be the key.
 */
export function stepOnce(level: Level, state: GameState, hatchId: number, dir: Dir): StepResult | null {
  let boards = seen.get(level);
  if (!boards) seen.set(level, (boards = new WeakMap()));
  let answers = boards.get(state);
  if (!answers) boards.set(state, (answers = new Map()));
  const key = hatchId * DIRS.length + DIRS.indexOf(dir);
  let out = answers.get(key);
  if (out === undefined) answers.set(key, (out = step(level, state, hatchId, dir)));
  return out;
}
