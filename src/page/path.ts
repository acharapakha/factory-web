// The parts that a ticket goes through, and where it is among them. Pure, so it can be tested without a browser.
import type { State } from "@acharapakha/factory-client/words";
import type { Board, OpenApproval } from "../reads.ts";

type Row = Board["items"][number];

/**
 * `done` needs a record that proves it. `expected` is only what the kind of work says will follow. `not_reached` is what
 * would have followed in a ticket that has ended. `unknown` is what the records can't tell.
 */
export type PartState = "done" | "now" | "needs_you" | "stuck" | "ended" | "expected" | "not_reached" | "unknown";
export interface Part {
  readonly name: string;
  readonly state: PartState;
  /** What shows that it is so. */
  readonly says: string;
  readonly when?: { readonly word: string; readonly at: string };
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
    // Checks can also fail before the approval, so their failure alone doesn't prove that anything was approved.
    if (at === 2) {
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

/**
 * A ticket goes on from a review that broke or took too long, too. So a review is done only if every stage before the
 * present one has a task and all of them are completed. The records don't say which task was the review.
 */
function reviewed({ row }: Facts): Part {
  const { stage, tasks } = row.status;
  const whole =
    stage?.stageId === SHIP.id &&
    tasks.variant === "known" &&
    tasks.omitted === 0 &&
    tasks.items.length === stage.traversalSeq - 1 &&
    tasks.items.every(({ run }) => run?.phase === "completed");
  return whole
    ? done(REVIEW.name, "The reviewer finished. That doesn't say what the review found.")
    : unknown(REVIEW.name, "The ticket went on, but nothing here shows that the reviewer finished.");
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
    if (id === REVIEW.id) return [reviewed(facts)];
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
      if (id === REVIEW.id) return [reviewed(facts)];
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
