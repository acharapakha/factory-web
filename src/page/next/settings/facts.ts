import { failureText } from "@acharapakha/factory-client/words";
import type { ProjectRow } from "../../../projects.ts";
import type { Admission } from "../../../reads.ts";
import type { QueueState } from "../../controller.ts";
import { isAnswerOld, isQueueReadOld, trackerName } from "../../queue-rules.ts";
import { age, clock } from "../../view.ts";

export const unreadableStarts = "Starts couldn't be read";

export function starts(state: ProjectRow["state"] | undefined, admission?: Admission) {
  if (state === "paused" || state === "archived") return "New starts closed";
  if (!admission) return unreadableStarts;
  if (state !== undefined && state !== "ready")
    return ["checking", "setting_up", "starting", "down", "refused"].includes(state)
      ? "Nothing starts until the project is ready"
      : "Start status unknown";
  if (admission.draining) return "New starts closed · Draining";
  return admission.activeItemIds.length >= admission.maxOpen ? "No room for new starts" : "New starts open";
}

export const policy = ({ mode }: Admission) => (mode === "auto" ? "Automatic" : "Manual");
export const capacity = (a: Admission) => `${a.activeItemIds.length} of ${a.maxOpen} open`;

export function github(repository: string) {
  const path = /^(?:https:\/\/github\.com\/)?([a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+)$/i.exec(repository)?.[1];
  if (path && !/\/\.{1,2}$/.test(path)) return `https://github.com/${path}`;
}

export const when = (at: string, now: number) => `${clock(at)} (${age(at, now)})`;

export function tracker(projectId: string, state: QueueState, now: number) {
  const { queue, failed } = state;
  if (!queue || queue.projectId !== projectId)
    return !failed && !queue ? "Checking tracker…" : "Tracker couldn't be read";
  const { asking, source, answer, failure } = queue;
  const old = isQueueReadOld(state, now);
  if (!source) return old ? "Tracker couldn't be read" : "No readable tracker";
  const messages = [trackerName(source)];
  if (old) messages.push("Status out of date");
  if (asking && !old) messages.push("Checking…");
  if (failure) messages.push(`No answer at ${when(failure.at, now)}. ${failureText(failure.reason)}`);
  if (answer)
    messages.push(`${isAnswerOld(answer.at, now) ? "Old answer" : "Last reached"} at ${when(answer.at, now)}`);
  if (!answer && !failure && !asking) messages.push("Last sync unknown");
  return messages.join(" · ");
}
