// What the queue says. Pure, like view.ts.
import type { TicketQueue as Tickets } from "../queue-read.ts";
import type { Board } from "../reads.ts";
import type { QueueState as Asked } from "./controller.ts";
import { evaluateQueue } from "./queue-rules.ts";
import { FREE, type ToDo } from "./view.ts";

export {
  type Blocker,
  evaluateQueue,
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

/** How many tickets are open without being on the board. Undefined while nobody can say. */
export function openElsewhere({ items, admission }: Board): number | undefined {
  const read = new Set<string>(items.map(({ status }) => status.itemId));
  return admission?.activeItemIds.filter((id) => !read.has(id)).length;
}
