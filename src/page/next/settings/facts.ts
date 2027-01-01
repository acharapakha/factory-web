import { failureText, projectText } from "@acharapakha/factory-client/words";
import type { ProjectList, ProjectRow } from "../../../projects.ts";
import type { Admission } from "../../../reads.ts";
import type { QueueState } from "../../controller.ts";
import { isAnswerOld, isQueueReadOld, trackerName } from "../../queue-rules.ts";
import { age, clock } from "../../view.ts";

export const unreadableStarts = "Starts couldn't be read";
export const unreported = "The board didn't report capacity or start mode.";
export const oldList = "The project list is old.";
export const missingState = "The factory didn't report this project's state.";
export const unreadableList = "Projects couldn't be read.";
export const refreshing = "Waiting for a new project list after the request.";
export const unknownStarts = "Start status unknown";

export function starts(state: ProjectRow["state"] | undefined, admission?: Admission) {
  if (state === "paused" || state === "archived") return "New starts closed";
  if (!admission) return unreadableStarts;
  if (state !== undefined && state !== "ready")
    return ["checking", "setting_up", "starting", "down", "refused"].includes(state)
      ? "Nothing starts until the project is ready"
      : unknownStarts;
  return admission.draining ? "New starts closed · Draining" : "New starts open";
}

/** How a project or a request looks, by the colours of the board's states. */
export const markOf = ({ state }: ProjectRow): string =>
  ({
    ready: "ready",
    down: "failed",
    refused: "failed",
    checking: "working",
    setting_up: "working",
    starting: "working",
  })[state as string] ?? "quiet";

type Rows = Extract<ProjectList, { readonly state: "listed" }>;

/** A refused change is a row of its own. It stands at the project that it was for. */
const refusedChanges = (rows: readonly ProjectRow[], projectId: string | undefined) =>
  rows.filter(
    (row) => !row.projectId && row.state === "refused" && row.changeOf !== undefined && row.changeOf === projectId,
  );
export const shownRows = (list: Rows): readonly ProjectRow[] => {
  const changes = new Set(list.rows.flatMap((row) => refusedChanges(list.rows, row.projectId)));
  return list.rows.filter((row) => !changes.has(row));
};

export const undatedChange =
  "The factory didn’t report when the settings changed. Check the project file for the current settings.";

export function settingsRefusal(
  rows: readonly ProjectRow[],
  projectId: string,
  project: ProjectRow | undefined,
  commandId?: string,
) {
  const refusals = refusedChanges(rows, projectId);
  if (commandId) return refusals.find((row) => row.requestId === commandId);
  if (!project || !refusals.length) return undefined;

  // After a reload, refusals have their own rows. Compare their times with the applied project row.
  const appliedAt = Date.parse(project.since ?? "");
  if (!Number.isFinite(appliedAt) && project.requestId) return "undated" as const;
  const dated = refusals.map((row) => ({ row, at: Date.parse(row.since ?? "") }));
  if (dated.some(({ at }) => !Number.isFinite(at))) {
    return dated.length === 1 && !Number.isFinite(appliedAt) ? refusals[0] : ("undated" as const);
  }
  dated.sort((a, b) => b.at - a.at);
  const latest = dated[0];
  if (!latest || latest.at <= appliedAt) return undefined;
  return dated[1]?.at === latest.at ? ("undated" as const) : latest.row;
}

export function settingsRefusalText(row: ProjectRow) {
  const { problem } = row;
  // For team_in_use, subject is the other project, not the team.
  if ((problem?.code === "team_not_found" || problem?.code === "team_ambiguous") && problem.subject && !row.linearTeam)
    return projectText({ ...row, linearTeam: problem.subject });
  return projectText(row);
}

export const policy = ({ mode }: Admission) => (mode === "auto" ? "Automatic" : "Manual");

export function github(repository: string) {
  const path = /^(?:https:\/\/github\.com\/)?([a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+)$/i.exec(repository)?.[1];
  if (path && !/\/\.{1,2}$/.test(path)) return `https://github.com/${path}`;
}

export const when = (at: string, now: number) => `${clock(at)} (${age(at, now)})`;

export function trackerReason(projectId: string, state: QueueState, now: number) {
  const { queue, failed } = state;
  if (failed || (queue && queue.projectId !== projectId))
    return "The factory didn't return a usable tracker status for this project.";
  if (!queue) return;
  if (isQueueReadOld(state, now)) return "The board hasn't read the tracker status in the last minute.";
  if (queue.source && !queue.answer) return "The factory didn't report a successful sync.";
}

export function tracker(projectId: string, state: QueueState, now: number) {
  const { queue } = state;
  if (!queue || queue.projectId !== projectId) return "Tracker couldn't be read";
  const { asking, source, answer, failure } = queue;
  const old = isQueueReadOld(state, now);
  if (!source) return old ? "Tracker couldn't be read" : "No readable tracker";
  const messages = [trackerName(source)];
  if (old) messages.push("Status out of date");
  if (asking && !old) messages.push("Checking…");
  if (failure) messages.push(`No answer at ${when(failure.at, now)}. ${failureText(failure.reason)}`);
  if (answer)
    messages.push(`${isAnswerOld(answer.at, now) ? "Old answer" : "Last reached"} at ${when(answer.at, now)}`);
  else messages.push("Last sync unknown");
  return messages.join(" · ");
}
