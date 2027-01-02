import { failureText, projectText } from "@acharapakha/factory-client/words";
import type { ProjectList, ProjectRow } from "../../../projects.ts";
import type { Admission } from "../../../reads.ts";
import type { QueueState } from "../../controller.ts";
import { beforeSettingsSave, refusedChanges } from "../../project-settings-history.ts";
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

/** A refused change stands at the project that it was for. */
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
  if (!project || !refusals.length) return undefined;

  const stopped = project.state === "paused" || project.state === "archived";
  const appliedAt = Date.parse(project.since ?? "");
  const attempts = refusals
    .map((row) => {
      const at = Date.parse(row.since ?? "");
      return { row, at: Number.isFinite(at) ? at : -Infinity };
    })
    .sort((a, b) => b.at - a.at);
  const isEarlier = ({ row, at }: (typeof attempts)[number]) =>
    stopped || beforeSettingsSave(projectId, row.requestId) || (Number.isFinite(at) && at <= appliedAt);

  const matching = commandId && attempts.find(({ row }) => row.requestId === commandId);
  if (matching && !stopped) return { row: matching.row, earlier: false };
  const current = attempts.filter((attempt) => !isEarlier(attempt));
  const latest = current[0];
  if (!latest || commandId) {
    const earlier = attempts.find(isEarlier);
    return earlier && { row: earlier.row, earlier: true };
  }
  // With no matching press, a missing time or a tie can leave the order unknown.
  if (!Number.isFinite(appliedAt) && project.requestId) return "undated" as const;
  if (current.some(({ at }) => !Number.isFinite(at))) {
    return current.length === 1 && !Number.isFinite(appliedAt)
      ? { row: latest.row, earlier: false }
      : ("undated" as const);
  }
  return current[1]?.at === latest.at ? ("undated" as const) : { row: latest.row, earlier: false };
}

export function settingsRefusalText(row: ProjectRow) {
  const { problem } = row;
  // For team_in_use, subject is the other project, not the team.
  if ((problem?.code === "team_not_found" || problem?.code === "team_ambiguous") && problem.subject && !row.linearTeam)
    return projectText({ ...row, linearTeam: problem.subject });
  return projectText(row);
}

export const policy = ({ mode }: Admission) => (mode === "auto" ? "Automatic" : "Manual");

const WORK_TYPES: Readonly<Record<string, string>> = {
  ticket_with_review: "With agent review",
  ticket_without_validation: "Without agent review",
};
/** The factory lists no work types, so a project's own stay beside the two that come with every factory. */
export const workTypes = (...own: (string | undefined)[]) => [
  ...new Set([...Object.keys(WORK_TYPES), ...own.flatMap((type) => type || [])]),
];
export const workTypeName = (type: string) => WORK_TYPES[type] ?? type;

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
