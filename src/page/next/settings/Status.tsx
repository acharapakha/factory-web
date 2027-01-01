import * as words from "@acharapakha/factory-client/words";
import type { RefObject } from "react";
import type { ProjectRow } from "../../../projects.ts";
import type { Admission } from "../../../reads.ts";
import { PROBLEMS } from "../../parts.tsx";
import { controlNotice } from "../../project-notices.ts";
import { checkingSettings, isOld } from "../../project-words.ts";
import type { ProjectsSnapshot, ProjectsStore } from "../../projects-store.ts";
import { isLate } from "../../silence.ts";
import { clock } from "../../view.ts";
import { Count } from "../ui/Count.tsx";
import { Notice } from "../ui/controls.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import {
  markOf,
  missingState,
  oldList,
  refreshing,
  settingsRefusalText,
  starts,
  unknownStarts,
  unreadableList,
  unreadableStarts,
  unreported,
  when,
} from "./facts.ts";

const focus = (node: HTMLElement | null) => node?.focus();
const unknownState = "The board doesn't recognize this project state.";
const tone = (mark: string) =>
  mark === "ready" ? "green" : mark === "failed" ? "red" : mark === "working" ? "blue" : "orange";

export function EarlierAttempt({ row }: { row: ProjectRow }) {
  const at = row.since && Number.isFinite(Date.parse(row.since)) ? row.since : undefined;
  return (
    <p className="small">
      Earlier attempt
      {at && (
        <>
          {" "}
          at <time dateTime={at}>{clock(at)}</time>
        </>
      )}
      . {settingsRefusalText(row)}
    </p>
  );
}

export function unknownFact(text: string, reason: string) {
  return (
    <Count inline="text" value="?" reason={reason}>
      {text}
    </Count>
  );
}

export function Pill({
  row,
  old,
  pending,
  waitingForSetup,
}: {
  row: ProjectRow | undefined;
  old: boolean;
  pending: boolean;
  waitingForSetup?: boolean;
}) {
  const waiting = row?.state === "ready" && waitingForSetup;
  const label = pending
    ? "Refreshing…"
    : waiting
      ? "Waiting for setup approval"
      : row
        ? words.projectLook(row.state)
        : "State unavailable";
  const missing = !row ? missingState : label === "Unknown" ? unknownState : undefined;
  const reason = pending ? refreshing : old ? oldList : row && checkingSettings(row) ? words.projectText(row) : missing;
  return (
    <span className={`pill ${row && !old && !pending && !waiting ? tone(markOf(row)) : "orange"}`} role="status">
      <i />
      {reason ? unknownFact(label, reason) : label}
    </span>
  );
}

export function startStatus(row: ProjectRow | undefined, admission: Admission | undefined, unavailable?: string) {
  if (unavailable) return unknownFact(unreadableStarts, unavailable);
  const status = starts(row?.state, admission);
  if (status === unreadableStarts) return unknownFact(status, unreported);
  if (status === unknownStarts) return unknownFact(status, unknownState);
  return status;
}

export function ListStatus({
  projects,
  snapshot,
  now,
  connected,
}: {
  projects: ProjectsStore;
  snapshot: ProjectsSnapshot;
  now: number;
  connected?: boolean;
}) {
  const { list, at, problem } = snapshot;
  const late = isLate(snapshot.silentSince, now);
  if (!list)
    return problem && late ? (
      <Notice>
        <strong>{unreadableList}</strong> {PROBLEMS[problem]}{" "}
        <button type="button" aria-label="Retry project list" onClick={projects.retry}>
          Retry
        </button>
      </Notice>
    ) : connected ? (
      <Skeleton shape="rows" count={3} />
    ) : null;
  if (isOld(snapshot, now) && !late)
    return at && <p className="small lastRead">As of {clock(at)}. Project controls wait for a new answer.</p>;
  if (late)
    return (
      <Notice>
        {at && <strong>Old project list from {when(at, now)}.</strong>}
        {problem && PROBLEMS[problem]} Project controls are unavailable. This page retries automatically.
      </Notice>
    );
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
