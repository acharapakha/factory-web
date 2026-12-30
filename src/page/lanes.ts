// One set of cards for the columns of a board and its list, from the work of the factory and the tracker. Pure.
import type { Board } from "../reads.ts";
import type { QueueState } from "./controller.ts";
import { evaluateQueue, openElsewhere, type QueueCard, queueBeside, ticketsToDo } from "./queue-view.ts";
import { type AgentWork, type ApprovalCard, type Card, itemNamed, viewOf } from "./view.ts";

export type Lane = "queue" | "progress" | "attention" | "delivered";

/** The groups of each lane, in the order of their rows. */
const GROUPS = {
  queue: ["ready", "was_ready", "blocked", "failed", "cancelled", "unknown"],
  progress: ["working", "waiting", "started_problem"],
  attention: ["approval", "needs_you", "stuck"],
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
  /** Other attempts of the ticket that are over, the last start first. */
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
const LANES = Object.keys(GROUPS) as Lane[];
const OVER: readonly Card["state"][] = ["delivered", "failed", "cancelled"];

function placeOf({ state, agentWork }: Card, asked: boolean): Pick<LaneRow, "lane" | "group"> {
  if (asked) return { lane: "attention", group: "approval" };
  switch (state) {
    case "needs_you":
    case "stuck":
      return { lane: "attention", group: state };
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
  LANES.indexOf(lane) * 100 + (GROUPS[lane] as readonly Group[]).indexOf(group);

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

  const work = new Map(
    [
      ...view.approvals.flatMap(({ card }) => card ?? []),
      ...view.look,
      ...view.failed,
      ...view.underWay,
      ...view.unknown,
      ...view.ended,
    ].map((card) => [card.itemId, card]),
  );
  const records = new Map<string, Board["items"][number]>(board.items.map((row) => [row.status.itemId, row]));
  const requests = Map.groupBy(view.approvals, ({ itemId }) => itemId);

  const rows: LaneRow[] = [];
  const noAttempt: AgentWork =
    fresh && (!board.older || openElsewhere(board) === 0)
      ? { state: "idle", reason: "The factory has no open attempt for this ticket." }
      : { state: "unknown" };
  for (const [key, cards] of Map.groupBy(work.values(), ({ ticket }) => ticket)) {
    // Only the items of this ticket, so that no other one is named by an ID that reads like its key.
    const counts = itemNamed({ ...board, items: board.items.filter(({ ticket }) => ticket.key === key) }, key);
    const apart = (card: Card) => card.itemId === counts || requests.has(card.itemId) || !OVER.includes(card.state);
    const history = cards.filter((card) => !apart(card)).toSorted((a, b) => b.startedAt.localeCompare(a.startedAt));
    for (const card of cards.filter(apart)) {
      const record = records.get(card.itemId);
      const agentWork =
        card.agentWork ??
        (card.state !== "delivered" &&
        ticketOfKey.get(key)?.state === "started" &&
        cards.every(({ agentWork }) => !agentWork)
          ? noAttempt
          : undefined);
      rows.push({
        id: `item:${card.itemId}`,
        ...placeOf(card, requests.has(card.itemId)),
        ...factsOf(key, card.title),
        itemId: card.itemId,
        state: card.state,
        card,
        ...(agentWork && { agentWork }),
        ...(record && { record }),
        approvals: requests.get(card.itemId) ?? [],
        history: card.itemId === counts ? history : [],
      });
    }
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
      lane: group === "started_problem" ? "progress" : "queue",
      group,
      ...(group === "started_problem" && { agentWork: noAttempt }),
      ...factsOf(card.key, card.title),
      approvals: [],
      history: [],
    });
  }

  const delivered = rows.filter(({ lane }) => lane === "delivered").toSorted((a, b) => endOf(b) - endOf(a) || 0);
  return {
    rows: [...rows.filter(({ lane }) => lane !== "delivered").toSorted((a, b) => rank(a) - rank(b)), ...delivered],
    delivered,
    recent: delivered.slice(0, RECENT),
    coverage: {
      work: { older: board.older, openElsewhere: openElsewhere(board) },
      ...(tracker && { queue: { current: tracker.current, complete: tracker.complete } }),
    },
  };
}
