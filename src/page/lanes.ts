// One set of cards for the columns of a board and its list, from the work of the factory and the tracker. Pure.
import type { Board } from "../reads.ts";
import type { QueueState } from "./controller.ts";
import { evaluateQueue, openElsewhere, type QueueCard, queueBeside, ticketsToDo } from "./queue-view.ts";
import { type AgentWork, type ApprovalCard, byNewestStart, type Card, failureSettled, viewOf } from "./view.ts";

export type Lane = "attention" | "progress" | "queue" | "blocked" | "taken_over" | "delivered";

/** The shared groups across Overview, Board and List, in canonical order. */
const GROUPS = {
  attention: ["approval", "needs_you", "stuck"],
  progress: ["stuck", "waiting", "started_problem", "working"],
  queue: ["failed", "ready", "was_ready", "cancelled", "unknown", "past_failure"],
  blocked: ["failed", "blocked", "cancelled", "unknown", "past_failure"],
  taken_over: ["taken_over"],
  delivered: ["delivered"],
} as const satisfies Record<Lane, readonly string[]>;
export type Group = (typeof GROUPS)[Lane][number];

export interface LaneRow {
  /** Of the item, or of the ticket when there is no work. It doesn't depend on the order. */
  readonly id: string;
  readonly lane: Lane;
  readonly key: string;
  readonly title?: string;
  /** As the tracker says it. Absent when it doesn't. */
  readonly priority?: QueueCard["priority"];
  readonly group: Group;
  readonly itemId?: string;
  readonly state?: Card["state"];
  /** The work, and what the factory said of it. Absent for a ticket that is only in the tracker. */
  readonly card?: Card;
  readonly agentWork?: AgentWork;
  readonly record?: Board["items"][number];
  /** The open requests of this item. */
  readonly approvals: readonly ApprovalCard[];
  /** The tracker's card of the ticket, when it has one. */
  readonly tracker?: QueueCard;
  /** Ended row hidden under the board’s summary. */
  readonly folded?: true;
  /** Other attempts of the ticket, the last start first. */
  readonly history: readonly Card[];
}

export interface Lanes {
  /** In the order of the lanes. */
  readonly rows: readonly LaneRow[];
  /** All deliveries, the last one first. One without a time is last. */
  readonly delivered: readonly LaneRow[];
  readonly recent: readonly LaneRow[];
  readonly coverage: {
    readonly work: { readonly older: boolean; readonly openElsewhere: number | undefined };
    /** Absent while there is no answer of the tracker for this project. */
    readonly queue?: { readonly current: boolean; readonly complete: boolean };
  };
}

const RECENT = 3;
export const laneOrder = Object.keys(GROUPS) as Lane[];

function placeOf({ state, agentWork, retryBackoff }: Card, asked: boolean): Pick<LaneRow, "lane" | "group"> {
  if (state === "taken_over") return { lane: state, group: state };
  if (asked) return { lane: "attention", group: "approval" };
  switch (state) {
    case "needs_you":
      return { lane: "attention", group: state };
    case "stuck":
      return { lane: retryBackoff ? "progress" : "attention", group: state };
    case "working":
      return { lane: "progress", group: agentWork?.state === "idle" ? "waiting" : state };
    case "waiting":
      return { lane: "progress", group: state };
    case "delivered":
      return { lane: "delivered", group: state };
    default:
      return { lane: "queue", group: state };
  }
}

const endOf = ({ card }: LaneRow): number => (card?.at === undefined ? -Infinity : Date.parse(card.at));
const rank = ({ lane, group }: LaneRow): number =>
  laneOrder.indexOf(lane) * 100 + (GROUPS[lane] as readonly Group[]).indexOf(group);

export function lanesOf(board: Board, queue: QueueState, now: number, fresh: boolean): Lanes {
  const { readAt, failed } = queue;
  // The board's server can be started anew for another project while this page is open.
  const last = queue.queue?.projectId === board.projectId ? queue.queue : undefined;
  const tracker = last && evaluateQueue(queueBeside(last, board), { boardFresh: fresh, readAt, failed, now });
  const toDo = ticketsToDo(queue, { projectId: board.projectId, fresh, now });
  const view = viewOf(board, now, fresh, toDo);

  const trackerCards = tracker ? [...tracker.startedIssues, ...tracker.ready, ...tracker.waiting] : [];
  const cardOfKey = new Map(trackerCards.map((card) => [card.key, card]));
  const ticketOfKey = new Map(last?.answer?.list.tickets.map((ticket) => [ticket.key, ticket]));
  const factsOf = (key: string, title: string | undefined) => {
    const ticket = ticketOfKey.get(key);
    const card = cardOfKey.get(key);
    const name = title ?? ticket?.title;
    return {
      key,
      ...(name !== undefined && { title: name }),
      ...(ticket && { priority: ticket.priority }),
      ...(card && { tracker: card }),
    };
  };

  const cardsById = new Map(
    [
      ...view.approvals.flatMap(({ card }) => card ?? []),
      ...view.look,
      ...view.failed,
      ...view.underWay,
      ...view.unknown,
      ...view.ended,
    ].map((card) => [card.itemId, card]),
  );
  const work = board.items.flatMap(({ status }) => cardsById.get(status.itemId) ?? []);
  const records = new Map<string, Board["items"][number]>(board.items.map((row) => [row.status.itemId, row]));
  const requests = Map.groupBy(view.approvals, ({ itemId }) => itemId);

  const rows: LaneRow[] = [];
  const noAttempt: AgentWork =
    fresh && (!board.older || openElsewhere(board) === 0)
      ? { state: "idle", reason: "The factory has no open attempt for this ticket." }
      : { state: "unknown" };
  for (const [key, cards] of Map.groupBy(work, ({ ticket }) => ticket)) {
    const card = cards.find(({ itemId }) => view.currentAttempts.has(itemId));
    if (!card) continue;
    const history = cards.filter((other) => other !== card).toSorted(byNewestStart);
    const record = records.get(card.itemId);
    const approvals = requests.get(card.itemId) ?? [];
    const facts = factsOf(key, card.title);
    const started = ticketOfKey.get(key)?.state === "started";
    const blocked =
      !started && facts.tracker !== undefined && facts.tracker.state !== "ready" && facts.tracker.state !== "was_ready";
    const outside = started && card.state !== "delivered" && card.state !== "taken_over";
    const agentWork = card.agentWork ?? (outside && cards.every(({ agentWork }) => !agentWork) ? noAttempt : undefined);
    const place = placeOf(card, approvals.length > 0);
    const lane = place.lane === "queue" && blocked ? "blocked" : place.lane;
    const group =
      lane !== "blocked" && place.group === "failed" && failureSettled(card, toDo) ? "past_failure" : place.group;
    const folded = !started && lane !== "blocked" && (group === "past_failure" || group === "cancelled");
    rows.push({
      id: `item:${card.itemId}`,
      lane,
      group,
      ...facts,
      itemId: card.itemId,
      state: card.state,
      card,
      ...(agentWork && { agentWork }),
      ...(record && { record }),
      ...(folded && { folded: true }),
      approvals,
      history,
    });
  }

  const worked = new Set(rows.map(({ key }) => key));
  for (const card of trackerCards) {
    if (worked.has(card.key)) continue;
    const group: Group = tracker?.startedIssues.includes(card)
      ? "started_problem"
      : card.state === "ready" || card.state === "was_ready"
        ? card.state
        : "blocked";
    rows.push({
      id: `ticket:${card.key}`,
      lane: group === "started_problem" ? "progress" : group === "blocked" ? "blocked" : "queue",
      group,
      ...(group === "started_problem" && { agentWork: noAttempt }),
      ...factsOf(card.key, card.title),
      approvals: [],
      history: [],
    });
  }

  // The view already orders approval requests by risk and wait time.
  const approvalOrder = [...requests.keys()];
  const byPlace = (a: LaneRow, b: LaneRow) =>
    rank(a) - rank(b) ||
    (a.group === "approval" ? approvalOrder.indexOf(a.itemId) - approvalOrder.indexOf(b.itemId) : 0);
  const delivered = rows.filter(({ lane }) => lane === "delivered").toSorted((a, b) => endOf(b) - endOf(a) || 0);
  return {
    rows: [...rows.filter(({ lane }) => lane !== "delivered").toSorted(byPlace), ...delivered],
    delivered,
    recent: delivered.slice(0, RECENT),
    coverage: {
      work: { older: board.older, openElsewhere: openElsewhere(board) },
      ...(tracker && { queue: { current: tracker.current, complete: tracker.complete } }),
    },
  };
}
