import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { blockedBy, eggsFor, heldBy, isWon, moverOf, startState, twoEggLimit } from "../game/engine";
import { boardKey, knownWay } from "../game/known";
import { firstSlip, movesToPlay, trace } from "../game/review";
import { DIRS } from "../game/types";
import type { Dir, GameState, Level } from "../game/types";
import { buzz, sfx, unlockAudio } from "../sfx";
import { Board } from "./Board";
import type { BumpFx, DropFx, HintFx, ShutFx } from "./Board";
import { EggArt, GearArt, HardArt, PAINT } from "./art";
import { lastWinnableInBackground, solveInBackground } from "./solving";
import type { SolveResult } from "../game/solver";
import { Guide } from "./Guide";
import { EndSheet } from "./play/EndSheet";
import { allowance, dirIndex, DROP_MS, EGG_LAND_MS, HINT_SEARCH, peek, REPLAY_STEP_MS, REPLAY_TURN_MS, restore, REWIND_DEADLINE_MS, LIFT_MS, SHUT_MS, STUCK_NOTE, STUCK_SEARCH, THINK_AFTER_MS, whyBlocked } from "./play/model";
import type { Phase } from "./play/model";
import { useBoardSize } from "./play/useBoardSize";
import { useDemo } from "./play/useDemo";
import { useDrag } from "./play/useDrag";
import { stepOnce } from "./play/stepOnce";
import { useNewPieces } from "./play/useNewPieces";
import { newlyUnlocked } from "./rewards";
import type { Reward, Tally } from "./rewards";
import { loadInPlay, saveInPlay } from "./storage";
import type { Cleared, Settings } from "./storage";

interface Props {
  level: Level;
  /** The line above the level's name: its chapter and place in it, or "Daily coop". */
  where: string;
  best: Cleared | undefined;
  /** Where an unfinished attempt is kept, so leaving doesn't lose it. None for home-made coops. */
  saveId?: string;
  /** A daily coop: its result can be shared. */
  daily?: boolean;
  /** A past day's daily coop, caught up on late. */
  late?: boolean;
  /** A link to this coop, for sharing a result on a home-made coop someone sent. */
  shareLink?: string;
  /** Clearing this level now finishes its chapter for the first time: the chapter's name and size. */
  finishesChapter?: { name: string; levels: number } | null;
  /** Clearing this level now clears every numbered level for the first time: how many there are. */
  finishesGame?: { levels: number } | null;
  /** The chapter the next level starts, when it is a different one. */
  nextChapter?: string | null;
  settings: Settings;
  /** Everything earned so far, for announcing rewards this win unlocks. */
  tally: Tally;
  /** What the way out is called: back to the level list, or to the editor. */
  backLabel?: string;
  /**
   * `solo` when the level was cleared without a hint and without having watched the solution;
   * `clock` when it was cleared inside the time with Race the clock on; `again` when this clear
   * picked up part-way through an earlier one (see the look back), so it is the same board twice.
   */
  onCleared: (moves: number, solo: boolean, clock: boolean, hard: boolean, again: boolean) => void;
  onNext: (() => void) | null;
  /** What the way on is called, when it isn't "Next level". */
  nextLabel?: string;
  onLevels: () => void;
  /** Open the settings and rewards sheet. */
  onSettings: () => void;
  /** Put on a reward this win unlocked. */
  onWear: (r: Reward) => void;
  /** A board of the weekly gauntlet: the moves the run has left, and what to do if they run out. */
  budget?: { left: number; onOut: () => void };
}


export function Play({ level, where, best, saveId, daily = false, late = false, shareLink, finishesChapter = null, finishesGame = null, nextChapter = null, nextLabel, settings, tally, backLabel = "Levels", onCleared, onNext, onLevels, onSettings, onWear, budget }: Props) {
  // Milestones as they stood when the level opened: winning changes the props that say them.
  const milestone = useRef({ chapter: finishesChapter, game: finishesGame }).current;
  // What was earned before this level was played: rewards between then and now are new.
  const tallyAtStart = useRef(tally).current;
  const unlocked = newlyUnlocked(tallyAtStart, tally);
  // A board left part-way through last time, picked up again.
  const [resumed] = useState(() => (saveId ? restore(level, loadInPlay(saveId)) : null));
  const [game, setGame] = useState<GameState>(() => resumed?.game ?? startState(level));
  const gameRef = useRef(game);
  const history = useRef<GameState[]>(resumed?.history ?? []);
  /** The slides that led to the board, and where each undo goes back to: what is saved. */
  const trail = useRef<{ log: [number, number][]; marks: number[] }>({ log: resumed ? [...resumed.saved.log] : [], marks: resumed ? [...resumed.saved.marks] : [] });
  const [canUndo, setCanUndo] = useState(history.current.length > 0);
  /** True between picking a hatch up and its first step, so one drag is one undo. */
  const fresh = useRef(false);
  const fxKey = useRef(0);
  const streak = useRef(0);
  // Which eggs have shown their chicken. Kept through undo and restart: you can't unsee it.
  const [seen, setSeen] = useState<ReadonlySet<number>>(() => new Set(resumed?.saved.seen ?? []));
  const seenRef = useRef(seen);
  const [drops, setDrops] = useState<DropFx[]>([]);
  const [shuts, setShuts] = useState<ShutFx[]>([]);
  const [hint, setHint] = useState<HintFx | null>(null);
  const [bump, setBump] = useState<BumpFx | null>(null);
  /** The refusal already shown for this grab, so pushing on against it doesn't repeat it. */
  const bumped = useRef<string | null>(null);
  // Pieces on this board the player hasn't met before get a line saying what they do.
  const firstMeeting = useNewPieces(level);
  const [notice, setNotice] = useState<{ text: string; warn: boolean } | null>(() =>
    resumed ? { text: "Picked up where you left off. Start over for a fresh go.", warn: false } : firstMeeting ? { text: firstMeeting, warn: false } : null,
  );
  /** The level can no longer be won from here: Hint gives way to Rewind. */
  const [stuck, setStuck] = useState(false);
  /** The piece guide is open. */
  const [guide, setGuide] = useState(false);
  /** The solver has been asked something and is taking long enough to say so. */
  const [thinking, setThinking] = useState(false);
  const asking = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // Help taken. A hint counts against this run only; having watched the solution counts for as
  // long as the level stays open.
  const hinted = useRef(resumed?.saved.hinted ?? false);
  const watched = useRef(false);
  const [wonSolo, setWonSolo] = useState(false);
  const [wonClock, setWonClock] = useState(false);
  /** True while the best solution is playing itself: steps then leave no undo and win nothing. */
  const replaying = useRef(false);
  const replayTimer = useRef<number | null>(null);
  const stopReplay = useCallback(() => {
    if (replayTimer.current !== null) window.clearTimeout(replayTimer.current);
    replayTimer.current = null;
    replaying.current = false;
  }, []);
  useEffect(() => stopReplay, [stopReplay]);
  const clearNote = useCallback(() => {
    setNotice(null);
    setStuck(false);
  }, []);
  const markStuck = useCallback(() => {
    setStuck(true);
    const fox = gameRef.current.lost;
    setNotice({
      text: settings.hard ? `${fox ? "The fox got a chicken" : "There’s no way to clear the coop from here"}. Start over to try again.` : fox ? "The fox got a chicken. Rewind goes back to before it could." : STUCK_NOTE,
      warn: true,
    });
  }, [settings.hard]);
  /** What the solver has found about positions this game passed through: winnable or lost. */
  const verdicts = useRef(new WeakMap<GameState, boolean>());
  /** Full answers already found for positions this game passed through, so a hint needn't search again. */
  const solutions = useRef(new WeakMap<GameState, SolveResult>());
  /** The level's stored best solution, position by position: answers there need no search. */
  const way = useMemo(() => knownWay(level), [level]);
  /** Undo or rewind used on this attempt: the clear doesn't count as a hard-mode clear. */
  const helped = useRef(false);
  const [wonHard, setWonHard] = useState(false);
  const [phase, setPhase] = useState<Phase>("playing");
  /**
   * Looking back over a clear that took more than par: the game as it was played (the board
   * before each time a hatch was picked up, and the cleared one), and, once it has been worked
   * out, the move that first cost something.
   */
  const played = useRef<{ states: GameState[]; log: [number, number][]; marks: number[] } | null>(null);
  const [slip, setSlip] = useState<{ at: number; cost: number | null; move: number } | null>(null);
  /** Counts the look backs started, so an answer for a game since left behind is dropped. */
  const looking = useRef(0);
  /** This attempt picked up from the look back at an earlier clear. */
  const retried = useRef(false);
  const lookBack = useCallback(
    (game: { states: GameState[]; log: [number, number][]; marks: number[] }) => {
      played.current = game;
      const run = ++looking.current;
      const rest = async (state: GameState) => {
        // Still on the stored best path, and at par by it: nothing to search for.
        const onWay = way?.get(boardKey(state));
        const along = onWay?.status === "solved" ? movesToPlay(level, state, onWay.steps) : null;
        if (along !== null && state.moves + along <= level.par) return along;
        // The check after each move has usually answered already. (An answer taken from the stored
        // path has searched nothing, and counts moves from that path's last hatch, not this game's.)
        const found = solutions.current.get(state);
        if (found?.status === "solved" && found.explored > 0) return found.moves;
        if (looking.current !== run) return null;
        const answer = await solveInBackground(level, state, HINT_SEARCH, true);
        if (answer.status !== "unknown") solutions.current.set(state, answer);
        return answer.status === "solved" ? answer.moves : null;
      };
      void firstSlip(game.states, level.par, rest).then((found) => {
        if (found && alive.current && looking.current === run) setSlip({ ...found, move: game.states[found.at + 1].moves });
      });
    },
    [level, way],
  );
  const [secondsLeft, setSecondsLeft] = useState(() => resumed?.saved.seconds || allowance(level));
  const secondsRef = useRef(secondsLeft);
  secondsRef.current = secondsLeft;
  const started = game.moves > 0;

  // Keep the board as it stands, so leaving the level (or the phone closing the tab) loses nothing.
  const save = useCallback(() => {
    if (!saveId || replaying.current) return;
    const { log, marks } = trail.current;
    if (!log.length || isWon(gameRef.current)) return saveInPlay(saveId, null);
    saveInPlay(saveId, { log, marks, seen: [...seenRef.current], hinted: hinted.current, at: Date.now(), ...(settings.clock ? { seconds: secondsRef.current } : {}) });
  }, [saveId, settings.clock]);
  useEffect(() => {
    if (phase === "playing") save();
  }, [game, phase, save]);
  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && phase === "playing" && save();
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [phase, save]);

  const commit = useCallback((next: GameState) => {
    gameRef.current = next;
    setGame(next);
  }, []);

  /** Try one step. Plays its effects and returns whether the hatch moved. */
  const tryStep = useCallback(
    (hatchId: number, dir: Dir): boolean => {
      const before = gameRef.current;
      const out = stepOnce(level, before, hatchId, dir);
      if (!out) return false;
      if (fresh.current && !replaying.current) {
        history.current.push(before);
        trail.current.marks.push(trail.current.log.length);
        setCanUndo(true);
        fresh.current = false;
        streak.current = 0;
      }
      if (!replaying.current) trail.current.log.push([hatchId, dirIndex(dir)]);
      if (out.dropped.length) {
        const added = out.dropped.map((chicken) => ({ key: ++fxKey.current, chicken }));
        setDrops((d) => [...d, ...added]);
        const keys = new Set(added.map((a) => a.key));
        window.setTimeout(() => setDrops((d) => d.filter((x) => !keys.has(x.key))), DROP_MS);
        sfx.cluck(streak.current++);
        // A firmer tap when the hatch fills and shuts.
        buzz(out.shut.length ? 24 : 12);
      } else {
        sfx.slide();
      }
      for (const hatch of out.shut) {
        const shutKey = ++fxKey.current;
        setShuts((s) => [...s, { key: shutKey, hatch }]);
        window.setTimeout(() => setShuts((s) => s.filter((x) => x.key !== shutKey)), SHUT_MS);
        window.setTimeout(() => sfx.shut(), 120);
      }
      for (const hatch of out.peeled) {
        const liftKey = ++fxKey.current;
        setShuts((s) => [...s, { key: liftKey, hatch, lift: true }]);
        window.setTimeout(() => setShuts((s) => s.filter((x) => x.key !== liftKey)), LIFT_MS);
        window.setTimeout(() => sfx.lift(), 120);
      }
      if (out.broke.length) {
        sfx.crack();
        buzz(20);
      }
      if (out.tookKey) sfx.key();
      if (out.slid) sfx.whoosh();
      if (out.pushed.length) sfx.scrape();
      if (out.turned.length) window.setTimeout(() => sfx.swivel(), 60);
      if (out.burrowed) sfx.pop();
      if (out.hopped.length) window.setTimeout(() => sfx.flap(), 80);
      if (out.flipped) sfx.clunk();
      if (out.bogged) sfx.squelch();
      if (out.boomed) sfx.boom();
      if (out.split) sfx.snip();
      if (out.woke) window.setTimeout(() => sfx.peep(), 60);
      if (out.caught) sfx.yip();
      if (out.painted.length) sfx.splash();
      if (out.gate) window.setTimeout(() => sfx.gate(out.gate === "opened"), 60);
      // Anything that was frozen or padlocked and now is not has just come free.
      if (out.state.hatches.some((t) => !heldBy(level, out.state, t) && heldBy(level, before, t))) window.setTimeout(() => sfx.free(), 140);
      commit(out.state);
      const now = out.moved.reduce((seen, hatch) => peek(out.state, hatch, seen), seenRef.current);
      if (now !== seenRef.current) {
        seenRef.current = now;
        setSeen(now);
        sfx.peep();
      }
      setHint(null);
      setBump(null);
      clearNote();
      if (out.caught) markStuck();
      if (isWon(out.state) && !replaying.current) {
        const solo = !hinted.current && !watched.current;
        const hard = settings.hard && solo && !helped.current;
        const onTime = settings.clock && secondsRef.current > 0;
        if (saveId) saveInPlay(saveId, null);
        if (out.state.moves > level.par) lookBack({ states: [...history.current, out.state], log: [...trail.current.log], marks: [...trail.current.marks] });
        window.setTimeout(() => {
          setWonSolo(solo);
          setWonClock(onTime);
          setWonHard(hard);
          setPhase("won");
          const earned = eggsFor(out.state.moves, level.par);
          for (let i = 0; i < earned; i++) window.setTimeout(() => sfx.egg(i), 320 + i * EGG_LAND_MS);
          window.setTimeout(() => (earned === 3 ? sfx.win() : sfx.done()), 320 + earned * EGG_LAND_MS);
          onCleared(out.state.moves, solo, onTime, hard, retried.current);
        }, DROP_MS + 120);
      }
      return true;
    },
    [level, commit, onCleared, clearNote, saveId, settings.clock, settings.hard, markStuck, lookBack],
  );

  /** A slide was refused: show what is in the way, once per grab and direction. */
  const refuse = useCallback(
    (hatchId: number, dir: Dir) => {
      const tag = `${hatchId}:${dir}`;
      if (bumped.current === tag) return;
      bumped.current = tag;
      const now = gameRef.current;
      const why = blockedBy(level, now, hatchId, dir);
      if (!why) return;
      sfx.bump();
      buzz(8);
      const key = ++fxKey.current;
      setBump({ key, hatch: hatchId, dir, why });
      window.setTimeout(() => setBump((b) => (b?.key === key ? null : b)), 450);
      const text = whyBlocked(level, now, why);
      if (text) setNotice((n) => (n?.warn ? n : { text, warn: false }));
    },
    [level],
  );

  const { held, aim, hold, grab, dragTo, release, nudge } = useDrag({ level, gameRef, tryStep, refuse, fresh, bumped });
  const { stageRef, cell } = useBoardSize(level, !!held);

  const undo = () => {
    const prev = history.current.pop();
    if (!prev) return;
    helped.current = true;
    trail.current.log.length = trail.current.marks.pop() ?? 0;
    commit(prev);
    hold(null);
    setCanUndo(history.current.length > 0);
    setHint(null);
    clearNote();
  };

  const restart = () => {
    stopReplay();
    hinted.current = false;
    helped.current = false;
    retried.current = false;
    looking.current++;
    played.current = null;
    setSlip(null);
    history.current = [];
    trail.current = { log: [], marks: [] };
    setCanUndo(false);
    commit(startState(level));
    hold(null);
    setHint(null);
    clearNote();
    setDrops([]);
    setShuts([]);
    setSecondsLeft(allowance(level));
    setPhase("playing");
  };

  /**
   * Wait for the solver, showing "Thinking" if it is slow. Returns null if the player moved,
   * left the level or asked again in the meantime: the answer is then for a board that is gone.
   */
  const consult = async <T,>(job: (now: GameState) => Promise<T>): Promise<{ now: GameState; answer: T } | null> => {
    if (asking.current) return null;
    asking.current = true;
    const now = gameRef.current;
    const slow = window.setTimeout(() => setThinking(true), THINK_AFTER_MS);
    try {
      const answer = await job(now);
      return alive.current && gameRef.current === now ? { now, answer } : null;
    } finally {
      window.clearTimeout(slow);
      asking.current = false;
      if (alive.current) setThinking(false);
    }
  };

  /** The board the last hint named a hatch on: a second press there shows the way. */
  const nudged = useRef<GameState | null>(null);
  const showHint = async () => {
    unlockAudio();
    // The check after each move (or on opening the level) has usually answered already.
    const here = gameRef.current;
    const ready = solutions.current.get(here) ?? way?.get(boardKey(here));
    const got = ready && !asking.current ? { now: here, answer: ready } : await consult((now) => solveInBackground(level, now, HINT_SEARCH));
    if (!got) return;
    const { now, answer } = got;
    if (answer.status !== "unknown") {
      verdicts.current.set(now, answer.status === "solved");
      solutions.current.set(now, answer);
    }
    if (answer.status === "stuck") return markStuck();
    if (answer.status === "unknown" || !answer.steps.length) return setNotice({ text: "Too many chickens to see a way through yet. Drop a few and ask again.", warn: true });
    const first = answer.steps[0].hatch;
    const hatch = now.hatches.find((t) => t.id === first)!;
    const path: { x: number; y: number }[] = [];
    let { x, y } = hatch;
    for (const s of answer.steps) {
      if (s.hatch !== first) break;
      x += s.dir === "left" ? -1 : s.dir === "right" ? 1 : 0;
      y += s.dir === "up" ? -1 : s.dir === "down" ? 1 : 0;
      path.push({ x, y });
    }
    hinted.current = true;
    const fx = { key: ++fxKey.current, from: { x: hatch.x, y: hatch.y }, ghost: { ...hatch, x, y }, path: path.slice(0, -1) };
    // Two steps: first only which hatch to move, so the player can still work out where it
    // goes. Asking again on the same board shows the way.
    if (nudged.current !== now) {
      nudged.current = now;
      setHint({ ...fx, gentle: true });
      const twin = now.hatches.some((t) => t !== hatch && t.color === hatch.color);
      setNotice({ text: `Try moving the ${twin ? "glowing " : ""}${PAINT[hatch.color].name} hatch. Press Show where to see where it goes.`, warn: false });
      save();
      return;
    }
    setHint(fx);
    const back = x === hatch.x && y === hatch.y;
    setNotice({ text: back ? "Slide the glowing hatch out along the dots, then back where it was." : "Slide the glowing hatch along the dots to the outline.", warn: false });
    save();
  };

  /** Put the board back to the start and play the best solution through, one slide at a time. */
  const watch = async () => {
    restart();
    watched.current = true;
    replaying.current = true;
    streak.current = 0;
    setPhase("replay");
    const start = startState(level);
    const answer = way?.get(boardKey(start)) ?? (await solveInBackground(level, start, HINT_SEARCH * 2));
    if (!alive.current || !replaying.current) return; // stopped, or left, while the solver was thinking
    if (answer.status !== "solved") {
      stopReplay();
      setPhase("playing");
      return setNotice({ text: "Couldn’t work out the best solution this time. Try a hint instead.", warn: true });
    }
    const steps = answer.steps;
    let at = 0;
    const tick = () => {
      if (!alive.current || !replaying.current) return;
      if (at === steps.length) {
        replaying.current = false;
        replayTimer.current = window.setTimeout(() => alive.current && setPhase("shown"), DROP_MS + 350);
        return;
      }
      const s = steps[at++];
      tryStep(s.hatch, s.dir);
      replayTimer.current = window.setTimeout(tick, at < steps.length && steps[at].hatch !== s.hatch ? REPLAY_TURN_MS : REPLAY_STEP_MS);
    };
    replayTimer.current = window.setTimeout(tick, 600);
  };

  /** Undo as far as it takes to reach a position that can still be won, and no further. */
  const rewind = async () => {
    const got = await consult((now) => {
      const states = [...history.current, now];
      return lastWinnableInBackground(level, states, HINT_SEARCH, states.map((s) => verdicts.current.get(s) ?? null), REWIND_DEADLINE_MS);
    });
    if (!got) return;
    const states = [...history.current, got.now];
    const target = states[got.answer];
    verdicts.current.set(target, true);
    helped.current = true;
    history.current = states.slice(0, got.answer);
    if (got.answer < trail.current.marks.length) {
      trail.current.log.length = trail.current.marks[got.answer];
      trail.current.marks = trail.current.marks.slice(0, got.answer);
    }
    commit(target);
    hold(null);
    setCanUndo(history.current.length > 0);
    setHint(null);
    setStuck(false);
    const back = got.now.moves - target.moves;
    setNotice({
      text:
        target.moves === 0
          ? "Back to the start. Try a different first move this time."
          : back > 0
            ? `Back ${back} ${back === 1 ? "move" : "moves"}. The coop can still be cleared from here.`
            : // Still the same move: the hatch slid one square too far, or a square the wrong way.
              "Back part of the way through your last move. The coop can still be cleared from here.",
      warn: false,
    });
  };

  /** After a clear over par: put the board back to just before the move that first cost something, and show that move. */
  const review = () => {
    const was = played.current;
    if (!was || !slip) return;
    const from = was.states[slip.at];
    const steps = was.log.slice(was.marks[slip.at], was.marks[slip.at + 1] ?? was.log.length).map(([hatch, d]) => ({ hatch, dir: DIRS[d] }));
    const went = trace(level, from, steps);
    commit(from);
    hold(null);
    setDrops([]);
    setShuts([]);
    setHint(went ? { key: ++fxKey.current, from: went.from, ghost: went.end, path: went.path, yours: true } : null);
    setStuck(false);
    // How par was still on, where a best way from this board is known: said without giving the move away.
    const onWay = way?.get(boardKey(from));
    const best = onWay?.status === "solved" && movesToPlay(level, from, onWay.steps) === level.par - from.moves ? onWay : solutions.current.get(from);
    const lead = best?.status === "solved" && (best === onWay || best.explored > 0) && best.steps.length ? from.hatches.find((t) => t.id === best.steps[0].hatch) : undefined;
    const mine = steps.length ? from.hatches.find((t) => t.id === steps[0].hatch) : undefined;
    const how =
      !lead || !mine
        ? "Par was still on from this board."
        : moverOf(lead) === moverOf(mine)
          ? "Par was still on: right hatch, wrong place."
          : moverOf(lead) === from.lastHatch
            ? "Par was still on, by carrying on with the hatch you’d just moved."
            : "Par was still on, starting with a different hatch.";
    const cost = slip.cost ? ` (${slip.cost} ${slip.cost === 1 ? "move" : "moves"})` : "";
    setNotice({ text: `Move ${slip.move} was the first to cost you${cost}: the glowing hatch went to the red outline. ${how}`, warn: false });
    setPhase("review");
  };
  /** Back from the look back to the sheet for the clear it was about. */
  const endReview = () => {
    const was = played.current;
    if (!was) return;
    commit(was.states[was.states.length - 1]);
    setHint(null);
    clearNote();
    setPhase("won");
  };
  /** Play on from the board the look back is showing. The clear that follows has had help: no star, no flame. */
  const retry = () => {
    const was = played.current;
    if (!was || !slip) return;
    history.current = was.states.slice(0, slip.at);
    trail.current = { log: was.log.slice(0, was.marks[slip.at]), marks: was.marks.slice(0, slip.at) };
    hinted.current = true;
    helped.current = true;
    retried.current = true;
    looking.current++;
    played.current = null;
    const move = slip.move;
    setSlip(null);
    commit(was.states[slip.at]);
    setCanUndo(history.current.length > 0);
    setHint(null);
    setPhase("playing");
    setNotice({ text: `Back to before move ${move}. Par is still on from here: try it another way.`, warn: false });
  };

  // Levels that introduce something show a hand making the first move, while the player hasn't touched the board.
  const demo = useDemo(level, best);

  // A little after each move, check quietly whether the level can still be cleared.
  useEffect(() => {
    // From the opening position too, so that the first hint is ready when asked for.
    if (phase !== "playing" || isWon(game)) return;
    // On the stored best path: known to be winnable, and the way is known too.
    const onPath = way?.get(boardKey(game));
    if (onPath) {
      verdicts.current.set(game, true);
      solutions.current.set(game, onPath);
      return;
    }
    let stale = false;
    const id = window.setTimeout(() => {
      void solveInBackground(level, game, STUCK_SEARCH, true).then((answer) => {
        // Remembered either way: Rewind can start from what is already known.
        if (answer.status !== "unknown") {
          verdicts.current.set(game, answer.status === "solved");
          solutions.current.set(game, answer);
        }
        if (!stale && alive.current && gameRef.current === game && answer.status === "stuck") markStuck();
      });
    }, 450);
    return () => {
      stale = true;
      window.clearTimeout(id);
    };
  }, [game, level, phase, markStuck, way]);

  // A gauntlet run ends the moment its moves are spent: undo can't buy them back.
  const outOfMoves = budget && phase === "playing" && game.moves > budget.left;
  const onOut = useRef(budget?.onOut);
  onOut.current = budget?.onOut;
  useEffect(() => {
    if (outOfMoves) onOut.current?.();
  }, [outOfMoves]);

  // The optional countdown starts on the first move.
  useEffect(() => {
    // Reading the piece guide doesn't cost time.
    if (!settings.clock || !started || phase !== "playing" || guide) return;
    const id = window.setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(id);
  }, [settings.clock, started, phase, guide]);
  useEffect(() => {
    if (settings.clock && secondsLeft === 0 && phase === "playing") {
      setPhase("timeup");
      sfx.lose();
    }
  }, [secondsLeft, settings.clock, phase]);

  const eggs = eggsFor(game.moves, level.par);
  const limit = twoEggLimit(level.par);
  // What the line under the board says when nothing more pressing needs saying.
  const standing =
    phase === "replay" || phase === "shown"
      ? `The best solution: ${level.par} ${level.par === 1 ? "move" : "moves"}.`
      : phase === "review"
      ? `Before move ${slip?.move ?? game.moves + 1}: par was still on from here.`
      : game.moves > limit
      ? "One egg from here. Start over to try for all three."
      : game.moves > level.par
        ? `Over par. Finish in ${limit} moves or fewer to keep two eggs.`
          : (level.tip ?? (late && game.moves === 0 ? "A day you missed. It earns eggs and counts towards rewards, but not the streak." : best ? `Your best: ${best.moves} ${best.moves === 1 ? "move" : "moves"}.` : "A move is one hatch, slid as far as you like."));

  const clock = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`;

  return (
    <main className="screen play">
      <header className="play__top">
        <div className="play__nav">
          <button type="button" className="btn btn--quiet" onClick={onLevels}>
            {backLabel}
          </button>
          <button type="button" className="btn btn--quiet play__help" onClick={() => setGuide(true)} aria-label="What the pieces do">
            ?
          </button>
          <button type="button" className="btn btn--quiet play__help" onClick={onSettings} aria-label="Settings and rewards">
            <GearArt />
          </button>
        </div>
        <h1 className="play__title">
          <span className="play__number">
            {where}
          </span>
          {level.name}
          {/* The eggs this run would earn if it finished now. They go as the moves pass par. */}
          <span className="play__eggs" role="img" aria-label={`On course for ${eggs} of 3 eggs`}>
            {[1, 2, 3].map((n) => (
              <EggArt key={n} earned={n <= eggs} />
            ))}
          </span>
        </h1>
        <dl className="stats">
          {settings.clock && (
            <div className={secondsLeft <= 10 && started ? "stat stat--hot" : "stat"}>
              <dt>Time</dt>
              <dd>{clock}</dd>
            </div>
          )}
          <div className="stat">
            <dt>Moves</dt>
            <dd>{game.moves}</dd>
          </div>
          <div className="stat">
            <dt>Par</dt>
            <dd>{level.par}</dd>
          </div>
          {budget && (
            <div className={budget.left - game.moves <= 3 ? "stat stat--hot" : "stat"}>
              <dt>Left</dt>
              <dd>{Math.max(0, budget.left - game.moves)}</dd>
            </div>
          )}
        </dl>
      </header>

      <div className="play__stage" ref={stageRef}>
        <Board
          level={level}
          game={game}
          cell={cell}
          drops={drops}
          shuts={shuts}
          hint={hint}
          bump={bump}
          demo={demo && game.moves === 0 && !held && phase === "playing" ? demo : null}
          seen={seen}
          locked={phase !== "playing"}
          held={held}
          aim={aim}
          onGrab={grab}
          onDrag={dragTo}
          onRelease={release}
          onNudge={nudge}
        />
      </div>

      <p className={notice?.warn ? "play__note play__note--warn" : "play__note"} role="status">
        {notice?.text ?? standing}
      </p>

      {phase === "review" ? (
        // Looking back at a move: back to the sheet, or play on from here (not in hard mode, where there is only starting over).
        <footer className="play__bar">
          <button type="button" className="btn" onClick={endReview}>
            Back
          </button>
          <button type="button" className="btn" onClick={restart}>
            Start over
          </button>
          {!settings.hard && (
            <button type="button" className="btn btn--straw" onClick={retry}>
              Try from here
            </button>
          )}
        </footer>
      ) : settings.hard && phase !== "replay" ? (
        // Hard mode: no undo, no hint, no rewind. Only starting over.
        <footer className="play__bar play__bar--hard">
          <span className="play__hard">
            <HardArt /> Hard mode
          </span>
          <button type="button" className="btn" onClick={restart} disabled={game.moves === 0 && phase === "playing"}>
            Start over
          </button>
        </footer>
      ) : (
        <footer className="play__bar">
          <button type="button" className="btn" onClick={undo} disabled={!canUndo || phase !== "playing"}>
            Undo
          </button>
          <button type="button" className="btn" onClick={restart} disabled={game.moves === 0 && phase === "playing"}>
            {phase === "replay" ? "Stop" : "Start over"}
          </button>
          <button type="button" className="btn btn--straw" onClick={stuck ? rewind : showHint} disabled={phase !== "playing" || thinking} aria-busy={thinking}>
            {thinking ? "Thinking…" : stuck ? "Rewind" : hint?.gentle ? "Show where" : "Hint"}
          </button>
        </footer>
      )}

      {guide && <Guide level={level} onClose={() => setGuide(false)} />}

      {phase !== "playing" && phase !== "replay" && phase !== "review" && (
        <EndSheet
          phase={phase}
          level={level}
          game={game}
          eggs={eggs}
          limit={limit}
          best={best}
          wonSolo={wonSolo}
          wonClock={wonClock}
          wonHard={wonHard}
          milestone={milestone}
          tally={tally}
          unlocked={unlocked}
          settings={settings}
          daily={daily}
          late={late}
          shareLink={shareLink}
          nextLabel={nextLabel}
          nextChapter={nextChapter}
          backLabel={backLabel}
          onNext={onNext}
          onRestart={restart}
          onWatch={watch}
          slip={slip}
          onReview={review}
          onLevels={onLevels}
          onWear={onWear}
        />
      )}
    </main>
  );
}
