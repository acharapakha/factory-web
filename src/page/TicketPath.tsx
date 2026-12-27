// Where a ticket is among its parts: as the lower edge of its card, and in full on its page.
import { HoverCard } from "@astryxdesign/core/HoverCard";
import { Step, Stepper } from "@astryxdesign/core/Stepper";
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
      <Stepper
        activeStep={parts.filter(({ state }) => state === "done").length}
        orientation="vertical"
        density="compact"
        label="Parts of this ticket"
        className="parts"
      >
        {parts.map(({ name, state, says, when }, index) => (
          <Step
            key={name}
            step={index}
            label={name}
            data-part={state}
            indicator={
              <span className="partMark" aria-hidden="true">
                {markOf(state)}
              </span>
            }
            endContent={<span className="partWord">{wordOf(state, fresh)}</span>}
          >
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
          </Step>
        ))}
      </Stepper>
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
      className="pathPopup"
    >
      <button type="button" className="pathBar">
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
