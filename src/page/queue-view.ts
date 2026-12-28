// What the queue says. Pure, like view.ts.
import type { TicketQueue as Tickets } from "../queue-read.ts";
import type { Admission, Board } from "../reads.ts";
import type { QueueState as Asked } from "./controller.ts";
import { evaluateQueue } from "./queue-rules.ts";
import { FREE, hasRoom, itemOf, type ToDo } from "./view.ts";

export {
  type Blocker,
  evaluateQueue,
  inProgressText,
  isAnswerOld,
  type QueueCard,
  type QueueState,
  type QueueView,
  queueOf,
  trackerName,
} from "./queue-rules.ts";

/**
 * The tickets that are to do or under way. A finished one is not among them. Undefined unless the tracker's answer is
 * complete and says how it is now.
 */
export function ticketsToDo(
  { queue, readAt, failed }: Pick<Asked, "queue" | "readAt" | "failed">,
  { projectId, fresh, now }: { readonly projectId: string; readonly fresh: boolean; readonly now: number },
): ToDo | undefined {
  if (!queue?.answer || queue.projectId !== projectId) return undefined;
  const view = evaluateQueue(queue, { boardFresh: fresh, readAt, failed, now });
  if (!view?.current || !view.complete) return undefined;
  const { at, list } = queue.answer;
  return { at, tickets: new Set(list.tickets.map(({ key }) => key)) };
}

/** Whether the ticket is at work already. The tracker's list can be older than the board. */
export const isOpen = ({ items }: Board, key: string): boolean =>
  items.some(({ status, ticket }) => ticket.key === key && !FREE.includes(status.status));

/** The queue with the tickets that this factory works on already as under way, so that none of them counts as ready. */
export function queueBeside<T extends Pick<Tickets, "answer">>(queue: T, board: Board): T {
  if (!queue.answer) return queue;
  const { list } = queue.answer;
  const tickets = list.tickets.map((ticket) =>
    isOpen(board, ticket.key) ? { ...ticket, state: "started" as const } : ticket,
  );
  return { ...queue, answer: { ...queue.answer, list: { ...list, tickets } } };
}

/** What each open item that the board has read does, so that nobody waits for one that waits for them. */
const openWork = (board: Board, now: number): string[] =>
  board.items.flatMap(({ status, ticket: { key } }) => {
    // One that ended while the board was read takes no place any more.
    if (board.admission && !board.admission.activeItemIds.includes(status.itemId)) return [];
    if (FREE.includes(status.status)) return [];
    if (status.status === "stopping") return [`${key} is being cancelled.`];
    switch (itemOf(board, status.itemId, now).card?.state) {
      case "needs_you":
        return [`${key} needs you first.`];
      case "working":
      case "waiting":
        return [`${key} is at work.`];
      case "stuck":
        return [`${key} is stuck.`];
      default:
        return [`${key} is not closed yet.`];
    }
  });

/** How the factory takes the tickets that are ready. Without an answer it says only their order. */
export function orderText(admission: Admission | undefined): string {
  const order = "By priority, then the oldest first.";
  if (!admission) return order;
  return admission.mode === "auto"
    ? `${order} The factory starts the ready ones by itself, in this order.`
    : `${order} The factory starts none of them by itself: you start each one.`;
}

/** Whether another ticket can be started now, as far as that is known, and what stands in its way. */
export function nextStart(board: Board, now: number): { readonly possible: boolean; readonly says?: string } {
  const { admission } = board;
  const possible = hasRoom(board);
  if (board.closed !== undefined) return { possible, says: board.closed };
  if (admission?.draining)
    return {
      possible,
      says: "No ticket can be started now: new starts are closed. They can be opened again in the terminal.",
    };
  const work = openWork(board, now);
  const no = (why: string) => ({ possible, says: [...work, why].join(" ") });
  // Without an answer nothing is known to speak against a start while none is open. The factory decides about it.
  if (!admission) return possible ? { possible } : no("Whether another ticket can be started now is unknown.");
  const { maxOpen, activeItemIds } = admission;
  const count = activeItemIds.length;
  const taken =
    maxOpen === 1 ? "the only place is taken" : `${count} of ${maxOpen} places ${count === 1 ? "is" : "are"} taken`;
  if (possible) return { possible, ...(maxOpen > 1 && { says: `There is room for another ticket: ${taken}.` }) };
  if (maxOpen === 1 && work.length === 1) return no("The next ticket can be started when it has ended.");
  return no(`No other ticket can be started now: ${taken}.`);
}

/** How many tickets are open without being on the board. Undefined while nobody can say. */
export function openElsewhere({ items, admission }: Board): number | undefined {
  const read = new Set<string>(items.map(({ status }) => status.itemId));
  return admission?.activeItemIds.filter((id) => !read.has(id)).length;
}

/** What is known of the tickets that are not on the board. An old board can't say how they are now. */
export function othersText(board: Board, fresh: boolean): string {
  const open = fresh ? openElsewhere(board) : undefined;
  if (open === undefined) return "";
  if (open === 0) return " All others have ended.";
  return open === 1 ? " One other is still open." : ` ${open} others are still open.`;
}
