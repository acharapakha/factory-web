import type { RunHistory as History } from "../../../reads.ts";
import { lasted } from "../../live.ts";
import { attemptCost } from "../../numbers.ts";

const roles = { wrote: "Writer", reviewed: "Reviewer", planned: "Planner", helped: "Helper" };

export function RunHistory({ runs, reviews }: History) {
  // The released report orders runs by time and numbers starts, with no number for unlinked work.
  const rounds = Map.groupBy(runs, ({ tryNumber }) => tryNumber);
  const reviewByRun = new Map(reviews.map((review) => [review.runId, review]));
  const ordered = [...rounds].sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity));
  return (
    <>
      <p className="small">Costs are estimates at list prices.</p>
      {ordered.map(([number, turns]) => {
        const heading = number === null ? "Round unknown" : `Round ${number}`;
        return (
          <div className="visit runRound" key={heading}>
            <h3>{heading}</h3>
            <ol aria-label={heading}>
              {turns.map((run) => {
                const elapsed = Date.parse(run.endedAt ?? "") - Date.parse(run.startedAt ?? "");
                const cost = attemptCost({
                  usd: run.pricedUsd,
                  atMost: run.atMost,
                  unpriced: run.unpriced || !run.countsComplete ? 1 : 0,
                });
                const review = reviewByRun.get(run.runId);
                const objections =
                  review?.answer === "ask_owner"
                    ? review.reasons.length
                      ? review.reasons.map(({ text }) => text)
                      : [review.summary]
                    : [];
                return (
                  <li key={run.runId}>
                    <div>
                      <strong>{run.part ? roles[run.part] : "Role unknown"}</strong>
                      {run.purpose && (
                        <>
                          {" "}
                          · <bdi>{run.purpose}</bdi>
                        </>
                      )}
                      {" · "}
                      <bdi>
                        {run.program ?? "Program unknown"} / {run.model ?? "Model unknown"}
                      </bdi>
                      {" · "}
                      <bdi>{run.result || "Result unknown"}</bdi>
                      {" · "}
                      {elapsed >= 0 ? lasted(elapsed) : "Duration unknown"}
                      {" · "}
                      {cost ?? "Cost unknown"}
                      {cost && (run.unpriced || !run.countsComplete) && " (partial)"}
                    </div>
                    {objections.map((text, index) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: recorded objection order
                      <blockquote key={index}>
                        <bdi>“{text}”</bdi>
                      </blockquote>
                    ))}
                    {run.part === "reviewed" && !review && <p className="small">Review details unavailable.</p>}
                  </li>
                );
              })}
            </ol>
          </div>
        );
      })}
    </>
  );
}
