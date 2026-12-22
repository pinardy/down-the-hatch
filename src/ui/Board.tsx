import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import { doorShut, gatesOpen, hayNow, heldBy, mirrorOf, partnerOf, thawIn } from "../game/engine";
import type { Blocker } from "../game/engine";
import type { Chicken, Dir, GameState, Hatch, Level } from "../game/types";
import { useGlide } from "./play/useGlide";
import type { Aim } from "./play/model";
import { ArrowArt, BaleArt, BurrowArt, ChainArt, ChickenArt, CrackArt, CrateArt, BeltArt, BladeArt, BombArt, BridgeArt, DoorArt, MagnetArt, FoxArt, GateArt, HandArt, HoleArt, KeyArt, LeverArt, LockArt, Mark, MirrorArt, MudArt, MysteryEggArt, PAINT, PaintArt, PlateArt, SlickArt, SnowArt, StartleArt, TiredArt, TurnArt } from "./art";

export interface DropFx {
  key: number;
  chicken: Chicken;
}
export interface ShutFx {
  key: number;
  hatch: Hatch;
  /** The top of a layered hatch lifting off, rather than a hatch shutting. */
  lift?: boolean;
}
export interface HintFx {
  /** A fresh number for each hint, so the walk-through starts again. */
  key: number;
  /** Where the hatch is now. */
  from: { x: number; y: number };
  /** Where the hatch should end up. */
  ghost: Hatch;
  /** The squares its top-left corner passes through on the way. */
  path: { x: number; y: number }[];
  /** Only say which hatch: it glows, with no path or outline. */
  gentle?: boolean;
  /** Not advice but a look back: where the player's own move took the hatch. Drawn in another colour. */
  yours?: boolean;
}
/** A slide was refused: the hatch nudges that way and whatever stopped it wobbles. */
export interface BumpFx {
  key: number;
  hatch: number;
  dir: Dir;
  why: Blocker;
}
/** A hand showing the first move: the squares the hatch's first square passes through, start included. */
export interface DemoFx {
  path: { x: number; y: number }[];
}

/**
 * The hand: it presses on the hatch, follows the path square by square (turning corners as the
 * move does), lifts, and goes round again.
 */
function DemoHand({ demo }: { demo: DemoFx }) {
  const [at, setAt] = useState(-1);
  useEffect(() => {
    let i = -1;
    let id = 0;
    const tick = () => {
      i = i + 1 > demo.path.length + 1 ? -1 : i + 1;
      setAt(i);
      id = window.setTimeout(tick, i === -1 ? 700 : i === 0 ? 500 : 360);
    };
    id = window.setTimeout(tick, 900);
    return () => window.clearTimeout(id);
  }, [demo]);
  const p = demo.path[Math.max(0, Math.min(at, demo.path.length - 1))];
  const shown = at >= 0 && at <= demo.path.length;
  return (
    <span className={shown ? "demo-hand demo-hand--on" : "demo-hand"} style={{ transform: `translate(calc(var(--cell) * ${p.x + 0.4}), calc(var(--cell) * ${p.y + 0.45})) scale(${at === 0 ? 1 : 0.9})` }} aria-hidden="true">
      <HandArt />
    </span>
  );
}

interface Props {
  level: Level;
  game: GameState;
  cell: number;
  drops: DropFx[];
  shuts: ShutFx[];
  hint: HintFx | null;
  bump: BumpFx | null;
  demo: DemoFx | null;
  /** Eggs whose chicken has been seen. */
  seen: ReadonlySet<number>;
  locked: boolean;
  /** The hatch under the finger, and how far (in squares) it is drawn from its own square. */
  /** The hatch under the finger, and (outside React) how far the finger has pulled it. */
  held: { id: number } | null;
  aim?: Aim;
  /** A finger has come down on this hatch. */
  onGrab: (hatchId: number) => void;
  /** The finger now wants the hatch's top-left corner here, measured in squares. */
  onDrag: (hatchId: number, x: number, y: number) => void;
  /** The finger has lifted. */
  onRelease: (hatchId: number) => void;
  /** An arrow key was pressed on this hatch. */
  onNudge: (hatchId: number, dir: Dir) => void;
}

const KEYS: Record<string, Dir> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

/** How long after a render the board may still be easing into place (the longest such animation, and some). */
const SETTLE_MS = 600;

const place = (x: number, y: number, w = 1, h = 1): CSSProperties => ({
  width: `calc(var(--cell) * ${w})`,
  height: `calc(var(--cell) * ${h})`,
  transform: `translate(calc(var(--cell) * ${x}), calc(var(--cell) * ${y}))`,
});
const at = (x: number, y: number): CSSProperties => ({ left: `calc(var(--cell) * ${x})`, top: `calc(var(--cell) * ${y})` });

/**
 * A hatch is drawn one square at a time. Each square knows which of its sides touch another
 * square of the same hatch, and leaves those sides open, so the squares join into one piece
 * with one continuous pit: a bar, a block, an L, a T.
 */
function HatchFace({ hatch, stuck = null, thaw = 0, chained = false, mirrored = false }: { hatch: Hatch; stuck?: "ice" | "lock" | null; thaw?: number; chained?: boolean; mirrored?: boolean }) {
  const paint = PAINT[hatch.color];
  const has = (x: number, y: number) => hatch.cells.some(([cx, cy]) => cx === x && cy === y);
  const joins = ([cx, cy]: readonly [number, number]) => [has(cx, cy - 1), has(cx + 1, cy), has(cx, cy + 1), has(cx - 1, cy)];

  // The count sits in the middle of a rectangle, or on the busiest square of a bent hatch.
  let label = { x: hatch.w / 2, y: hatch.h / 2 };
  if (hatch.cells.length !== hatch.w * hatch.h) {
    const hub = [...hatch.cells].sort((a, b) => joins(b).filter(Boolean).length - joins(a).filter(Boolean).length)[0];
    label = { x: hub[0] + 0.5, y: hub[1] + 0.5 };
  }

  return (
    <span
      className={`hatch__body${stuck ? ` hatch__body--${stuck}` : ""}${hatch.next ? " hatch__body--layered" : ""}`}
      style={{ "--frame": paint.frame, "--lip": paint.body, ...(hatch.next ? { "--under": PAINT[hatch.next.color].frame } : {}) } as CSSProperties}
    >
      {hatch.cells.map((c) => {
        const [cx, cy] = c;
        const [up, right, down, left] = joins(c);
        const sides = `${up ? " piece--up" : ""}${right ? " piece--right" : ""}${down ? " piece--down" : ""}${left ? " piece--left" : ""}`;
        return (
          <span key={`${cx},${cy}`} className={`piece${sides}`} style={at(cx, cy)}>
            <span className="piece__frame" />
            <span className="piece__pit" />
            {/* Where the hatch bends, fill the inside corner so the frame keeps its thickness. */}
            {up && left && !has(cx - 1, cy - 1) && <span className="piece__nub piece__nub--ul" />}
            {up && right && !has(cx + 1, cy - 1) && <span className="piece__nub piece__nub--ur" />}
            {down && left && !has(cx - 1, cy + 1) && <span className="piece__nub piece__nub--dl" />}
            {down && right && !has(cx + 1, cy + 1) && <span className="piece__nub piece__nub--dr" />}
          </span>
        );
      })}
      {hatch.axis && <span className={`hatch__rail hatch__rail--${hatch.axis}`} />}
      <span className="hatch__label" style={at(label.x, label.y)}>
        {/* Re-keyed on every drop so the count pops each time a chicken lands. */}
        <span className="hatch__count" key={hatch.left}>
          <svg viewBox="0 0 24 24" className="hatch__mark" aria-hidden="true">
            <Mark color={hatch.color} cx={12} cy={12} r={7} fill={paint.body} />
          </svg>
          {hatch.left}
        </span>
        {/* Layered: the hatch underneath, and the room in it. */}
        {hatch.next && (
          <span className="hatch__hold hatch__under">
            <svg viewBox="0 0 24 24" className="hold-art" aria-hidden="true">
              <Mark color={hatch.next.color} cx={12} cy={12} r={7} fill={PAINT[hatch.next.color].body} />
            </svg>
            {hatch.next.left}
          </span>
        )}
        {stuck === "ice" && (
          <span className="hatch__hold">
            <SnowArt />
            {thaw}
          </span>
        )}
        {stuck === "lock" && (
          <span className="hatch__hold">
            <LockArt />
          </span>
        )}
        {chained && (
          <span className="hatch__hold">
            <ChainArt />
          </span>
        )}
        {mirrored && (
          <span className="hatch__hold">
            <MirrorArt />
          </span>
        )}
        {hatch.uses !== undefined && (
          <span className={hatch.uses === 0 ? "hatch__hold hatch__hold--spent" : "hatch__hold"}>
            <TiredArt />
            {hatch.uses}
          </span>
        )}
      </span>
    </span>
  );
}

/**
 * The hinted hatch walking its way: an outline steps from where the hatch is, along the path,
 * to where it should end up, pauses, and goes round again. It shows a slide out and back, which
 * a still outline over the hatch itself cannot.
 */
function HintRunner({ hint }: { hint: HintFx }) {
  const stops = [hint.from, ...hint.path, { x: hint.ghost.x, y: hint.ghost.y }];
  const [at, setAt] = useState(0);
  useEffect(() => {
    setAt(0);
    let i = 0;
    let id = 0;
    const tick = () => {
      i = (i + 1) % (stops.length + 2); // two beats of rest at the end
      setAt(Math.min(i, stops.length - 1));
      id = window.setTimeout(tick, i === 0 ? 450 : 300);
    };
    id = window.setTimeout(tick, 450);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hint.key]);
  const p = stops[at];
  return (
    <span className="hint-runner" style={place(p.x, p.y, hint.ghost.w, hint.ghost.h)} aria-hidden="true">
      {hint.ghost.cells.map(([cx, cy]) => (
        <span key={`${cx},${cy}`} className="hint-runner__cell" style={{ ...place(cx, cy), position: "absolute" }} />
      ))}
    </span>
  );
}

export function Board({ level, game, cell, drops, shuts, hint, bump, demo, seen, locked, held, aim, onGrab, onDrag, onRelease, onNudge }: Props) {
  const fieldRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; pointer: number; offX: number; offY: number } | null>(null);

  // Where the board is on the page. Asking on every movement of the finger makes the browser
  // lay the page out again mid-drag, so the answer is kept. Only a render can move the board (a
  // note appearing above it, say), or the window changing size; and for a moment after a render
  // things may still be easing into place, so until that has passed it is asked every time.
  const box = useRef<{ left: number; top: number } | null>(null);
  const settled = useRef(0);
  /** Where it was the last time it was asked. */
  const lastBox = useRef<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    box.current = null;
    settled.current = performance.now() + SETTLE_MS;
  });
  useEffect(() => {
    const moved = () => (box.current = null);
    window.addEventListener("resize", moved);
    window.addEventListener("scroll", moved, true);
    return () => {
      window.removeEventListener("resize", moved);
      window.removeEventListener("scroll", moved, true);
    };
  }, []);
  const squareUnder = (e: PointerEvent) => {
    let at = box.current;
    if (!at) {
      const { left, top } = fieldRef.current!.getBoundingClientRect();
      at = { left, top };
      if (performance.now() > settled.current) box.current = at;
      // The board has moved under the finger (the note below it changed length, say): the held
      // hatch stays on its square, and goes on from there, as if it had been picked up here.
      const d = drag.current;
      const was = lastBox.current;
      if (d && was) {
        d.offX += (was.left - left) / cell;
        d.offY += (was.top - top) / cell;
      }
      lastBox.current = at;
    }
    return { x: (e.clientX - at.left) / cell, y: (e.clientY - at.top) / cell };
  };

  // A drag can end without its button ever seeing the finger lift: when the hatch fills and
  // shuts mid-drag, its button leaves the page and the lift goes elsewhere. So the drag is
  // also ended here: as soon as its hatch is off the board or the board is locked, and when
  // the finger lifts anywhere at all. Otherwise a hatch that comes back (Undo, Start over,
  // Play again) would look as if it were still being dragged, and every new touch be ignored.
  useEffect(() => {
    const d = drag.current;
    if (d && (locked || !game.hatches.some((t) => t.id === d.id))) drag.current = null;
  }, [game.hatches, locked]);
  const releaseRef = useRef(onRelease);
  releaseRef.current = onRelease;
  useEffect(() => {
    // The hatch's own button hears the lift first when it can, and then there is nothing left to do here.
    const lifted = (e: globalThis.PointerEvent) => {
      const d = drag.current;
      if (d?.pointer !== e.pointerId) return;
      drag.current = null;
      releaseRef.current(d.id);
    };
    window.addEventListener("pointerup", lifted);
    window.addEventListener("pointercancel", lifted);
    return () => {
      window.removeEventListener("pointerup", lifted);
      window.removeEventListener("pointercancel", lifted);
    };
  }, []);

  const down = (e: PointerEvent<HTMLButtonElement>, hatch: Hatch) => {
    if (locked) return;
    // Ignore a second finger while a hatch is being dragged.
    if (drag.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    box.current = lastBox.current = null;
    const p = squareUnder(e);
    drag.current = { id: hatch.id, pointer: e.pointerId, offX: p.x - hatch.x, offY: p.y - hatch.y };
    onGrab(hatch.id);
  };
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const p = squareUnder(e);
    onDrag(d.id, p.x - d.offX, p.y - d.offY);
  };
  const up = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (d?.pointer !== e.pointerId) return;
    drag.current = null;
    onRelease(d.id);
  };
  const key = (e: KeyboardEvent<HTMLButtonElement>, hatch: Hatch) => {
    const dir = KEYS[e.key];
    if (!dir || locked) return;
    e.preventDefault();
    onNudge(hatch.id, dir);
  };

  // While a hatch is held, the chickens it (or its chained partner) could take stand out.
  const heldHatch = held ? game.hatches.find((t) => t.id === held.id) : undefined;
  const heldPartner = heldHatch && (partnerOf(game, heldHatch) ?? mirrorOf(game, heldHatch));
  // The held hatch follows the finger on a spring, so it curves round a corner.
  useGlide(fieldRef, heldHatch?.id, aim, heldPartner?.id, !!heldPartner && heldPartner.id === heldHatch?.mirror, game.hatches, (x, y) => place(x, y).transform as string);
  // (A layered hatch takes its top colour only: the one underneath has to wait.)
  const takes = heldHatch ? new Set([heldHatch.color, heldPartner?.color]) : null;
  const wobble = bump?.why;
  const bumpedSquare = wobble?.kind === "bale" || wobble?.kind === "hole" || wobble?.kind === "arrow" || wobble?.kind === "gate" || wobble?.kind === "turn" || wobble?.kind === "burrow" || wobble?.kind === "door" || wobble?.kind === "bridge" ? wobble.y * level.w + wobble.x : -1;
  const bumpedCrate = wobble?.kind === "crate" ? wobble.y * level.w + wobble.x : -1;
  const open = gatesOpen(level, game.hatches);

  // What a screen reader hears about the board, square by square: everything but the hatches,
  // which are buttons with labels of their own.
  const where = (x: number, y: number) => `row ${y + 1}, column ${x + 1}`;
  const about: string[] = [];
  for (const c of game.chickens) about.push(`${c.hidden && !seen.has(c.id) ? "an egg" : `a ${c.skittish ? "skittish " : ""}${PAINT[c.color].name} chicken`}${c.order ? `, number ${c.order} in the pecking order,` : ""}${c.curious ? ", curious," : ""}${c.asleep ? ", asleep," : c.waking ? ", just woken," : ""}${c.alt ? `, turning ${PAINT[c.alt].name} next move,` : ""}${c.under ? " underneath another" : ""} at ${where(c.x, c.y)}`);
  for (const k of game.crates) about.push(`a crate at ${where(k % level.w, Math.floor(k / level.w))}`);
  level.bales.forEach((bale, k) => {
    const x = k % level.w;
    const y = Math.floor(k / level.w);
    if (bale) about.push(`hay at ${where(x, y)}`);
    if (level.cracks[k]) about.push(`${game.broken.includes(k) ? "a hole" : "a cracked board"} at ${where(x, y)}`);
    if (level.paint[k]) about.push(`${PAINT[level.paint[k]!].name} paint at ${where(x, y)}`);
    if (level.plates[k]) about.push(`a pressure plate at ${where(x, y)}`);
    if (level.gates[k]) about.push(`a gate at ${where(x, y)}`);
    if (level.arrows[k]) about.push(`a one-way square, ${level.arrows[k]}, at ${where(x, y)}`);
    if (level.slick[k]) about.push(`slippery floor at ${where(x, y)}`);
    if (level.turns[k]) about.push(`a turntable at ${where(x, y)}`);
    if (level.burrow?.includes(k)) about.push(`an end of the burrow at ${where(x, y)}`);
    if (level.levers[k]) about.push(`a lever at ${where(x, y)}`);
    if (level.mud[k]) about.push(`mud at ${where(x, y)}`);
    if (level.magnets.includes(k)) about.push(`a magnet at ${where(x, y)}`);
    if (level.blades[k]) about.push(`a blade at ${where(x, y)}`);
    if (level.bombs[k] && !game.blown.includes(k)) about.push(`a bomb at ${where(x, y)}`);
    if (level.bridges[k]) about.push(`a narrow bridge at ${where(x, y)}`);
    if (level.belts[k]) about.push(`a belt running ${level.belts[k]} at ${where(x, y)}`);
    if (game.fox === k) about.push(`the fox at ${where(x, y)}`);
    if (level.doors[k] !== null) about.push(`a ${doorShut(level, game.flipped, k) ? "shut" : "open"} door at ${where(x, y)}`);
    if (level.fenceRight[k]) about.push(`a fence on the right of ${where(x, y)}`);
    if (level.fenceDown[k]) about.push(`a fence below ${where(x, y)}`);
  });
  if (level.key && !game.keyTaken) about.push(`the key at ${where(level.key.x, level.key.y)}`);
  const summary = `A board ${level.w} wide and ${level.h} high. ${about.length ? `On it: ${about.join("; ")}.` : ""}${level.gates.some(Boolean) ? ` The gates are ${open ? "open" : "shut"}.` : ""}`;

  return (
    <div className="board" style={{ "--cell": `${cell}px` } as CSSProperties}>
      <p className="sr-only">{summary}</p>
      <div className="board__field" ref={fieldRef} style={{ width: cell * level.w, height: cell * level.h }}>
        <div className="board__floor" style={{ gridTemplateColumns: `repeat(${level.w}, var(--cell))` }} aria-hidden="true">
          {hayNow(level, game).map((bale, k) => (
            <div key={k} className={`${(k % level.w) + Math.floor(k / level.w) & 1 ? "tile tile--alt" : "tile"}${k === bumpedSquare ? " tile--wobble" : ""}`}>
              {level.slick[k] && <SlickArt />}
              {level.mud[k] && <MudArt />}
              {level.bridges[k] && <BridgeArt />}
              {level.belts[k] && <BeltArt dir={level.belts[k]!} />}
              {level.blades[k] && <BladeArt />}
              {level.bombs[k] && !game.blown.includes(k) && <BombArt />}
              {bale && (level.magnets.includes(k) ? <MagnetArt /> : <BaleArt />)}
              {level.paint[k] && <PaintArt color={level.paint[k]!} />}
              {level.plates[k] && <PlateArt down={open} />}
              {level.gates[k] && <GateArt open={open} />}
              {level.arrows[k] && <ArrowArt dir={level.arrows[k]!} />}
              {level.cracks[k] && (game.broken.includes(k) ? <HoleArt /> : <CrackArt />)}
              {level.turns[k] && <TurnArt />}
              {level.burrow?.includes(k) && <BurrowArt end={level.burrow[0] === k ? 0 : 1} />}
              {level.levers[k] && <LeverArt flipped={game.flipped} />}
              {level.doors[k] !== null && <DoorArt shut={doorShut(level, game.flipped, k)} />}
            </div>
          ))}
        </div>

        {level.fenceRight.map((f, k) => f && <span key={`fr${k}`} className={`fence fence--right${wobble?.kind === "fence" && ((wobble.dir === "right" && wobble.y * level.w + wobble.x === k) || (wobble.dir === "left" && wobble.y * level.w + wobble.x - 1 === k)) ? " fence--wobble" : ""}`} style={at(k % level.w, Math.floor(k / level.w))} aria-hidden="true" />)}
        {level.fenceDown.map((f, k) => f && <span key={`fd${k}`} className={`fence fence--down${wobble?.kind === "fence" && ((wobble.dir === "down" && wobble.y * level.w + wobble.x === k) || (wobble.dir === "up" && (wobble.y - 1) * level.w + wobble.x === k)) ? " fence--wobble" : ""}`} style={at(k % level.w, Math.floor(k / level.w))} aria-hidden="true" />)}

        {game.fox >= 0 && (
          <span className={`fox${game.lost ? " fox--fed" : ""}${wobble?.kind === "fox" ? " fox--wobble" : ""}`} style={place(game.fox % level.w, Math.floor(game.fox / level.w))}>
            <FoxArt />
          </span>
        )}

        {game.crates.map((k, id) => (
          <span key={`crate-${id}`} className={`crate${k === bumpedCrate ? " crate--wobble" : ""}`} style={place(k % level.w, Math.floor(k / level.w))}>
            <CrateArt />
          </span>
        ))}

        {level.key && !game.keyTaken && (
          <span className="key" style={place(level.key.x, level.key.y)}>
            <KeyArt />
          </span>
        )}

        {hint && !hint.gentle && (
          <>
            {hint.path.map((p, i) => (
              <span key={i} className={hint.yours ? "hint-dot hint-dot--yours" : "hint-dot"} style={place(p.x + hint.ghost.cells[0][0], p.y + hint.ghost.cells[0][1])} />
            ))}
            {hint.ghost.cells.map(([cx, cy]) => (
              <span key={`${cx},${cy}`} className={hint.yours ? "hint-ghost hint-ghost--yours" : "hint-ghost"} style={place(hint.ghost.x + cx, hint.ghost.y + cy)} />
            ))}
            <HintRunner hint={hint} />
          </>
        )}

        {game.hatches.map((hatch) => {
          // A chained hatch goes wherever its partner is being dragged, and a mirrored one the
          // opposite way: useGlide moves them, frame by frame.
          const partner = partnerOf(game, hatch);
          const twin = mirrorOf(game, hatch);
          const mine = !!held && (held.id === hatch.id || held.id === partner?.id || held.id === twin?.id);
          const stuck = heldBy(level, game, hatch);
          const thaw = thawIn(level, game, hatch);
          const about = [
            `${PAINT[hatch.color].name} hatch, room for ${hatch.left}`,
            hatch.next ? `with a ${PAINT[hatch.next.color].name} hatch underneath, room for ${hatch.next.left}, once this one is full` : "",
            hatch.axis ? (hatch.axis === "h" ? "slides sideways only" : "slides up and down only") : "",
            stuck === "ice" ? `frozen until ${thaw} more ${thaw === 1 ? "chicken drops" : "chickens drop"}` : "",
            stuck === "lock" ? "padlocked until the key is picked up" : "",
            partner ? `chained to the ${PAINT[partner.color].name} hatch, they slide together` : "",
            twin ? `mirrored with the ${PAINT[twin.color].name} hatch, they slide opposite ways` : "",
            hatch.uses !== undefined ? `can be picked up ${hatch.uses} more ${hatch.uses === 1 ? "time" : "times"}` : "",
          ].filter(Boolean);
          const pushed = bump && (bump.hatch === hatch.id || bump.hatch === partner?.id) ? ` hatch--bump-${bump.dir}` : "";
          const refused = wobble && ((wobble.kind === "hatch" && wobble.id === hatch.id) || ((wobble.kind === "full" || wobble.kind === "ice" || wobble.kind === "lock" || wobble.kind === "rail") && wobble.hatch === hatch.id)) ? " hatch--wobble" : "";
          return (
            <button
              key={hatch.id}
              type="button"
              data-hatch={hatch.id}
              className={`hatch${mine ? " hatch--held" : ""}${hint?.ghost.id === hatch.id ? (hint.gentle ? " hatch--hinted hatch--nudged" : " hatch--hinted") : ""}${pushed}${refused}`}
              style={place(hatch.x, hatch.y, hatch.w, hatch.h)}
              aria-label={`${about.join(", ")}. Arrow keys slide it.`}
              onPointerDown={(e) => down(e, hatch)}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
              onLostPointerCapture={up}
              onKeyDown={(e) => key(e, hatch)}
            >
              <HatchFace hatch={hatch} stuck={stuck} thaw={thaw} chained={partner !== undefined} mirrored={twin !== undefined} />
            </button>
          );
        })}

        {shuts.map(({ key: k, hatch, lift }) => (
          <span key={`shut-${k}`} className={lift ? "hatch hatch--shut hatch--lift" : "hatch hatch--shut"} style={place(hatch.x, hatch.y, hatch.w, hatch.h)}>
            <HatchFace hatch={hatch} />
          </span>
        ))}

        {game.chickens.map((c) => {
          // One waiting under a hatch that took the chicken on top is out of sight for now.
          if (game.hatches.some((t) => t.cells.some(([cx, cy]) => t.x + cx === c.x && t.y + cy === c.y))) return null;
          const sleepy = c.asleep ? " chicken--asleep" : "";
          const below = sleepy + (c.under && game.chickens.some((o) => o !== c && o.x === c.x && o.y === c.y) ? " chicken--under" : "");
          const shake = (wobble?.kind === "chicken" || wobble?.kind === "order" || wobble?.kind === "asleep") && wobble.id === c.id ? " chicken--wobble" : "";
          const order = (
            <>
              {c.order ? <span className="chicken__order">{c.order}</span> : null}
              {c.curious && <span className="chicken__heart">♥</span>}
              {(c.asleep || c.waking) && <span className={c.asleep ? "chicken__zzz" : "chicken__zzz chicken__zzz--waking"}>{c.asleep ? "z z" : "!"}</span>}
              {c.alt && <span className="chicken__next" style={{ background: PAINT[c.alt].body }} />}
            </>
          );
          const jumpy = c.skittish ? " chicken--skittish" : "";
          if (c.hidden && !seen.has(c.id)) {
            return (
              <span key={c.id} className={`chicken chicken--egg${jumpy}${below}${shake}`} style={place(c.x, c.y)}>
                <MysteryEggArt />
                {c.skittish && <StartleArt />}
                {order}
              </span>
            );
          }
          const focus = takes ? (c.color === "any" || takes.has(c.color) ? " chicken--wanted" : " chicken--dim") : "";
          return (
            <span key={c.id} className={`chicken${c.hidden ? " chicken--hatched" : ""}${jumpy}${below}${focus}${shake}`} style={place(c.x, c.y)}>
              <ChickenArt color={c.color} className="chicken__art" />
              {c.skittish && <StartleArt />}
              {order}
            </span>
          );
        })}

        {demo && <DemoHand demo={demo} />}

        {drops.map(({ key: k, chicken }) => (
          <span key={`drop-${k}`} className="chicken chicken--drop" style={place(chicken.x, chicken.y)}>
            <ChickenArt color={chicken.color} className="chicken__art" />
          </span>
        ))}
      </div>
    </div>
  );
}
