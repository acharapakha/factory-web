// A box that keeps its newest line in sight, but never moves under somebody who reads further up.
import { type RefObject, useLayoutEffect, useRef } from "react";

/** So near to the end counts as at the end. */
const NEAR_PX = 24;

interface Follow {
  readonly ref: RefObject<HTMLElement | null>;
  readonly onScroll: () => void;
}
/** Each line needs its key in `data-line`. A new `turn` begins at its end again. */
export function useFollow(turn: unknown, lines: unknown): Follow {
  const ref = useRef<HTMLElement>(null);
  const follows = useRef(true);
  /** The first line in sight, and how far it stands below the upper edge. */
  const reading = useRef<{ readonly line: string; readonly below: number }>(undefined);
  function onScroll() {
    const box = ref.current;
    if (!box) return;
    follows.current = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_PX;
    const top = box.getBoundingClientRect().top;
    for (const each of box.querySelectorAll<HTMLElement>("[data-line]")) {
      const { top: from, bottom } = each.getBoundingClientRect();
      if (bottom <= top) continue;
      reading.current = { line: each.dataset.line ?? "", below: from - top };
      return;
    }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new turn begins at its end
  useLayoutEffect(() => {
    follows.current = true;
  }, [turn]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new line moves the end, and old ones go
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    if (follows.current) {
      box.scrollTop = box.scrollHeight;
      return;
    }
    const line = reading.current && box.querySelector(`[data-line="${CSS.escape(reading.current.line)}"]`);
    if (line && reading.current)
      box.scrollTop += line.getBoundingClientRect().top - box.getBoundingClientRect().top - reading.current.below;
  }, [turn, lines]);
  return { ref, onScroll };
}
