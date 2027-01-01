import type { RunHistory as History } from "../../../reads.ts";
import { lasted } from "../../live.ts";
import { attemptCost } from "../../numbers.ts";

const roles = { wrote: "Writer", reviewed: "Reviewer", planned: "Planner", helped: "Helper" };

export function RunHistory({ runs, reviews }: History) {
  // Runs are in time order. Within a start, writing after review begins another round.
  const starts = Map.groupBy(runs, ({ tryNumber }) => tryNumber);
  const rounds: History["runs"][number][][] = [];
  for (const [, runsOfStart] of [...starts].sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity))) {
    let round: History["runs"][number][] | undefined;
    let reviewed = false;
    for (const run of runsOfStart) {
      if (!round || (reviewed && run.part === "wrote")) {
        round = [];
        rounds.push(round);
        reviewed = false;
      }
      round.push(run);
      if (run.part === "reviewed") reviewed = true;
    }
  }
  const reviewByRun = new Map(reviews.map((review) => [review.runId, review]));
  return (
    <>
      <p className="small">Costs are estimates at list prices.</p>
      {rounds.map((turns, index) => {
        const heading = `Round ${index + 1}`;
        return (
          <div className="visit runRound" key={turns[0]?.runId}>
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
