import type { Board, TicketQueue } from "../../client.ts";
import { hashOf } from "../../routes.ts";
import { currentAttempts } from "../../view.ts";
import type { Ticket, TicketCommand } from "./ticket-commands.ts";

export interface Destination extends Ticket {
  label: string;
  hash: string;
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

const wordsOf = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);
const numberOf = (key: string) => key.match(/\d+$/)?.[0];

const vocabulary = {
  stop: ["stop kill halt pause", "agent"],
  review: ["review approve accept merge send return decide", "the change back"],
  instruct: ["tell instruct write say steer", "the agent"],
  resume: ["resume continue", ""],
  start: ["start restart retry", "again"],
  pull: ["pull pr github", "open request"],
  cancel: ["cancel", "run"],
  take_over: ["take takeover", "over ticket"],
  open: ["open", "ticket"],
} as const;

export function resolve<C extends TicketCommand, P extends { label: string; group: string }>(
  tickets: Destination[],
  commands: (ticket: Destination, showTitle?: boolean) => C[],
  places: P[],
  open: Destination | undefined,
  query: string,
  defaults: P[] = [],
) {
  const words = wordsOf(query);
  const matches = ({ label }: { label: string }, terms = words) => {
    const candidates = [...wordsOf(label), ...label.toLowerCase().split(/[^\p{L}\p{N}]+/u)];
    return terms.every((word) => candidates.some((c) => c.startsWith(word)));
  };

  const namedBy = (word: string) =>
    tickets.filter((t) => !t.older && (t.key.toLowerCase() === word || numberOf(t.key) === word));

  // "Open pull request" uses the pull command. A leading verb otherwise names the search.
  const pull = words[0] === "open" && vocabulary.pull[0].split(" ").some((verb) => verb === words[1]);
  const verbIndex = pull ? 1 : 0;
  const command = (Object.keys(vocabulary) as (keyof typeof vocabulary)[]).find((kind) =>
    vocabulary[kind][0].split(" ").some((verb) => verb === words[verbIndex]),
  );
  if (command) {
    const extra = wordsOf(vocabulary[command][1]);
    const search = words.slice(verbIndex + 1).filter((word) => !extra.includes(word));
    const named = search.map(namedBy).find((found) => found.length);
    const candidates = named ?? (open && !tickets.some((t) => t.itemId === open.itemId) ? [...tickets, open] : tickets);
    const rows = candidates
      .filter((t) => !t.older && matches(t, search))
      .flatMap((t): (C | Destination)[] =>
        command === "open"
          ? [{ ...t, label: `Open ${t.label}` }]
          : commands(t, true).filter((c) => c.action.kind === command && (!c.disabled || command === "take_over")),
      );
    return {
      rows,
      first: rows.length === 1 && rows[0] && !("disabled" in rows[0] && rows[0].disabled) ? 0 : -1,
      message: rows.length ? undefined : "No tickets match this command right now.",
    };
  }

  const terms = [...words];
  let named: Destination | undefined;
  for (const [i, word] of words.entries()) {
    const found = namedBy(word);
    if (found.length > 1) return { rows: found, first: 0 };
    if (found.length) {
      named = found[0];
      terms.splice(i, 1);
      break;
    }
  }

  const ticket = named ?? open;
  const link = named && { ...named, label: `Open ${named.label}` };
  const offered = ticket ? commands(ticket) : [];
  function fits(kind: keyof typeof vocabulary) {
    const [verbs, extra] = vocabulary[kind];
    const matches = (word: string) => (candidate: string) => (named ? candidate.startsWith(word) : candidate === word);
    const all = wordsOf(`${verbs} ${extra}`);
    const verb = verbs.split(" ");
    return (
      terms.every((w) => all.some(matches(w))) &&
      terms.some((w) => (kind !== "cancel" || w.length >= 3) && verb.some(matches(w)))
    );
  }
  if (!terms.length) {
    if (!ticket) return { rows: defaults, first: defaults.length ? 0 : -1 };
    const rows = offered.filter((c) => c.action.kind !== "cancel");
    if (link) return { ticket, rows: [link, ...rows], first: 0 };
    const first = rows.findIndex((c) => !c.disabled && c.action.kind !== "stop" && c.action.kind !== "take_over");
    return { ticket, rows, first, message: rows.length ? undefined : "No commands here, so try a ticket or page." };
  }
  const actions = offered.filter((c) => fits(c.action.kind));
  const rows = link && fits("open") ? [link, ...actions] : actions;
  if (rows.length) return { ticket, rows, first: rows.length === 1 && !actions[0]?.disabled ? 0 : -1 };

  const found = places.filter((p) => matches({ label: p.group === "Help" ? `${p.label} help` : p.label }));
  const exact = (p: P) =>
    (p.group === "Pages" || p.group === "Projects") && p.label.split(" · ", 1)[0]?.toLowerCase() === words.join(" ");
  const links = [
    ...found.filter(exact),
    ...(named && link && matches(named) ? [link] : []),
    ...tickets.filter((t) => t !== named && matches(t)),
    ...found.filter((p) => !exact(p)),
  ];
  if (links.length) return { rows: links, first: 0 };
  if (link) return { rows: [link], first: 0, message: "Nothing matches." };
  const example = tickets.find((t) => !t.older && numberOf(t.key));
  const number = example && numberOf(example.key);
  const stop =
    number && namedBy(number).length === 1 && commands(example).some((c) => c.action.kind === "stop" && !c.disabled);
  return {
    rows: [],
    first: -1,
    message: number
      ? `Nothing matches. Try a ticket (${number}), a ticket and what to do${stop ? ` (${number} stop)` : ""}, or a page (agents).`
      : "Nothing matches. Try a page (agents) or a project.",
  };
}
