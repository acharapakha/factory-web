import { checkpointsOf } from "../../checkpoints.ts";
import type { BoardSnapshot } from "../../controller.ts";
import { withReview } from "../../path.ts";
import { segmentsOf } from "../../segments.ts";
import { clock, type ItemView } from "../../view.ts";
import { visitText } from "../overview/visits.ts";

type Props = { state: BoardSnapshot; item: ItemView };

export function Timeline({ state, item }: Props) {
  const path = segmentsOf(item.card?.path && withReview(item.card.path, state.review), state.checkpoints);
  if (!path) return null;
  return (
    <section className="stream surface pad">
      <h2>Run timeline</h2>
      {path.again && <p>Sent back for another pass.</p>}
      {path.parts.map(({ part: { name, state: status, says, when, quote }, word, visits }) => (
        <div className="visit" key={name} data-state={status}>
          <div className="row wrap">
            <strong className="grow">{name}</strong>
            {when && (
              <time title={when.word} dateTime={when.at}>
                {clock(when.at)}
              </time>
            )}
            {word}
            {visitText(visits, path.read)}
          </div>
          {status !== "expected" && status !== "not_reached" && <p>{says}</p>}
          {quote?.map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: recorded review order
            <blockquote key={i}>
              <bdi>“{line}”</bdi>
            </blockquote>
          ))}
        </div>
      ))}
      {path.partial && <p>Other stages are unknown for this kind of work.</p>}
    </section>
  );
}

export function Visits({ state, item }: Props) {
  const told = checkpointsOf(
    state.checkpoints,
    item.card?.path?.fresh && item.card.state === "working" ? item.run : undefined,
    true,
  );
  if (!told?.last)
    return item.card?.saying ? (
      <p>
        Agent · <bdi>“{item.card.saying}”</bdi>
      </p>
    ) : null;
  return (
    <section className="surface pad stream">
      <h2>Stage visits</h2>
      {told.old && <p className="orange">Visits are out of date.</p>}
      {[...told.earlier, told.last].map((v) => (
        <div key={v.key} className="visit">
          <div className="row wrap">
            <strong className="grow">{v.name}</strong>
            <span className="small">
              {v.startedAt && clock(v.startedAt)}
              {v.endedAt && ` – ${clock(v.endedAt)}`}
            </span>
          </div>
          {v.steps.map((step) => (
            <div key={`${step.runId} ${step.number}`} className="entry">
              <time dateTime={step.recordedAt}>{clock(step.recordedAt)}</time>
              <div>
                Agent{told.now && step === told.last?.steps.at(-1) ? " now" : ""} · <bdi>“{step.step.now}”</bdi>
                {step.step.next?.map((next, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: recorded step order
                  <p key={i}>
                    Expected next · <bdi>“{next}”</bdi>
                  </p>
                ))}
              </div>
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
