// The parts that a ticket goes through, and where it is among them. Pure, so it can be tested without a browser.
import type { State } from "@acharapakha/factory-client/words";
import type { Board, OpenApproval, Review } from "../reads.ts";

type Row = Board["items"][number];

/**
 * `done` needs a record that proves it. `expected` is only what the kind of work says will follow. `not_reached` is what
 * would have followed in a ticket that has ended. `unknown` is what the records can't tell.
 */
export type PartState =
  "done" | "unfinished" | "now" | "needs_you" | "stuck" | "ended" | "expected" | "not_reached" | "unknown";
export interface Part {
  readonly name: string;
  readonly state: PartState;
  /** What shows that it is so. */
  readonly says: string;
  readonly when?: { readonly word: string; readonly at: string };
  /** What an agent wrote about it. It proves nothing. */
  readonly quote?: readonly string[];
}
export interface Path {
  readonly parts: readonly Part[];
  /** The ticket was sent back and goes through its parts once more. */
  readonly again: boolean;
  /** The kind of work isn't known here, so neither is what comes before or after. */
  readonly partial: boolean;
  /** Whether this is how it is, or only how it was when the factory last answered. */
  readonly fresh: boolean;
}

interface Stage {
  readonly id: string;
  readonly name: string;
}
const WRITE = { id: "implement", name: "Write" };
const REVIEW = { id: "review", name: "Review" };
const SHIP = { id: "ship", name: "Ship" };
/** The stages of each kind of work in their order. A stage is entered only from the one before, or after a return. */
const KINDS: Readonly<Record<string, readonly Stage[]>> = {
  ticket_with_review: [WRITE, REVIEW, SHIP],
  ticket_without_validation: [WRITE, SHIP],
  research: [
    { id: "brief", name: "Brief" },
    { id: "investigate", name: "Research" },
  ],
};
/** How many stages a change of this kind goes through when nothing sends it back. Undefined for work that ships nothing. */
export function stagesToShip(kind: string | undefined): number | undefined {
  const stages = kind !== undefined && Object.hasOwn(KINDS, kind) ? KINDS[kind] : undefined;
  return stages?.at(-1) === SHIP ? stages.length : undefined;
}
/** What a stage is called here. */
export const stageName = (id: string): string | undefined =>
  Object.values(KINDS)
    .flat()
    .find((stage) => stage.id === id)?.name;
/** The stages in which no agent tells its steps. */
export const TOLD_BY_NOBODY: ReadonlySet<string> = new Set([REVIEW.id, SHIP.id]);
const DIRECTION = "Your direction";
const SHIPPING = ["Approval", "Push and pull request", "Checks", "Merge"] as const;

interface Facts {
  readonly row: Row;
  /** What the card of the ticket says about it. */
  readonly card: { readonly state: State; readonly says: string };
  /** The requests that wait for the owner on this ticket. */
  readonly open: readonly OpenApproval[];
  /** Whether the inbox was read to its end. */
  readonly inboxRead: boolean;
  readonly fresh: boolean;
}

const FOLLOWS = "It follows if all goes as planned.";
const expected = (name: string): Part => ({ name, state: "expected", says: FOLLOWS });
const notReached = (name: string): Part => ({ name, state: "not_reached", says: "The ticket didn't get here." });
const done = (name: string, says: string): Part => ({ name, state: "done", says });
const unknown = (name: string, says: string): Part => ({ name, state: "unknown", says });

/** The reasons of an end that name the part of shipping they belong to. A new code names none. */
function endedAt(reason: string | undefined): number | undefined {
  const code = reason?.split(":")[0] ?? "";
  if (code === "rejected" || code === "approval_expired") return 0;
  return code.startsWith("ci_") && code !== "ci_dispatch_exhausted" ? 2 : undefined;
}

/** Checks can also fail before the approval. Only these failures are those of a change that was sent. */
const SENT = /^ci_(returns_exhausted$|return_unconfirmed$|failed:)/;

function shipping({ row, card, open, inboxRead, fresh }: Facts, firstPass: boolean, over: boolean): Part[] {
  const { progress, reason } = row;
  const { pullRequest: pull, waitsFor } = progress;
  const [approval, push, checks, merge] = SHIPPING;
  const wait = waitsFor?.kind;
  if (pull.variant === "known" && pull.mergeRevision !== undefined)
    return [
      done(approval, "The change was merged, so it was approved."),
      done(push, `Pull request #${pull.number} was opened.`),
      done(checks, "The change was merged, so the checks that it needs had passed."),
      done(merge, "The commit of the merge is recorded."),
    ];
  // After a return the pull request is still that of the earlier change, so it proves nothing about this one.
  const sent = pull.variant === "known" && firstPass ? `Pull request #${pull.number} is open.` : undefined;
  const rest = over ? notReached : expected;
  const given = (says: string) => [done(approval, "The change was sent, so it was approved."), done(push, says)];
  if (over) {
    const at = endedAt(reason.endReason);
    const end = (name: string): Part => ({ name, state: "ended", says: card.says });
    if (at === 0) return [end(approval), rest(push), rest(checks), rest(merge)];
    if (at === 2) {
      if (SENT.test(reason.endReason ?? ""))
        return [...given(sent ?? "The checks ran on it."), end(checks), rest(merge)];
      const why = "The ticket ended at the checks. Whether this came before isn't recorded.";
      return [...(sent ? given(sent) : [unknown(approval, why), unknown(push, why)]), end(checks), rest(merge)];
    }
    const why = "The ticket ended in one of these parts. Which one isn't recorded.";
    return [
      ...(sent ? given(sent) : [unknown(approval, why), unknown(push, why)]),
      unknown(checks, why),
      unknown(merge, why),
    ];
  }
  const [first] = open;
  if (first)
    return [
      {
        name: approval,
        state: "needs_you",
        says: `The change ${fresh ? "waits" : "waited"} for your approval.`,
        when: { word: "Asked", at: first.createdAt },
      },
      ...[push, checks, merge].map(rest),
    ];
  if (wait === "checks") {
    const state = card.state === "needs_you" || card.state === "stuck" ? card.state : "now";
    const until = reason.ciWaitUntil;
    return [
      ...given(sent ?? "The factory waits for the checks on it."),
      {
        name: checks,
        state,
        says: card.says,
        ...(until !== undefined && { when: { word: "Waits until", at: until } }),
      },
      rest(merge),
    ];
  }
  const checksUnknown =
    wait === "code_host" ? "The code host can't be read at the moment." : "Nothing is recorded about them now.";
  if (sent) return [...given(sent), unknown(checks, checksUnknown), rest(merge)];
  return [
    unknown(
      approval,
      inboxRead && fresh
        ? "No request waits for you. Whether one is being prepared or was approved isn't recorded."
        : "The inbox can't be read in full, so a request may wait for you.",
    ),
    ...[push, checks, merge].map(rest),
  ];
}

/** A ticket also goes on from a review that broke or took too long, and the board reads nothing that tells them apart. */
const REVIEWED = unknown(
  REVIEW.name,
  "The ticket went on from the review. Whether the reviewer finished isn't known on this board.",
);

/** The page of a ticket reads what its last review said. An answer counts only for the change that shipping is about. */
export function withReview(path: Path, review: Review | undefined): Path {
  if (review?.variant !== "answered" && review?.variant !== "unanswered") return path;
  const part: Part =
    review.variant === "unanswered"
      ? { name: REVIEW.name, state: "unfinished", says: "The review ended without a valid answer." }
      : {
          ...done(
            REVIEW.name,
            review.answer === "approve"
              ? "The reviewer has no objection."
              : review.answer === "ask_owner"
                ? "The reviewer wants you to look at the change."
                : "The reviewer gave an answer that this board doesn't know.",
          ),
          quote: [
            review.summary,
            ...review.reasons.map(({ text, paths }) => (paths.length ? `${text} (${paths.join(", ")})` : text)),
          ],
        };
  return { ...path, parts: path.parts.map((each) => (each === REVIEWED ? part : each)) };
}

/** The parts of a finished ticket. That it is delivered doesn't prove a merge that nothing recorded. */
function delivered(facts: Facts, stages: readonly Stage[]): Part[] {
  const { row, card } = facts;
  const proven = !row.reason.endReason?.startsWith("workflow_end_unproven");
  const merged = row.progress.pullRequest.variant === "known" && row.progress.pullRequest.mergeRevision !== undefined;
  const parts = stages.flatMap(({ id, name }): Part[] => {
    if (id === SHIP.id)
      return merged
        ? shipping(facts, true, true)
        : SHIPPING.map((part) => unknown(part, "The ticket was delivered, but no merge is recorded."));
    if (id === REVIEW.id) return [REVIEWED];
    const part = proven ? done(name, "The ticket was delivered.") : unknown(name, card.says);
    if (id !== "brief") return [part];
    return [part, proven ? done(DIRECTION, "The research went on, so you chose one.") : unknown(DIRECTION, card.says)];
  });
  return parts;
}

/** Nothing for a ticket about which neither the kind of work nor a stage is known. */
export function pathOf(facts: Facts): Path | undefined {
  const { row, card, fresh } = facts;
  const { status, workTypeId, stage, lastTransitionAt, tasks } = row.status;
  const stages = workTypeId !== undefined && Object.hasOwn(KINDS, workTypeId) ? KINDS[workTypeId] : undefined;
  const here = stages?.findIndex(({ id }) => id === stage?.stageId) ?? -1;
  const over = status === "failed" || status === "cancelled";
  const finished = status === "delivered" || status === "closed";
  const present = (name: string): Part => ({
    name,
    state: over ? "ended" : card.state === "needs_you" || card.state === "stuck" ? card.state : "now",
    says: card.says,
    ...(lastTransitionAt !== undefined && { when: { word: over ? "Ended" : "Last step", at: lastTransitionAt } }),
  });
  if (!stages || (stage && here < 0)) {
    if (!stage || finished) return undefined;
    return { parts: [present(`Step “${stage.stageId}”`)], again: false, partial: true, fresh };
  }
  // The numbers of the stages go on over all passes, from 1.
  const again = stage !== undefined && stage.traversalSeq > here + 1;
  if (finished) return { parts: delivered(facts, stages), again, partial: false, fresh };
  const ends = over || status === "stopping";
  const rest = ends ? notReached : expected;
  const parts = stages.flatMap(({ id, name }, index): Part[] => {
    if (index < here) {
      if (id === REVIEW.id) return [REVIEWED];
      const past = done(name, "The ticket went on from here.");
      return id === "brief" ? [past, done(DIRECTION, "You chose one.")] : [past];
    }
    if (id === SHIP.id)
      return index === here ? shipping(facts, stage?.traversalSeq === here + 1, ends) : SHIPPING.map(rest);
    if (index > here) return id === "brief" ? [rest(name), rest(DIRECTION)] : [rest(name)];
    if (id !== "brief") return [present(name)];
    // A completed brief can still be refused, and then the ticket failed for the brief and not for the direction.
    const completed = tasks.variant === "known" && tasks.items.some(({ run }) => run?.phase === "completed");
    const written = completed && (status !== "failed" || row.reason.endReason === "direction_declined");
    return written ? [done(name, "The brief is ready."), present(DIRECTION)] : [present(name), rest(DIRECTION)];
  });
  return { parts, again, partial: false, fresh };
}

const WORDS: Readonly<Record<PartState, { readonly word: string; readonly old: string; readonly mark: string }>> = {
  done: { word: "Done", old: "Done", mark: "✓" },
  unfinished: { word: "Not finished", old: "Not finished", mark: "!" },
  now: { word: "Now", old: "Was at work", mark: "●" },
  needs_you: { word: "Needs you", old: "Needed you", mark: "!" },
  stuck: { word: "Stuck", old: "Was stuck", mark: "!" },
  ended: { word: "Ended here", old: "Ended here", mark: "✕" },
  expected: { word: "Expected", old: "Expected", mark: "○" },
  not_reached: { word: "Not reached", old: "Not reached", mark: "–" },
  unknown: { word: "Unknown", old: "Unknown", mark: "?" },
};
/** The part that the ticket is in, or ended in. */
const isHere = (state: PartState) => ["now", "needs_you", "stuck", "ended"].includes(state);
export const markOf = (state: PartState) => WORDS[state].mark;
/** An old answer never says how something is now. */
export const wordOf = (state: PartState, fresh: boolean) => WORDS[state][fresh ? "word" : "old"];

/** The whole path in one line, for the bar on a card. */
export function pathLine({ parts, again, partial, fresh }: Path): string {
  const count = parts.filter(({ state }) => state === "done").length;
  const at = parts.find(({ state }) => isHere(state)) ?? parts.find(({ state }) => state === "unknown");
  const where = at && `${at.name}: ${wordOf(at.state, fresh).toLowerCase()}`;
  const many = partial ? "what follows is unknown" : `${count} of ${parts.length} parts done`;
  return [where, many, again && "again after a return"].filter(Boolean).join(" · ");
}
