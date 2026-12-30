import * as words from "@acharapakha/factory-client/words";
import type { RefObject } from "react";
import type { ProjectRow } from "../../../projects.ts";
import { PROBLEMS } from "../../parts.tsx";
import { controlNotice, isOld, markOf } from "../../project-words.ts";
import type { ProjectsSnapshot, ProjectsStore } from "../../projects-store.ts";
import { Notice } from "../ui/controls.tsx";
import { when } from "./facts.ts";

const focus = (node: HTMLElement | null) => node?.focus();
const tone = (mark: string) =>
  mark === "ready" ? "green" : mark === "failed" ? "red" : mark === "working" ? "blue" : "orange";

export function Pill({ row, old, pending }: { row: ProjectRow | undefined; old: boolean; pending: boolean }) {
  return (
    <span className={`pill ${row && !old && !pending ? tone(markOf(row)) : "orange"}`} role="status">
      <i />
      {pending ? "Refreshing…" : row ? words.projectLook(row.state) : "State unavailable"}
    </span>
  );
}

export function ListStatus({
  snapshot,
  now,
  connected,
}: {
  snapshot: ProjectsSnapshot;
  now: number;
  connected?: boolean;
}) {
  const { list, at, problem } = snapshot;
  if (isOld(snapshot, now))
    return (
      <Notice>
        {list && at && <strong>Old project list from {when(at, now)}.</strong>}
        {problem && PROBLEMS[problem]} Project controls are unavailable. This page retries automatically.
      </Notice>
    );
  if (!list) return <p role="status">Asking the factory…</p>;
  return connected && at && list.state !== "not_for_login" ? (
    <p className="small lastRead">Connected · Last read at {when(at, now)}</p>
  ) : null;
}

export function ControlResult({
  projects,
  snapshot,
  heading,
}: {
  projects: ProjectsStore;
  snapshot: ProjectsSnapshot;
  heading: RefObject<HTMLElement | null>;
}) {
  const { control } = snapshot;
  const result = controlNotice(control);
  return (
    result && (
      <div className="surface pad stack" role="status" tabIndex={-1} ref={focus}>
        <strong className={result.tone === "bad" ? "red" : ""}>{result.title}</strong>
        <p>{result.text}</p>
        <div>
          <button
            type="button"
            onClick={() => {
              projects.leaveControl();
              heading.current?.focus();
            }}
          >
            {control.state === "unknown" ? "Stop waiting" : "OK"}
          </button>
        </div>
      </div>
    )
  );
}
