import { useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import type { Aim } from "./model";

/**
 * Where something at `x`, moving at `v`, is after `dt` seconds of being pulled towards `to` by
 * a spring that never overshoots from rest (critically damped; `omega` is its stiffness). Worked
 * out exactly, so it is steady however long the frame took.
 */
export function spring(x: number, v: number, to: number, dt: number, omega: number): { x: number; v: number } {
  const off = x - to;
  const pull = (v + omega * off) * dt;
  const fade = Math.exp(-omega * dt);
  return { x: to + (off + pull) * fade, v: (v - omega * pull) * fade };
}

/**
 * Close behind the finger the spring is stiff, to stay about a fiftieth of a second behind it.
 * With ground to make up (it has just turned a corner) it is softer, to slide over, not dart.
 */
const STIFF = 90;
const SOFT = 55;
/** The gaps, in squares, between which it goes from stiff to soft. */
const NEAR = 0.2;
const FAR = 0.7;
export const stiffness = (gap: number) => STIFF + (SOFT - STIFF) * Math.min(1, Math.max(0, (gap - NEAR) / (FAR - NEAR)));
/** Near enough to count as arrived: squares, and squares a second. */
const REST = 0.002;
const REST_SPEED = 0.05;

/** Something on the board with a square of its own: a hatch. */
interface Placed {
  id: number;
  x: number;
  y: number;
}

interface Glide {
  /** The hatch under the finger, then any that move with it; a mirrored one moves the opposite way. */
  ids: number[];
  mirrored: boolean;
  /** How far the hatch is drawn from its own square, and how fast that is changing, in squares. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Where the finger wants it, in the same terms. */
  tx: number;
  ty: number;
  /** The squares the offsets are measured from, to stay put on screen when the hatch steps on. */
  ox: number;
  oy: number;
  frame: number;
  last: number;
}

const still = () => (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) || document.documentElement.classList.contains("calm");

/**
 * Draws the held hatch a touch behind the finger, on a spring. In a straight line that is all
 * but invisible; where the finger turns a corner, or the hatch has ground to make up, it curves
 * over instead of jumping. A hatch may only be on one line of squares at a time, so at a corner
 * where it should be jumps from one line to the other: the spring is what makes that smooth.
 *
 * React draws each hatch on its own square. While one is held this writes over that: whenever
 * the finger moves (`aim.moved`, with no render at all), after every render, and on every frame
 * until the hatch has caught up; and puts it back on release. `held` is the hatch under the
 * finger and `partner` the hatch chained or (`mirrored`) mirrored to it, if any; `hatches` is
 * every hatch as last rendered, each found in `field` by its `data-hatch`; `place` turns a
 * position in squares into a transform.
 */
export function useGlide(field: RefObject<HTMLElement>, held: number | undefined, aim: Aim | undefined, partner: number | undefined, mirrored: boolean, hatches: readonly Placed[], place: (x: number, y: number) => string) {
  const glide = useRef<Glide | null>(null);
  const now = useRef({ held, partner, mirrored, hatches, place });
  now.current = { held, partner, mirrored, hatches, place };

  const sync = useRef(() => {
    const { held, partner, mirrored, hatches, place } = now.current;
    // The rules may be a square ahead of the last render: draw from where the hatch really is.
    const live = aim?.hatches() ?? hatches;
    /** Draw the gliding hatches `dx`, `dy` from their own squares (a mirrored partner the other way). */
    const draw = (ids: number[], dx: number, dy: number, mirror = false) => {
      ids.forEach((id, i) => {
        const hatch = live.find((t) => t.id === id);
        const el = hatch && field.current?.querySelector<HTMLElement>(`[data-hatch="${id}"]`);
        const sign = mirror && i > 0 ? -1 : 1;
        if (el) el.style.transform = place(hatch.x + sign * dx, hatch.y + sign * dy);
      });
    };
    let g = glide.current;
    const own = held === undefined ? undefined : live.find((t) => t.id === held);
    if (g && (!own || g.ids[0] !== own.id)) {
      // Let go (or the hatch filled and shut): back on its own square, as React has it. From
      // wherever it was drawn, the stylesheet eases it home.
      draw(g.ids, 0, 0);
      cancelAnimationFrame(g.frame);
      g = glide.current = null;
    }
    if (!aim || !own) return;
    if (!g) g = glide.current = { ids: [], mirrored: false, x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, ox: own.x, oy: own.y, frame: 0, last: 0 };
    g.ids = partner === undefined ? [own.id] : [own.id, partner];
    g.mirrored = mirrored;
    // The hatch stepped on a square: measured from the new one, it is that much further back.
    g.x += g.ox - own.x;
    g.y += g.oy - own.y;
    g.ox = own.x;
    g.oy = own.y;
    g.tx = aim.dx;
    g.ty = aim.dy;
    if (still()) {
      g.x = g.tx;
      g.y = g.ty;
      g.vx = g.vy = 0;
    }
    draw(g.ids, g.x, g.y, g.mirrored);
    if (!g.frame && (g.x !== g.tx || g.y !== g.ty)) {
      g.last = performance.now();
      const tick = (time: number) => {
        const at = glide.current;
        if (!at) return;
        const dt = Math.min(0.034, Math.max(0.001, (time - at.last) / 1000));
        at.last = time;
        const omega = stiffness(Math.hypot(at.x - at.tx, at.y - at.ty));
        const sx = spring(at.x, at.vx, at.tx, dt, omega);
        const sy = spring(at.y, at.vy, at.ty, dt, omega);
        at.x = sx.x;
        at.vx = sx.v;
        at.y = sy.x;
        at.vy = sy.v;
        const arrived = Math.abs(at.x - at.tx) < REST && Math.abs(at.y - at.ty) < REST && Math.abs(at.vx) < REST_SPEED && Math.abs(at.vy) < REST_SPEED;
        if (arrived) {
          at.x = at.tx;
          at.y = at.ty;
          at.vx = at.vy = 0;
        }
        // Drawn from where the hatches are by now, not where they were when the frame was asked for.
        const here = aim.hatches();
        at.ids.forEach((id, i) => {
          const hatch = here.find((t) => t.id === id);
          const el = hatch && field.current?.querySelector<HTMLElement>(`[data-hatch="${id}"]`);
          const sign = at.mirrored && i > 0 ? -1 : 1;
          if (el) el.style.transform = now.current.place(hatch.x + sign * at.x, hatch.y + sign * at.y);
        });
        at.frame = arrived ? 0 : requestAnimationFrame(tick);
      };
      g.frame = requestAnimationFrame(tick);
    }
  }).current;

  // After every render: React has just drawn the held hatch on its own square.
  useLayoutEffect(sync);

  // And whenever the finger moves, without a render.
  useEffect(() => {
    if (!aim) return;
    aim.moved = sync;
    return () => {
      if (aim.moved === sync) aim.moved = null;
    };
  }, [aim, sync]);

  useEffect(
    () => () => {
      if (glide.current) cancelAnimationFrame(glide.current.frame);
      glide.current = null;
    },
    [],
  );
}
