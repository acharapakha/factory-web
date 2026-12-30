// A box that keeps its newest line in sight, but never moves under somebody who reads further up.
import { type RefObject, useLayoutEffect, useRef } from "react";

/** So near to the end counts as at the end. */
const NEAR_PX = 24;

/** A drag starts before the selection spans any text. */
export function selecting(box: HTMLElement) {
  const selection = window.getSelection();
  return box.matches(":active") || (!!selection && !selection.isCollapsed && selection.containsNode(box, true));
}

interface Follow {
  readonly ref: RefObject<HTMLElement | null>;
  readonly onScroll: () => boolean;
}
/** Each line needs its key in `data-line`. A new `turn` begins at its end again. `held` keeps the place also at the end. */
export function useFollow(turn: unknown, lines: unknown, held = false): Follow {
  const ref = useRef<HTMLElement>(null);
  const follows = useRef(true);
  /** The lines in sight, and how far each stands below the upper edge. The first ones can leave the box. */
  const reading = useRef<readonly { readonly line: string; readonly below: number }[]>([]);
  function look(box: HTMLElement) {
    const { top, bottom } = box.getBoundingClientRect();
    reading.current = [...box.querySelectorAll<HTMLElement>("[data-line]")].flatMap((each) => {
      const at = each.getBoundingClientRect();
      return at.bottom > top && at.top < bottom ? [{ line: each.dataset.line ?? "", below: at.top - top }] : [];
    });
  }
  function onScroll() {
    const box = ref.current;
    if (!box) return follows.current;
    follows.current = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_PX;
    look(box);
    return follows.current;
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new turn begins at its end
  useLayoutEffect(() => {
    follows.current = true;
  }, [turn]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new line moves the end, and old ones go
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    if (follows.current && !held && !selecting(box)) {
      box.scrollTop = box.scrollHeight;
      return;
    }
    for (const { line, below } of reading.current) {
      const left = box.querySelector(`[data-line="${CSS.escape(line)}"]`);
      if (!left) continue;
      box.scrollTop += left.getBoundingClientRect().top - box.getBoundingClientRect().top - below;
      break;
    }
    look(box);
  }, [turn, lines]);
  return { ref, onScroll };
}
