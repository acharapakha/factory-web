import type { ReactNode } from "react";
import { PREPARING } from "../../run-state.ts";
import { type AgentWork, clock } from "../../view.ts";

export function AgentWorkStatus({
  work,
  controls,
}: {
  work: AgentWork;
  controls?: (runId: string, name: string) => ReactNode;
}) {
  if (work.state === "unknown") return <span className="agentWork muted">Whether an agent is at work is unknown.</span>;
  if (work.state === "idle") {
    return (
      <span className="agentWork">
        <span className="orange">No agent is at work</span>
        <span>{work.reason}</span>
        {work.retryAt && (
          <span>
            Next try at <time dateTime={work.retryAt}>{clock(work.retryAt)}</time>.
          </span>
        )}
      </span>
    );
  }
  return (
    <span className="agentWork">
      {work.agents.map(({ runId, phase, report, reportAge, activeAge, quiet }, index) => {
        const name = work.agents.length > 1 ? `Agent ${index + 1}` : "Agent";
        const buttons = controls?.(runId, name);
        const status = activeAge
          ? `The agent is alive, last active ${activeAge}.`
          : PREPARING.includes(phase) || phase === "attached"
            ? "Preparing the agent's run."
            : phase === "recovering"
              ? "Recovering the agent's run."
              : phase === "idle"
                ? "The agent is between turns."
                : "The factory shows an active run. No progress report is available.";
        return (
          <span key={runId} className="agentWork">
            {buttons}
            <span>
              {!buttons && (report || work.agents.length > 1) && `${name} · `}
              {quiet && <span className="orange">Gone quiet · {quiet}</span>}
              {report ? `${quiet ? " · " : ""}“${report.activity}”` : !quiet && status}
            </span>
            {report && (
              <>
                <progress value={report.percent} max={100} aria-label={`${name} progress`} />
                <span className="muted">
                  {report.percent}% done · about {report.minutes} min left when reported ·{" "}
                  <time dateTime={report.at}>{reportAge === "just now" ? "said just now" : `said ${reportAge}`}</time>
                </span>
              </>
            )}
          </span>
        );
      })}
    </span>
  );
}
