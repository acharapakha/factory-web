import type { TicketAction } from "../../../actions.ts";
import type { Board, Critical } from "../../../reads.ts";
import type { QueueState } from "../../controller.ts";
import { decisionsOf } from "../../decisions.ts";
import { type LaneRow, lanesOf } from "../../lanes.ts";
import { openElsewhere } from "../../queue-view.ts";
import { PREPARING, runsOf } from "../../runs.ts";
import {
  type ApprovalCard,
  type Card,
  heldApprovalNext,
  sameDay,
  untold,
  viewOf,
  waitingForAgent,
} from "../../view.ts";
import { nextUpNotice } from "../board/model.ts";

export const OVERVIEW_LIMIT = 5;

export interface Need {
  id: string;
  request?: number;
  step?: string;
  card?: Card;
  kind: string;
  title: string;
  ticket?: string | undefined;
  item?: string | undefined;
  reason: string;
  at?: string | undefined;
  /** The key of the decision in the ticket that answers this row. */
  decides?: string | undefined;
}

/** What one decision answers. Other presses decide no row. */
export function decisionKey(action: TicketAction): string | undefined {
  if ("approvalId" in action) return `decide ${action.approvalId} ${action.digest}`;
  if (action.kind === "direction") return `direction ${action.itemId} ${action.revision}`;
  return undefined;
}

/**
 * The row to open after a decision: the one that followed it in `order`, the inbox as it stood with the decided row, and
 * after the last one the first. An old board can still hold rows that are decided.
 */
export function nextNeed(
  { needs, fresh }: { needs: readonly Need[]; fresh: boolean },
  decided: string,
  taken: ReadonlySet<string> = new Set([decided]),
  order: readonly Need[] = needs,
): Need | undefined {
  if (!fresh) return undefined;
  const left = new Map(
    needs.filter((n) => n.item && n.decides !== decided && !(n.decides && taken.has(n.decides))).map((n) => [n.id, n]),
  );
  const at = order.findIndex((n) => n.decides === decided);
  const after = [...order.slice(at + 1), ...order.slice(0, at + 1)].find((n) => left.has(n.id));
  // A row that came since stands in no earlier order.
  return after ? left.get(after.id) : left.values().next().value;
}

/** What Overview shows of the inbox, and how many more there are. Only a question has a deadline, so it comes first. */
export function firstNeeds<N extends Need>(needs: readonly N[]): { first: readonly N[]; more: number } {
  const first = needs.toSorted((a, b) => Number(b.kind === "Question") - Number(a.kind === "Question")).slice(0, 5);
  return { first, more: needs.length - first.length };
}

/** Whether nothing waits but what is decided. Only a whole and fresh answer can tell. */
export const caughtUp = (
  { needs, total, fresh }: { needs: readonly Need[]; total: string; fresh: boolean },
  taken: ReadonlySet<string>,
): boolean => fresh && total !== "?" && needs.every((n) => n.decides && taken.has(n.decides));

function attention(card: Card, row: Board["items"][number] | undefined) {
  const status = row?.status.status;
  if (status === "running" && row?.progress.waitsFor?.kind === "approval") return heldApprovalNext;
  const wait = row?.progress.waitsFor?.kind;
  if ((wait === "plan_publication" || wait === "standstill") && card.next) return card.next;
  if (card.way === "workflow_missing") return "Check the missing workflow before deciding whether to end this item.";
  if (status === "awaiting_type") return "Choose the kind of work for this ticket.";
  if (status === "parked_migration" || status === "parked_runtime")
    return "Provide a replacement for the withdrawn part of the factory.";
  if (card.state === "stuck") return "Check that the factory’s worker is running.";
  return "Decide whether to wait for the agent or cancel this run.";
}

/** The reasons of the rules and the first file they found, with a count of the others. */
function found({ hits }: Extract<Critical, { state: "critical" }>): string {
  const reasons = [...new Set(hits.map((hit) => hit.reason))].join(" ");
  const files = new Set(hits.flatMap((hit) => hit.subjects));
  const [first] = files;
  if (first === undefined) return reasons;
  // A hit lists only its first files, and two rules can find the same ones.
  const more = Math.max(files.size, ...hits.map((hit) => hit.subjectCount)) - 1;
  return `${reasons} In ${first}${more ? ` and ${more} more` : ""}.`;
}

function request(
  id: string,
  request: number,
  at: string | undefined,
  { itemId, card, title, critical, decidable }: ApprovalCard,
): Need {
  return {
    id,
    request,
    item: itemId,
    ticket: card?.ticket,
    title: card?.title || title,
    kind:
      critical.state === "critical"
        ? "Critical approval"
        : critical.state === "unknown"
          ? "Approval (risk unknown)"
          : "Approval",
    at,
    reason: [
      "Yours to decide: whether this change is approved.",
      critical.state === "unknown"
        ? "Whether this change is critical is unknown."
        : critical.state === "critical" && `Owner only. ${found(critical)}`,
      !itemId ? "Decide in the terminal." : !decidable ? "The board can’t take this decision. Check the terminal." : "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}

export function count(n: number, partial: boolean) {
  return partial ? "?" : String(n);
}

/** A number that nobody has read yet. A skeleton stands in its place. */
export const COMING = "…";

export function countText(value: string) {
  return value === "?" ? "unknown" : value;
}

export function noDeliveries(complete: boolean) {
  return complete ? "Nothing delivered yet." : "No deliveries from today are loaded.";
}

/**
 * An old board is told as it was when it was read, with its numbers. The page says from when it is. `fresh` stays false
 * for it, so that nothing can be decided from it.
 */
export function summary(board: Board, now: number, fresh: boolean, oldest = false) {
  const clock = fresh ? now : Date.parse(board.asOf);
  const view = viewOf(board, clock);
  const { rows, total, counts } = decisionsOf(board, clock, true, oldest ? "oldest" : "critical", view);
  const allRead = counts.approval.complete && counts.question.complete;
  const missing = openElsewhere(board);
  const limited = missing === undefined ? board.older : missing > 0;
  // A question explains why such an item rests. It says nothing of one that stops or whose state isn't known.
  const rests = new Set<string>(
    board.items.flatMap(({ status: { itemId, status } }) => (["running", "paused"].includes(status) ? [itemId] : [])),
  );
  const asked = new Set(rows.flatMap(({ itemId }) => (itemId && rests.has(itemId) ? [itemId] : [])));
  const takenOver = view.underWay.filter(({ state }) => state === "taken_over");
  const work = view.underWay
    .filter((c) => c.state !== "taken_over" && !asked.has(c.itemId))
    .toSorted((a, b) => Number(waitingForAgent(b.agentWork)) - Number(waitingForAgent(a.agentWork)));
  const unknown = view.unknown.filter((c) => !asked.has(c.itemId));
  const incomplete = [
    !counts.approval.complete && "approvals",
    !counts.question.complete && "questions",
    !counts.step.complete && "manual steps",
    !counts.attention.complete && "open tickets",
  ]
    .filter(Boolean)
    .join(", ");
  const needs = rows.map((row): Need => {
    const { id, itemId: item, ticket, since: at, warning } = row;
    const common = { id, item, ticket, at };
    switch (row.kind) {
      case "approval": {
        const index = board.approvals
          ?.filter((a) => a.itemId === item)
          .findIndex((a) => a.approvalId === row.record.approvalId && a.scopeDigest === row.record.scopeDigest);
        const need = request(id, (index ?? 0) + 1, at, row.record);
        const decides = decisionKey({
          kind: "approve",
          approvalId: row.record.approvalId,
          digest: row.record.scopeDigest,
        });
        return { ...need, decides, reason: [warning, need.reason].filter(Boolean).join(" ") };
      }
      case "question": {
        const answer = board.operations?.includes("AnswerAsk")
          ? "Answer the agent’s question."
          : "Answer the agent’s question in the terminal.";
        return {
          ...common,
          kind: "Question",
          title: `“${row.record.text}”`,
          reason: [warning, answer].filter(Boolean).join(" "),
        };
      }
      case "step": {
        const read = board.operations?.includes("ListHumanSteps") && board.operations.includes("GetHumanStepDetails");
        return {
          ...common,
          ...(read && { step: row.record.stepId }),
          title: row.record.goal,
          kind: "Manual step",
          reason:
            read && board.operations?.includes("HumanReport")
              ? "Follow the instructions and report the result."
              : "Do this step and report the result in the terminal.",
        };
      }
      default: {
        const itemRow = board.items.find((r) => r.status.itemId === item);
        if (row.record.direction) {
          const revision = itemRow?.status.revision;
          return {
            ...common,
            decides: revision === undefined ? undefined : `direction ${item} ${revision}`,
            title: row.record.title || row.record.ticket,
            kind: "Direction",
            reason:
              board.operations?.includes("GetResearchResult") && board.operations.includes("SubmitDirection")
                ? "Choose a research direction or decline them all."
                : "Choose or decline a research direction in the terminal.",
          };
        }
        return {
          ...common,
          title: row.record.title || row.record.ticket,
          card: row.record,
          kind: "Needs attention",
          reason: attention(row.record, itemRow),
        };
      }
    }
  });

  const runs = runsOf(board, true);
  const unlisted = new Set(runs.unlisted);
  const missingTasks = [
    ...new Set(board.items.flatMap(({ status, ticket }) => (unlisted.has(status.itemId) ? [ticket.key] : []))),
  ];
  const byItem = Map.groupBy(runs.running, (run) => run.itemId);
  const working = new Set(byItem.keys());
  const preparing = new Set(
    [...byItem].filter(([, rows]) => rows.every((row) => PREPARING.includes(row.phase))).map(([id]) => id),
  );
  const delivered = view.ended.filter((c) => c.state === "delivered");
  const today = delivered.filter((c) => c.at && sameDay(c.at, clock));
  const partial = limited || unknown.length > 0 || board.items.some((row) => untold(row, view.now));
  return {
    needs,
    rows,
    incomplete,
    missingTasks,
    now: view.now,
    asOf: board.asOf,
    fresh,
    work,
    takenOver,
    failed: view.failed,
    working,
    preparing,
    unknown,
    today,
    runs,
    waiting: count(runs.waiting.length, !runs.complete || !allRead),
    held: count(runs.held.length, !runs.complete || !allRead),
    agents: count(runs.running.length, !runs.complete),
    total: count(total.known, !total.complete || missingTasks.length > 0),
    active: count(work.length, partial || !allRead),
    deliveries: String(today.length),
    deliveriesComplete: !partial && !board.older && delivered.every((c) => !!c.at),
  };
}

export type Summary = ReturnType<typeof summary>;

/** What Next up says without a row. Its number also counts what Board folds away. */
export function noneNextUp(count: string) {
  if (count === "?") return "Queue unavailable.";
  return count === "0" ? "Nothing queued." : "Only old failures and cancellations.";
}

/** Tickets that can start next come before earlier attempts, so that a short preview always names one. */
export function readyFirst<T>(entries: readonly T[], rowOf: (entry: T) => LaneRow): T[] {
  const order = (entry: T) => ["was_ready", "ready"].indexOf(rowOf(entry).group);
  return entries.toSorted((a, b) => order(b) - order(a));
}

/** Canonical groups and counts shared with Board and List. */
export function overviewGroups(
  board: Board,
  queue: QueueState,
  data: Pick<Summary, "now" | "fresh" | "active" | "total">,
  paused = false,
) {
  const all = lanesOf(board, queue, data.now, true);
  const rows = all.rows.filter((r) => !r.folded);
  const foldedCount = all.rows.length - rows.length;
  const of = (lane: LaneRow["lane"]) => rows.filter((r) => r.lane === lane);
  const attention = of("attention");
  const progress = of("progress");
  const nextUp = readyFirst(of("queue"), (r) => r);
  const blocked = of("blocked");
  const takenOver = of("taken_over");
  const done = all.delivered;
  const pending = !queue.queue && !queue.failed;
  const unread = !all.coverage.queue && (queue.failed || !!queue.queue?.source);
  const queueTotal = nextUp.length + foldedCount;
  const queueCount = (n: number, empty: boolean) => (pending && empty ? COMING : unread && empty ? "?" : String(n));
  const nextUpShown = nextUp.slice(0, OVERVIEW_LIMIT);
  const blockedShown = blocked.slice(0, OVERVIEW_LIMIT);
  const doneShown = done.slice(0, OVERVIEW_LIMIT);
  return {
    rows,
    attention,
    progress,
    nextUp,
    nextUpShown,
    nextUpMore: nextUp.length - nextUpShown.length,
    blocked,
    blockedShown,
    blockedMore: blocked.length - blockedShown.length,
    takenOver,
    done,
    doneShown,
    doneMore: done.length - doneShown.length,
    attentionCount: data.total === COMING ? COMING : data.total === "?" ? "?" : String(attention.length),
    progressCount: data.active === "?" ? "?" : String(progress.length),
    nextUpCount: queueCount(queueTotal, nextUp.length === 0),
    blockedCount: queueCount(blocked.length, blocked.length === 0),
    takenOverCount: String(takenOver.length),
    doneCount: String(done.length),
    fullNotice: nextUpNotice(board, rows, data.fresh, paused),
    incompleteQueue: Boolean(all.coverage.queue?.current && !all.coverage.queue.complete),
  };
}
