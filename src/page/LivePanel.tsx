// What the agent of a running ticket does now, line by line.
import { useLayoutEffect, useRef } from "react";
import type { Live } from "./controller.ts";
import { liveOf } from "./live.ts";
import "./live.css";

/** So near to the end counts as at the end. */
const NEAR_PX = 24;

export function LivePanel({ live }: { readonly live: Live }) {
  const view = liveOf(live);
  const list = useRef<HTMLElement>(null);
  // It follows the newest line until somebody scrolls up, and again from the end on.
  const follows = useRef(true);
  const newest = view?.actions.at(-1)?.key;
  const turn = view?.turn;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new turn begins at its end
  useLayoutEffect(() => {
    follows.current = true;
  }, [turn]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new line moves the end
  useLayoutEffect(() => {
    if (follows.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [turn, newest]);
  if (!view) return null;
  const { head, note, actions } = view;
  return (
    <section>
      <h2>Live</h2>
      <p>{head}</p>
      {note && <p className="quiet">{note}</p>}
      {/* It stays while a turn has no line, so it keeps the focus of whoever reads in it. */}
      {turn !== undefined && (
        <section
          ref={list}
          className="live"
          aria-label="What the agent does"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the keys scroll it only with the focus in it
          tabIndex={0}
          onScroll={({ currentTarget: { scrollTop, scrollHeight, clientHeight } }) => {
            follows.current = scrollHeight - scrollTop - clientHeight < NEAR_PX;
          }}
        >
          {actions.length === 0 && <p>No actions to show.</p>}
          <ol>
            {actions.map(({ key, at, text, state }) => (
              <li key={key} data-action={state}>
                <span className="liveAt">{at}</span> {text}
              </li>
            ))}
          </ol>
        </section>
      )}
    </section>
  );
}
