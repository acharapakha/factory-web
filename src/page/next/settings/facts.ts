import { failureText } from "@acharapakha/factory-client/words";
import type { ProjectRow } from "../../../projects.ts";
import type { Admission } from "../../../reads.ts";
import type { QueueState } from "../../controller.ts";
import { isAnswerOld, trackerName } from "../../queue-rules.ts";
import { age, clock } from "../../view.ts";

export function starts(state: ProjectRow["state"] | undefined, admission?: Admission) {
  if (state === "paused" || state === "archived") return "New starts closed";
  if (admission?.draining) return "New starts closed · Draining";
  if (!admission || (state !== undefined && state !== "ready")) return "New starts unknown";
  return admission.activeItemIds.length >= admission.maxOpen ? "No room for new starts" : "New starts open";
}

export function policy(admission?: Admission) {
  if (!admission) return "Start mode unknown";
  return [
    admission.mode === "auto" ? "Automatic" : admission.mode === "manual" ? "Manual" : "Start mode unknown",
    `${admission.maxOpen} open max`,
  ].join(" · ");
}

export const when = (at: string, now: number) => `${clock(at)} (${age(at, now)})`;

export function tracker(projectId: string, { queue, readAt, failed }: QueueState, now: number) {
  if (!queue || queue.projectId !== projectId)
    return !failed && !queue ? "Checking tracker…" : "Tracker status unknown";
  const { asking, source, answer, failure } = queue;
  const old = failed || readAt === undefined || now - readAt > 60_000;
  if (!source) return old ? "Tracker status unknown" : "No readable tracker";
  const messages = [trackerName(source)];
  if (old) messages.push("Status out of date");
  if (asking && !old) messages.push("Checking…");
  if (failure) messages.push(`No answer at ${when(failure.at, now)}. ${failureText(failure.reason)}`);
  if (answer)
    messages.push(`${isAnswerOld(answer.at, now) ? "Old answer" : "Last reached"} at ${when(answer.at, now)}`);
  if (!answer && !failure && !asking) messages.push("Last contact unknown");
  return messages.join(" · ");
}
