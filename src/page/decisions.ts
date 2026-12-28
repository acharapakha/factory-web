// What needs the owner, as one list. Pure, like view.ts.
import type { Board, OpenQuestion, OpenStep } from "../reads.ts";
import { openElsewhere } from "./queue-view.ts";
import { type ApprovalCard, type Card, viewOf } from "./view.ts";

interface Row {
  /** Made from the kind and the identity of the record, so it stays when words or places change. */
  readonly id: string;
  readonly itemId?: string;
  /** The key of the ticket. */
  readonly ticket?: string;
  /** Since when it waits. Absent when that isn't known. */
  readonly since?: string;
  readonly ageMs?: number;
}
export type Decision = Row &
  (
    | { readonly kind: "approval"; readonly record: ApprovalCard }
    | { readonly kind: "question"; readonly record: OpenQuestion }
    | { readonly kind: "step"; readonly record: OpenStep }
    | { readonly kind: "attention"; readonly record: Card }
  );
export interface Count {
  /** How many records are here. */
  readonly known: number;
  /** Whether there are no others now. */
  readonly complete: boolean;
}
export interface Decisions {
  readonly rows: readonly Decision[];
  readonly counts: Readonly<Record<Decision["kind"], Count>>;
  readonly total: Count;
  readonly fresh: boolean;
}

/** After these nothing asks any more. */
const OVER = ["stopping", "delivered", "closed", "failed", "cancelled"];

const idOf = (kind: Decision["kind"], ...identity: readonly string[]) => JSON.stringify([kind, ...identity]);

/** When it began to wait, and for how long as of the answer. */
function waited(since: string, now: number): Pick<Row, "since" | "ageMs"> {
  const ageMs = now - Date.parse(since);
  if (Number.isNaN(ageMs)) return {};
  return { since, ...(ageMs >= 0 && { ageMs }) };
}

const of = (itemId: string | undefined, ticket: string | undefined): Pick<Row, "itemId" | "ticket"> => ({
  ...(itemId !== undefined && { itemId }),
  ...(ticket !== undefined && { ticket }),
});

/** Rows that tie stand by ID, but the questions of one conversation stand in the order in which they were asked. */
function tieOf(row: Decision): readonly [group: string, sequence: number] {
  if (row.kind !== "question") return [row.id, 0];
  return [idOf(row.kind, row.record.itemId, row.record.pipelineId), row.record.sequence];
}
const compare = (a: string, b: string) => Number(a > b) - Number(a < b);
const timeOf = ({ since }: Row) => (since === undefined ? Number.MAX_VALUE : Date.parse(since));
function byAge(a: Decision, b: Decision): number {
  const [group, sequence] = tieOf(a);
  const [otherGroup, otherSequence] = tieOf(b);
  return timeOf(a) - timeOf(b) || compare(group, otherGroup) || sequence - otherSequence || compare(a.id, b.id);
}
const mayBeCritical = (row: Decision) => row.kind === "approval" && row.record.critical.state !== "not_critical";

export function decisionsOf(
  board: Board,
  now: number,
  fresh: boolean,
  order: "critical" | "oldest" = "critical",
): Decisions {
  const view = viewOf(board, now, fresh);
  const statuses = new Map(board.items.map(({ status }) => [status.itemId as string, status.status]));
  const tickets = new Map(board.items.map(({ status, ticket }) => [status.itemId as string, ticket.key]));
  // By ID, so that a record that is here twice counts once.
  const rows = new Map<string, Decision>();
  const add = (row: Decision) => {
    if (!rows.has(row.id)) rows.set(row.id, row);
  };

  for (const record of view.approvals)
    add({
      kind: "approval",
      id: idOf("approval", record.approvalId, record.scopeDigest),
      record,
      ...of(record.itemId, record.card?.ticket),
      ...waited(record.createdAt, view.now),
    });
  for (const record of board.questions ?? board.partialQuestions ?? []) {
    if (OVER.includes(statuses.get(record.itemId) ?? "")) continue;
    add({
      kind: "question",
      id: idOf("question", record.itemId, record.pipelineId, record.id),
      record,
      ...of(record.itemId, tickets.get(record.itemId)),
      ...waited(record.openedAt, view.now),
    });
  }
  for (const record of board.steps ?? board.partialSteps ?? [])
    add({ kind: "step", id: idOf("step", record.stepId), record, ...waited(record.createdAt, view.now) });

  const represented = new Set([...rows.values()].map(({ itemId }) => itemId));
  // The time on a card is that of its last step, which needn't be when it began to wait.
  for (const record of view.look)
    if (!represented.has(record.itemId))
      add({ kind: "attention", id: idOf("attention", record.itemId), record, ...of(record.itemId, record.ticket) });

  const elsewhere = openElsewhere(board);
  const allWork = elsewhere === 0 || (elsewhere === undefined && !board.older);
  // An item in a state that can't be told may be at work and ask something.
  const allAsked = allWork && !board.items.some(({ status }) => status.status === "unknown");
  const complete: Record<Decision["kind"], boolean> = {
    approval: board.approvals !== null && board.allApprovals,
    question: board.questions !== undefined && allAsked,
    step: board.steps !== undefined,
    attention: allWork && view.unknown.every(({ itemId }) => represented.has(itemId)),
  };

  const list = [...rows.values()].toSorted(
    (a, b) => (order === "critical" ? Number(mayBeCritical(b)) - Number(mayBeCritical(a)) : 0) || byAge(a, b),
  );
  const count = (kind: Decision["kind"]): Count => ({
    known: list.filter((row) => row.kind === kind).length,
    complete: fresh && complete[kind],
  });
  const counts = {
    approval: count("approval"),
    question: count("question"),
    step: count("step"),
    attention: count("attention"),
  };
  return {
    rows: list,
    counts,
    total: { known: list.length, complete: Object.values(counts).every((each) => each.complete) },
    fresh,
  };
}
