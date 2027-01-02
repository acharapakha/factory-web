import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { BoardSnapshot } from "../../controller.ts";
import { hashOf, routeOf } from "../../routes.ts";
import { type Command, shortcutsFor } from "../../shortcuts.ts";
import { isFresh, itemOf } from "../../view.ts";
import { navigate } from "../navigation.ts";
import { go } from "../opened.ts";
import { summary } from "../overview/summary.ts";
import { type Glyph, Icon } from "../ui/Icon.tsx";
import { type here, pageName } from "./keys.ts";
import { offered, type TicketCommand, ticketCommands, type Wish } from "./ticket-commands.ts";
import { type Destination, destinations, resolve } from "./tickets.ts";
import "./Commands.css";

const names: Partial<Record<Command, string>> = {
  "next-row": "Next row",
  "previous-row": "Previous row",
  inspect: "Open focused ticket",
  "next-column": "Next column",
  "previous-column": "Previous column",
  "next-file": "Next file",
  "previous-file": "Previous file",
  "filter-board": "Filter tickets",
  help: "Keyboard shortcuts",
  commands: "Find or do…",
  "tab-activity": "Activity",
  "tab-live": "Live",
  "tab-changes": "Changes",
  "tab-metrics": "Metrics",
  "tab-chat": "Chat",
  instruct: "Write an instruction",
  back: "Back",
  "send-back": "Send back…",
  submit: "Send instruction",
  dismiss: "Close or go back",
};

type Place = ReturnType<typeof here>;
function keyLabel(command: Command, place: Place) {
  if (command === "approve") return `${place.controls.get(command)?.firstChild?.textContent}…`;
  return names[command] ?? command.charAt(3).toUpperCase() + command.slice(4);
}

function Help({ place }: { place: Place }) {
  const bindings = shortcutsFor(place.context);
  const groups = Map.groupBy(bindings, (b) =>
    b.command.startsWith("go-")
      ? "Go to"
      : b.command === "help" || b.command === "commands"
        ? "Workspace"
        : place.controls.has("back")
          ? "Ticket"
          : "Browse",
  );
  return (
    <div className="keyGroups">
      {Array.from(groups, ([group, entries]) => (
        <section key={group}>
          <h3 className="small">{group}</h3>
          {Array.from(
            Map.groupBy(entries, (b) => b.command),
            ([command, bindings]) => (
              <div key={command} className="row">
                <span className="grow">{keyLabel(command, place)}</span>
                {bindings.map(({ keys }) => (
                  <kbd key={keys}>{keys.replace("Mod+", "Ctrl / ⌘ ")}</kbd>
                ))}
              </div>
            ),
          )}
        </section>
      ))}
    </div>
  );
}

interface Result {
  group: string;
  label: string;
  icon: Glyph;
  hint?: string | undefined;
  href?: string;
  ticket?: Destination;
  action?: TicketCommand["action"];
  disabled?: boolean;
  reason?: string;
  run: (state: BoardSnapshot) => void;
}

function menu(place: Place) {
  const all: Result[] = [];
  const bindings = shortcutsFor(place.context);
  const hint = (id: Command) => bindings.find((b) => b.command === id)?.keys;
  for (const a of document.querySelectorAll<HTMLAnchorElement>("aside a.nav")) {
    const page = pageName(a);
    const id = `go-${page}` as Command;
    if (a.closest(".projects")) {
      const label = a.textContent.trim();
      all.push({ group: "Projects", label, icon: "cube", href: a.href, run: () => a.click() });
      const href = new URL(a.href);
      href.hash = "#settings/project";
      all.push({
        group: "Project settings",
        label: `${label} settings`,
        icon: "settings",
        href: href.href,
        run: () => go(href.href),
      });
    } else if (page && a.getAttribute("href")?.startsWith("#"))
      all.push({
        group: "Pages",
        label:
          [...a.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)?.textContent?.trim() ??
          keyLabel(id, place),
        href: a.href,
        hint: hint(id),
        icon: page as Glyph,
        run: () => a.click(),
      });
  }
  const help = place.controls.get("help");
  if (help)
    all.push({
      group: "Help",
      label: keyLabel("help", place),
      icon: "question",
      hint: hint("help"),
      run: () => help.click(),
    });
  return all;
}

function openTicket(ticket: Destination, group = "Tickets"): Result {
  const { label, hash } = ticket;
  return {
    group,
    label,
    ticket,
    icon: hash.startsWith("#board") ? "list" : "right",
    run: () => navigate(hash),
  };
}

function results({ state, place, onBoard, setWish, ticket }: Props, entries: Result[], query: string) {
  const route = routeOf(location.hash);
  const target = route.kind === "ticket" ? route.ticket : route.kind === "page" ? route.peek : undefined;
  const { connection, queue, now, itemId } = state;
  const board =
    connection.state === "shown" && !(route.kind === "page" && route.choices.all === "1")
      ? connection.board
      : undefined;
  const tickets = board ? destinations(board, queue.queue) : [];
  const defaults: Result[] = [];
  if (!query.trim() && !itemId && board && connection.state === "shown") {
    const { needs, working } = summary(
      board,
      now,
      isFresh(connection, now),
      route.kind === "page" && route.choices.oldest === "1",
    );
    const seen = new Set<string>();
    function add(id: string | undefined, group: string) {
      const t = id && tickets.find((t) => t.itemId === id);
      if (t && !seen.has(t.key)) {
        defaults.push(openTicket(t, group));
        seen.add(t.key);
      }
    }
    for (const need of needs) add(need.item, "Needs you");
    for (const id of working) add(id, "At work");
  }
  const overview = entries.find((e) => e.group === "Pages" && e.icon === "overview");
  if (overview) defaults.push({ ...overview, group: "Factory", label: "What is going on" });
  const open = itemId ? { key: ticket ?? itemId, label: ticket ?? itemId, itemId, hash: location.hash } : undefined;
  function commands(ticket: Destination, showTitle = false) {
    const { itemId, key, hash } = ticket;
    const same = itemId && itemId === state.itemId;
    return ticketCommands(state, ticket, onBoard).map((command): Result & TicketCommand => ({
      ...command,
      ticket,
      group: showTitle ? ticket.label : key,
      icon: "right",
      run: ({ connection, now }) => {
        const { action } = command;
        if (action.kind === "pull") return window.open(action.url, "_blank", "noopener,noreferrer");
        if (action.kind === "review") {
          if (!itemId) return;
          if (same && target?.tab === 2 && connection.state === "shown") {
            const { open } = itemOf(connection.board, itemId, now);
            if (open[(target.place?.request ?? 1) - 1]) return place.controls.get("approve")?.focus();
          }
          const review = { name: itemId, tab: 2 } as const;
          return navigate(
            hashOf(same && route.kind === "page" ? { ...route, peek: review } : { kind: "ticket", ticket: review }),
          );
        }
        if (!same) navigate(hash);
        setWish({
          ticket,
          action,
          offered: (state, onBoard) => offered(ticketCommands(state, ticket, onBoard), action),
        });
      },
    }));
  }
  const { rows, first, message } = resolve(tickets, commands, entries, open, query, defaults);
  const matches = rows.map((r) => ("hash" in r ? openTicket(r) : r));
  const groups: { group: string; start: number; options: Result[] }[] = [];
  for (const [start, row] of matches.entries()) {
    const last = groups.at(-1);
    if (last?.group === row.group) last.options.push(row);
    else groups.push({ group: row.group, start, options: [row] });
  }
  return { matches, groups, first, message };
}

interface Props {
  ticket: string | undefined;
  place: Place;
  state: BoardSnapshot;
  palette: boolean;
  close: () => void;
  onBoard: boolean;
  setWish: (wish: Wish) => void;
}
export default function Commands(props: Props) {
  return props.palette ? <Palette {...props} /> : <Help place={props.place} />;
}

function identity({ ticket, action, href, group, label }: Result) {
  return JSON.stringify([ticket?.key, ticket?.itemId, action ?? ticket?.hash ?? href ?? group, label]);
}

function Palette(props: Props) {
  const { state, close } = props;
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [query, filter] = useState("");
  const [entries] = useState(() => menu(props.place));
  const { groups, matches, message, first } = results(props, entries, query);
  const initial = { query, key: matches[first] && identity(matches[first]) };
  const [picked, select] = useState<{ query: string; key: string | undefined; chosen?: boolean; changed?: boolean }>(
    initial,
  );
  const index = matches.findIndex((row) => !row.disabled && identity(row) === picked.key);
  if (picked.query !== query) select(initial);
  else if (picked.key && (index < 0 || (!picked.chosen && index !== first)))
    select({ query, key: undefined, changed: true });
  const selected = matches[index];
  const active = selected ? id + index : undefined;
  useEffect(() => {
    input.current?.focus();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words put another row at the same place
  useLayoutEffect(() => {
    if (active) document.getElementById(active)?.scrollIntoView({ block: "nearest" });
  }, [active, query]);
  function choose(item: Result) {
    if (item.disabled) return;
    flushSync(close);
    item.run(state);
  }
  return (
    <div className="palette">
      <input
        ref={input}
        role="combobox"
        aria-controls={id}
        aria-expanded="true"
        aria-autocomplete="list"
        aria-activedescendant={active}
        aria-label="Find a command or ticket"
        placeholder="Ticket, action or page…"
        value={query}
        autoComplete="off"
        onChange={(e) => filter(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey || !matches.length) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const step = e.key === "ArrowDown" ? 1 : -1;
            let next = index < 0 && step < 0 ? 0 : index;
            for (let i = 0; i < matches.length; i++) {
              next = (next + step + matches.length) % matches.length;
              const row = matches[next];
              if (row && !row.disabled) return select({ query, key: identity(row), chosen: true });
            }
          } else if (e.key === "Enter" && selected && !e.repeat) {
            e.preventDefault();
            choose(selected);
          }
        }}
      />
      <div id={id} role="listbox" aria-label="Matches">
        {groups.map(({ group, start, options }) => (
          <fieldset key={start} aria-label={group === props.ticket ? group : undefined}>
            {group !== props.ticket && <legend className="small">{group}</legend>}
            {options.map((item, i) => {
              const option = id + (start + i);
              return (
                <button
                  disabled={item.disabled}
                  type="button"
                  role="option"
                  aria-selected={item === selected}
                  key={identity(item)}
                  id={option}
                  tabIndex={-1}
                  className="row plain"
                  onClick={() => choose(item)}
                >
                  <Icon name={item.icon} />
                  <span className="grow">
                    {item.label}
                    {item.reason && <small> · {item.reason}</small>}
                  </span>
                  {item.hint && <kbd>{item.hint}</kbd>}
                </button>
              );
            })}
          </fieldset>
        ))}
      </div>
      <div className="small row">
        <span className="grow" role="status">
          {message ??
            (picked.changed ? (
              "The list changed. Choose again."
            ) : (
              <span className="count">
                {matches.length} {matches.length === 1 ? "result" : "results"}
              </span>
            ))}
        </span>
        <span className="hints">↑ ↓ Move · Enter Open · Esc Close</span>
      </div>
    </div>
  );
}
