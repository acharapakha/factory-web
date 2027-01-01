import { useState } from "react";
import { checkpointsOf, type Visit } from "../../checkpoints.ts";
import type { BoardSnapshot } from "../../controller.ts";
import { withReview } from "../../path.ts";
import { segmentsOf } from "../../segments.ts";
import { clock, type ItemView } from "../../view.ts";
import { visitText } from "../overview/visits.ts";
import { RunHistory } from "./RunHistory.tsx";

/** The ticket’s runs and the steps the agents reported. */
export function Timeline({ state, item: { card, run } }: { state: BoardSnapshot; item: ItemView }) {
  const [showVisitTime] = useState(
    (state.connection.state === "shown" && state.connection.restored) ||
      (state.checkpoints.state === "read" && state.checkpoints.old),
  );
  const visitsAt = state.checkpoints.state === "read" && state.checkpoints.at;
  const path = segmentsOf(card?.path && withReview(card.path, state.review), state.checkpoints);
  const told = checkpointsOf(state.checkpoints, card?.path?.fresh && card.state === "working" ? run : undefined);
  const visits = told?.last ? [...told.earlier, told.last] : [];
  const history = state.runHistory?.ok && state.runHistory.value;
  const hasRuns = history && history.runs.length > 0;
  const hasSteps = visits.some((visit) => visit.steps.length > 0);
  const checkpoints = state.checkpoints;
  let stepsNote: string | undefined;
  if (checkpoints.state === "unreadable" || (checkpoints.state === "read" && checkpoints.failed && !hasSteps)) {
    stepsNote = "Couldn't read the agents' steps. Try again or update the board.";
  } else if (told && !card?.saying && !hasSteps) {
    stepsNote = told.old
      ? "No steps had been reported when the timeline was last read."
      : "The agents haven't reported any steps yet.";
  }
  if (!path && !visits.length && !card?.saying && !state.runHistory && !stepsNote) return null;
  const present = told?.now ? told.last?.steps.at(-1) : undefined;
  // The top of the page has the sentence about the state, and several parts can share one.
  const said = new Set([card?.says]);
  const parts = path?.parts
    .filter(({ part, visits }) => (part.state !== "expected" && part.state !== "not_reached") || !!visits?.length)
    .map((segment) => {
      const { says } = segment.part;
      const repeated = said.has(says);
      said.add(says);
      return { ...segment, says: repeated ? undefined : says };
    });
  const shown = new Set(path?.parts.flatMap(({ visits }) => visits?.map(({ traversalId }) => traversalId) ?? []));
  function steps(v: Visit) {
    return v.steps.map((step) => (
      <div key={`${step.runId} ${step.number}`} className="entry">
        <time dateTime={step.recordedAt}>{clock(step.recordedAt)}</time>
        <div>
          Agent{step === present ? " now" : ""} · <bdi>“{step.step.now}”</bdi>
          {step.step.next?.map((next, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: recorded step order
            <p key={i}>
              Expected next · <bdi>“{next}”</bdi>
            </p>
          ))}
        </div>
      </div>
    ));
  }
  const span = (v: Visit) => (
    <span className="small">
      {v.startedAt && clock(v.startedAt)}
      {v.endedAt && ` – ${clock(v.endedAt)}`}
    </span>
  );
  const stages = (
    <div className="stack">
      {path?.again && <p>Sent back for another pass.</p>}
      {visits.length > 0 &&
        (showVisitTime && visitsAt ? (
          <p className={told?.old ? "orange" : undefined}>Visits read at {clock(visitsAt)}.</p>
        ) : (
          told?.old && <p className="orange">Visits are out of date.</p>
        ))}
      {parts?.map(({ part: { name, state: status, when, quote }, says, word, visits: own }) => (
        <div className="visit" key={name} data-state={status}>
          <div className="row wrap">
            <strong className="grow">{name}</strong>
            {when && (
              <time title={when.word} dateTime={when.at}>
                {clock(when.at)}
              </time>
            )}
            {word}
            {visitText(own, "read")}
          </div>
          {status !== "expected" && status !== "not_reached" && says && <p>{says}</p>}
          {quote?.map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: recorded review order
            <blockquote key={i}>
              <bdi>“{line}”</bdi>
            </blockquote>
          ))}
          {visits
            .filter((v) => own?.some(({ traversalId }) => traversalId === v.key))
            .map((v) => (
              <div key={v.key}>
                {span(v)}
                {steps(v)}
              </div>
            ))}
        </div>
      ))}
      {/* Shipping is several parts, and nothing tells to which of them its visit belongs. */}
      {visits
        .filter((v) => !shown.has(v.key))
        .map((v) => (
          <div key={v.key} className="visit">
            <div className="row wrap">
              <strong className="grow">{v.name === "Ship" ? "Delivery activity" : v.name}</strong>
              {span(v)}
            </div>
            {steps(v)}
          </div>
        ))}
      {!visits.length && card?.saying && (
        <p>
          Agent · <bdi>“{card.saying}”</bdi>
        </p>
      )}
      {path?.partial && <p>Other stages are unknown for this kind of work.</p>}
    </div>
  );
  return (
    <section className="stream surface pad" aria-labelledby="run-timeline-heading">
      <h2 id="run-timeline-heading">Run timeline</h2>
      {hasRuns ? (
        <>
          {state.runHistory?.ok &&
            (state.runHistory.old ||
              state.now - Date.parse(state.runHistory.at) >= 60_000 ||
              (state.connection.state === "shown" && state.connection.problem)) && (
              <p className="orange">Runs last read at {clock(state.runHistory.at)}.</p>
            )}
          <RunHistory {...history} />
          {(path || visits.length > 0 || card?.saying) && (
            <details>
              <summary>Stage details</summary>
              {stages}
            </details>
          )}
        </>
      ) : (
        <>
          {stages}
          {state.runHistory && <p className="small">{history ? "No runs recorded." : "Run history unavailable."}</p>}
        </>
      )}
      {stepsNote && <p>{stepsNote}</p>}
    </section>
  );
}
