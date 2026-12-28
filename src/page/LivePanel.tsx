// What the agent of a running ticket does now, line by line.
import type { Live } from "./controller.ts";
import { useFollow } from "./follow.ts";
import { liveOf } from "./live.ts";
import { SaidPanel } from "./SaidPanel.tsx";
import "./live.css";

export function LivePanel({ live }: { readonly live: Live }) {
  const view = liveOf(live);
  const turn = view?.turn;
  const { ref, onScroll } = useFollow(turn, view?.actions.at(-1)?.key);
  if (!view) return null;
  const { head, note, actions } = view;
  return (
    <section>
      <h2>Live</h2>
      <p>{head}</p>
      {note && <p className="quiet">{note}</p>}
      {/* It stays while there is no line, so it keeps the focus of whoever reads in it. */}
      {turn !== undefined && (
        <section
          ref={ref}
          className="live"
          aria-label="What the agent does"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the keys scroll it only with the focus in it
          tabIndex={0}
          onScroll={onScroll}
        >
          {actions.length === 0 && <p>No actions to show.</p>}
          <ol>
            {actions.map(({ key, at, text, state }) => (
              <li key={key} data-line={key} data-action={state}>
                <span className="liveAt">{at}</span> {text}
              </li>
            ))}
          </ol>
        </section>
      )}
      {live.state === "read" && <SaidPanel activity={live.activity} />}
    </section>
  );
}
