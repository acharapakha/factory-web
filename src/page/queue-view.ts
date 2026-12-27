// What the queue says. Pure, like view.ts.
import type { Admission, Board } from "../reads.ts";
import type { QueueState as Asked } from "./controller.ts";
import { evaluateQueue } from "./queue-rules.ts";
import { itemOf, type ToDo } from "./view.ts";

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

/** After these an item takes no place any more. */
const FREE = ["closed", "failed", "cancelled"];
/** What each open item that the board has read does, so that nobody waits for one that waits for them. */
const openWork = (board: Board, now: number): string[] =>
  board.items.flatMap(({ status, ticket: { key } }) => {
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
  if (admission?.draining)
    return {
      possible: false,
      says: "No ticket can be started now: new starts are closed. They can be opened again in the terminal.",
    };
  const work = openWork(board, now);
  const no = (why: string) => ({ possible: false, says: [...work, why].join(" ") });
  // Nothing speaks against a start then, and the factory decides at the start itself.
  if (!admission) return work.length ? no("Whether another ticket can be started now is unknown.") : { possible: true };
  const { maxOpen, activeItemIds } = admission;
  if (activeItemIds.length < maxOpen) return { possible: true };
  if (maxOpen === 1 && work.length === 1) return no("The next ticket can be started when it has ended.");
  return no(`No other ticket can be started now: ${activeItemIds.length} of ${maxOpen} places are taken.`);
}

/** What is known of the tickets that are too old for the board. */
export function olderText({ items, admission }: Board): string {
  if (!admission) return "";
  const read = new Set<string>(items.map(({ status }) => status.itemId));
  const open = admission.activeItemIds.filter((id) => !read.has(id)).length;
  if (open === 0) return " All older ones have ended.";
  return open === 1 ? " One older one is still open." : ` ${open} older ones are still open.`;
}
