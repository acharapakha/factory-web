import type { ReactNode } from "react";
import { PREPARING } from "../../run-state.ts";
import { type AgentWork, type Card, retryText } from "../../view.ts";

export const UNKNOWN_WORK = "Whether an agent is at work is unknown.";

export function AgentWorkStatus({
  work,
  told,
  controls,
}: {
  work: AgentWork;
  /** The card whose own sentences already stand beside this. */
  told?: Card;
  controls?: (runId: string, name: string, phase: string) => ReactNode;
}) {
  if (work.state === "unknown") return <span className="agentWork muted">{UNKNOWN_WORK}</span>;
  if (work.state === "idle") {
    const retry = work.retryAt && retryText(work.retryAt);
    return (
      <span className="agentWork">
        <span className="muted">No agent is at work</span>
        {work.reason !== told?.says && <span>{work.reason}</span>}
        {retry && retry !== told?.next && <span>{retry}</span>}
      </span>
    );
  }
  return (
    <span className="agentWork">
      {work.agents.map(({ runId, phase, report, reportAge, activeAge, quiet }, index) => {
        const name = work.agents.length > 1 ? `Agent ${index + 1}` : "Agent";
        const buttons = controls?.(runId, name, phase);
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
              {quiet && <span className="muted">Last signal · {quiet}</span>}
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
