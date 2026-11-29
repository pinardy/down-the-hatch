import { useEffect, useRef, useState } from "react";
import type { Level } from "../../game/types";

/**
 * Fit the board to whatever room the screen leaves it: a ref for that room, and the size of one
 * square. While `frozen` (a hatch is under the finger) the size stays as it is, however the room
 * changes, and is fitted again afterwards: a tip that goes away on the first move leaves more
 * room, and a board that grew at that moment would jump out from under the finger.
 */
export function useBoardSize(level: Level, frozen = false) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [cell, setCell] = useState(56);
  const frozenRef = useRef(frozen);
  frozenRef.current = frozen;
  const fit = useRef(() => {});
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    fit.current = () => {
      if (frozenRef.current) return;
      const pad = 28; // the fence around the field
      const size = Math.floor(Math.min((el.clientWidth - pad) / level.w, (el.clientHeight - pad) / level.h, 92));
      setCell(Math.max(18, size));
    };
    fit.current();
    const ro = new ResizeObserver(() => fit.current());
    ro.observe(el);
    return () => ro.disconnect();
  }, [level]);
  useEffect(() => {
    if (!frozen) fit.current();
  }, [frozen]);
  return { stageRef, cell };
}
