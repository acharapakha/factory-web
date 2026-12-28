import type { Board, TicketQueue } from "../../client.ts";
import { hashOf } from "../../routes.ts";

// A tracker-only ticket has no attempt to inspect. Show its row, leaving Start to the board.
export function destinations(board: Board, queue?: TicketQueue) {
  const attempts = Map.groupBy(board.items, (item) => item.ticket.key);
  const links = board.items.map(({ ticket: { key, title }, status: { itemId } }) => {
    const label = title ? `${key} · ${title}` : key;
    return {
      label: attempts.get(key)?.length === 1 ? label : `${label} · ${itemId}`,
      hash: hashOf({ kind: "ticket", ticket: { name: itemId, tab: 0 } }),
    };
  });
  if (queue?.projectId === board.projectId)
    for (const { key, title } of queue.answer?.list.tickets ?? [])
      if (!attempts.has(key))
        links.push({
          label: title ? `${key} · ${title}` : key,
          hash: hashOf({ kind: "page", page: "board", choices: { list: "1", q: key } }),
        });
  return links;
}
