import type { Board, TicketQueue } from "../../client.ts";
import { hashOf } from "../../routes.ts";
import { currentAttempts } from "../../view.ts";
import type { TicketCommand } from "./ticket-commands.ts";

interface Destination {
  key: string;
  label: string;
  hash: string;
  itemId?: string;
  older?: boolean;
}

function titleOf({ key, title }: { key: string; title?: string | undefined }) {
  return title ? `${key} · ${title}` : key;
}

// A tracker-only ticket has no attempt to inspect. Show its row, leaving Start to the board.
export function destinations(board: Board, queue?: TicketQueue) {
  const current = currentAttempts(board.items);
  const keys = new Set(board.items.map((item) => item.ticket.key));
  const links: Destination[] = board.items.map(({ ticket, status: { itemId } }) => {
    const label = titleOf(ticket);
    const older = !current.has(itemId);
    return {
      key: ticket.key,
      itemId,
      older,
      label: older ? `${label} · ${itemId}` : label,
      hash: hashOf({ kind: "ticket", ticket: { name: itemId, tab: 0 } }),
    };
  });
  if (queue?.projectId === board.projectId)
    for (const ticket of queue.answer?.list.tickets ?? [])
      if (!keys.has(ticket.key))
        links.push({
          key: ticket.key,
          label: titleOf(ticket),
          hash: hashOf({ kind: "page", page: "board", choices: { list: "1", q: ticket.key } }),
        });
  return links;
}

export const wordsOf = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);
export const numberOf = (key: string) => key.match(/\d+$/)?.[0];

/**
 * A number alone names a ticket, so it says nothing of an action, and "TICKET-12" must not mean TICKET-123. A place to
 * go to may still be found while its number is typed.
 */
export function matches(words: string[], label: string, acts = false) {
  const candidates = [...wordsOf(label.replace("…", "")), ...label.toLowerCase().split(/[^\p{L}\p{N}]+/u)];
  return words.every((word) => {
    if (acts && /^\d+$/.test(word)) return false;
    return candidates.some((c) => (acts && /\d$/.test(word) ? c === word : c.startsWith(word)));
  });
}

export function findTickets(tickets: Destination[], words: string[], open?: string) {
  for (const word of words) {
    const found = tickets.filter((t) => !t.older && (t.key.toLowerCase() === word || numberOf(t.key) === word));
    if (found.length > 1) return { named: undefined, itemId: undefined, others: found, terms: words };
    const named = found[0];
    if (named) {
      const terms = words.filter((w) => w !== word);
      return {
        named,
        itemId: named.itemId,
        others: tickets.filter((t) => t !== named && matches(words, t.label)),
        terms,
      };
    }
  }
  return {
    named: undefined,
    itemId: open,
    others: words.length ? tickets.filter((t) => matches(words, t.label)) : [],
    terms: words,
  };
}

const aliases: Partial<Record<TicketCommand["action"]["kind"], string>> = {
  stop: "kill halt pause",
  review: "approve accept merge send back return decide",
  instruct: "write instruct say steer",
  resume: "continue",
  start: "retry restart",
  pull: "pr github",
};

export function matchesCommand(words: string[], { action, label }: TicketCommand) {
  if (action.kind === "cancel" && !words.some((word) => word.length >= 3 && "cancel".startsWith(word))) return false;
  // A run's name is free text that can hold any word, so it is shown to choose by and not searched.
  const text = action.kind === "stop" ? label.split(" · ", 1)[0] : label;
  return matches(words, `${text} ${aliases[action.kind] ?? ""}`, true);
}

export function firstChoice(rows: Partial<TicketCommand>[], typed: boolean) {
  return rows.findIndex(
    ({ action, disabled }) => !disabled && (typed || (action?.kind !== "stop" && action?.kind !== "cancel")),
  );
}
