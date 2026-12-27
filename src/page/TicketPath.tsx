// Where a ticket is among its parts: as the lower edge of its card, and in full on its page.
import { HoverCard } from "@astryxdesign/core/HoverCard";
import { markOf, type Path, pathLine, wordOf } from "./path.ts";
import { age, clock } from "./view.ts";
import "./path.css";

interface Props {
  readonly path: Path;
  readonly now: number;
}

function Parts({ path: { parts, fresh, again, partial }, now }: Props) {
  return (
    <>
      {again && <p>The ticket was sent back and goes through its parts again.</p>}
      {!fresh && <p>This is how it was when the factory last answered.</p>}
      <ol className="parts">
        {parts.map(({ name, state, says, when, quote }) => (
          <li
            key={name}
            data-part={state}
            aria-current={fresh && (state === "now" || state === "needs_you" || state === "stuck") ? "step" : undefined}
          >
            <span className="partMark" aria-hidden="true">
              {markOf(state)}
            </span>
            <div>
              <strong>{name}</strong> <span className="partWord">{wordOf(state, fresh)}</span>
              <p className="partSays">
                {says}
                {when && (
                  <>
                    {" "}
                    {when.word} <time dateTime={when.at}>{clock(when.at)}</time>
                    {Date.parse(when.at) <= now && `, ${age(when.at, now)}`}.
                  </>
                )}
              </p>
              {quote && (
                <details>
                  <summary>What the reviewer wrote</summary>
                  {quote.map((text, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: the texts never change places
                    <blockquote key={index}>{text}</blockquote>
                  ))}
                </details>
              )}
            </div>
          </li>
        ))}
      </ol>
      {partial && <p>This board doesn't know this kind of work, so what comes before and after is unknown.</p>}
      {parts.some(({ state }) => state === "done") && (
        <p className="quiet">How long each finished part took isn't known here yet.</p>
      )}
    </>
  );
}

export function PathBar({ path, now }: Props) {
  return (
    <HoverCard
      content={
        <div className="pathCard">
          <Parts path={path} now={now} />
        </div>
      }
      label="Parts of this ticket"
      placement="below"
      alignment="start"
      touchTrigger="tap"
      focusTrigger="always"
      className="pathPopup"
    >
      <button
        type="button"
        className="pathBar"
        onClick={(event) => {
          // The card opens when the focus comes. After Escape the focus is still here, so it has to come once more for a
          // key or a screen reader. Their click has no pointer, unlike that of a mouse or a finger.
          if (event.detail !== 0) return;
          event.currentTarget.blur();
          event.currentTarget.focus();
        }}
      >
        <span>{pathLine(path)}</span>
        <span className="segments" aria-hidden="true">
          {path.parts.map(({ name, state }) => (
            <span key={name} data-part={state} data-old={path.fresh ? undefined : ""} />
          ))}
        </span>
      </button>
    </HoverCard>
  );
}

export function TicketPath({ path, now }: Props) {
  return (
    <section>
      <h2>Path</h2>
      <Parts path={path} now={now} />
    </section>
  );
}
