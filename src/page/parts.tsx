// What the board and the page of an item both show.
import type { Critical } from "../reads.ts";
import type { Problem } from "./source.ts";
import type { Card } from "./view.ts";

export const PROBLEMS: Readonly<Record<Problem, string>> = {
  offline:
    "The board doesn't answer. The terminal in which pnpm factory:up runs says why. If it doesn't run, start it.",
  no_answer:
    "The factory doesn't answer. The terminal in which pnpm factory:up runs says why. If it doesn't run, start it.",
  no_project: "This factory has no project with the ID in the page's address. Open one from the list of all projects.",
  login_refused:
    "The factory no longer accepts the board's login. Stop pnpm factory:up and start it again: that gives it a new one.",
};

export function TrackerLink({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className="link">
      Tracker ↗
    </a>
  );
}

export function PullRequest({ pullRequest }: Pick<Card, "pullRequest">) {
  if (!pullRequest) return null;
  const text = `Pull request ${pullRequest.label}`;
  return pullRequest.url === undefined ? (
    <p>{text}</p>
  ) : (
    <a href={pullRequest.url} target="_blank" rel="noreferrer">
      {text}
    </a>
  );
}

export function CriticalWord({ critical, reasons }: { readonly critical: Critical; reasons: readonly string[] }) {
  switch (critical.state) {
    case "critical":
      return (
        <div className="critical">
          <strong>Critical change</strong>
          <ul>
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      );
    case "not_critical":
      return <p>No rule calls it critical</p>;
    case "unknown":
      return (
        <p className="critical">
          <strong>Unknown whether the change is critical</strong>
        </p>
      );
  }
}
