// What the queue says. Pure, like view.ts.
import type { Board } from "../reads.ts";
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

/** After these the factory lets another ticket start. It has at most one item of a project open at a time. */
const FREE = ["closed", "failed", "cancelled"];
/** What the open item does, so that nobody waits for one that waits for them. Undefined when none is open. */
export function openWork(board: Board, now: number): string | undefined {
  // It is the one that was started last, so the board has read it.
  const says = board.items.flatMap(({ status, ticket: { key } }) => {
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
  if (says.length === 0) return undefined;
  return `${says.join(" ")} The next ticket can be started when ${says.length === 1 ? "it has" : "they have"} ended.`;
}
