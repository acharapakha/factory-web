// How long the factory has given no answer. Pure, so it can be tested without a browser.
import type { Board } from "../reads.ts";

/** An update takes about a minute. Only a silence that is much longer is said to be one. */
export const UPDATE_MS = 3 * 60_000;
/** Whether an answer has been missing for longer than an update takes. */
export const isLate = (since: number | undefined, now: number): boolean =>
  since !== undefined && now - since >= UPDATE_MS;

/**
 * Whether an answer lacks a part that the last one had. A factory that stops or starts can give the list of its work and
 * nothing beside it, so such an answer counts as none until the silence is late. The first answer needs the approvals:
 * without them nobody knows whether the owner is needed.
 */
export const lostParts = (before: Board | undefined, { projectId, approvals, ...after }: Board): boolean =>
  before?.projectId === projectId
    ? (before.approvals !== null && approvals === null) ||
      (["questions", "steps", "admission"] as const).some((part) => before[part] && !after[part])
    : approvals === null;

/** Whether a failed read says nothing yet: the factory updates itself, or its silence isn't longer than an update. */
export const isAway = ({
  restarting,
  silentSince,
  now,
}: {
  readonly restarting: boolean;
  readonly silentSince: number | undefined;
  readonly now: number;
}): boolean => restarting || (silentSince !== undefined && !isLate(silentSince, now));
