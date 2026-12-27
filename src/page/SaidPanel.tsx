// What the agent of a running ticket says, as plain text. Nobody is told of each new message.
import type { Activity } from "../reads.ts";
import { useFollow } from "./follow.ts";
import { saidOf } from "./said.ts";

export function SaidPanel({ activity }: { readonly activity: Activity }) {
  const view = saidOf(activity);
  const { ref, onScroll } = useFollow(activity.turn, activity.said);
  if (!view) return null;
  const { note, messages } = view;
  return (
    <>
      <h3>In the agent’s own words</h3>
      {note && <p className="quiet">{note}</p>}
      {messages.length > 0 && (
        <section
          ref={ref}
          className="live said"
          aria-label="What the agent says"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the keys scroll it only with the focus in it
          tabIndex={0}
          onScroll={onScroll}
        >
          <ol>
            {messages.map(({ key, at, text, cut }) => (
              <li key={key} data-line={key}>
                {at !== undefined && <span className="liveAt">{at}</span>}
                <div>
                  <p>{text}</p>
                  {cut && <p className="quiet">The rest of this message is too long to show here.</p>}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
