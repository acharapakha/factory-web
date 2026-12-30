import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { BoardSnapshot } from "../../controller.ts";
import { hashOf, routeOf } from "../../routes.ts";
import { type Command, shortcutsFor } from "../../shortcuts.ts";
import { isFresh, itemOf } from "../../view.ts";
import { navigate } from "../navigation.ts";
import { summary } from "../overview/summary.ts";
import { type Glyph, Icon } from "../ui/Icon.tsx";
import { available, type here, pageName } from "./keys.ts";
import { offered, type TicketCommand, ticketCommands, type Wish } from "./ticket-commands.ts";
import { destinations, findTickets, firstChoice, matches, matchesCommand, numberOf, wordsOf } from "./tickets.ts";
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
  node?: HTMLElement;
  action?: TicketCommand["action"];
  disabled?: boolean;
  run: (state: BoardSnapshot) => void;
}

function labelOf(node: HTMLElement) {
  return node.dataset.palette || node.getAttribute("aria-label");
}

function valid({ node, label }: Result) {
  return !node || (node.hasAttribute("data-palette") && available(node) && labelOf(node) === label);
}

function menu(place: Place) {
  const all: Result[] = [];
  const bindings = shortcutsFor(place.context);
  const hint = (id: Command) => bindings.find((b) => b.command === id)?.keys;
  const root = document.querySelector(".ticket[open]") ?? document.querySelector("main");
  for (const node of root?.querySelectorAll<HTMLElement>("[data-palette]") ?? []) {
    const label = labelOf(node);
    if (label && available(node))
      all.push({ group: "Page actions", label, node, icon: "right", run: () => node.click() });
  }
  for (const a of document.querySelectorAll<HTMLAnchorElement>("aside a.nav")) {
    const page = pageName(a);
    const id = `go-${page}` as Command;
    if (a.closest(".projects"))
      all.push({ group: "Projects", label: a.textContent.trim(), icon: "cube", run: () => a.click() });
    else if (page && a.getAttribute("href")?.startsWith("#"))
      all.push({
        group: "Pages",
        label:
          [...a.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)?.textContent?.trim() ??
          keyLabel(id, place),
        hint: hint(id),
        icon: page === "system" ? "time" : (page as Glyph),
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

type Ticket = ReturnType<typeof destinations>[number];
function openTicket({ label, hash }: Ticket, group?: string): Result {
  return {
    group: group ?? "Tickets",
    label: group ? label : `Open ${label}`,
    icon: hash.startsWith("#board") ? "list" : "right",
    run: () => navigate(hash),
  };
}

function initial({ state, place, onBoard, setWish, ticket }: Props) {
  const route = routeOf(location.hash);
  const target = route.kind === "ticket" ? route.ticket : route.kind === "page" ? route.peek : undefined;
  const { connection, queue, now, itemId } = state;
  const board =
    connection.state === "shown" && !(route.kind === "page" && route.choices.all === "1")
      ? connection.board
      : undefined;
  const tickets = board ? destinations(board, queue.queue) : [];
  const defaults: Result[] = [];
  const number = tickets.map((t) => numberOf(t.key)).find(Boolean) ?? "12";
  if (!itemId && board && connection.state === "shown") {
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
  const entries = menu(place);
  const overview = entries.find((e) => e.group === "Pages" && e.icon === "overview");
  if (overview) defaults.push({ ...overview, group: "Factory", label: "What is going on" });
  return { state, route, target, place, ticket, tickets, defaults, entries, number, onBoard, setWish };
}

function results(snapshot: ReturnType<typeof initial>, query: string) {
  const { state, route, target, place, tickets, defaults, entries, number, onBoard, setWish } = snapshot;
  const words = wordsOf(query);
  const typed = !!words.length;
  const { named, others, terms, itemId } = findTickets(tickets, words, state.itemId);
  const same = itemId === state.itemId;
  const rows: Result[] = [];
  if (itemId) {
    for (const command of ticketCommands(state, itemId, onBoard)) {
      if (!matchesCommand(terms, command)) continue;
      const { action } = command;
      rows.push({
        ...command,
        group: named?.key ?? snapshot.ticket ?? itemId,
        icon: "right",
        run: ({ connection, now }) => {
          if (action.kind === "pull") return window.open(action.url, "_blank", "noopener,noreferrer");
          if (action.kind === "review") {
            if (same && target?.tab === 2 && connection.state === "shown") {
              const { open } = itemOf(connection.board, itemId, now);
              if (open[(target.place?.request ?? 1) - 1]) return place.controls.get("approve")?.focus();
            }
            const ticket = { name: itemId, tab: 2 } as const;
            return navigate(
              hashOf(same && route.kind === "page" ? { ...route, peek: ticket } : { kind: "ticket", ticket }),
            );
          }
          if (!same && named) navigate(named.hash);
          setWish({ itemId, action });
        },
      });
    }
  }
  if (!typed && !itemId) rows.push(...defaults);
  if (named && typed) {
    for (const entry of entries)
      if (entry.node && entry.label.endsWith(` ${named.key}`) && matches(terms, entry.label, true)) rows.push(entry);
    if (!terms.length) rows.unshift(openTicket(named));
    else if (matches(terms, named.label)) rows.push(openTicket(named));
  }
  // A named ticket comes alone. Its number can still be a word of a title, a page or a project.
  if (typed && !(named && rows.length)) {
    const found = entries.filter(({ label, node }) => !(named && node) && matches(words, label, !!node));
    const exact = (r: Result) =>
      (r.group === "Pages" || r.group === "Projects") && r.label.split(" · ", 1)[0]?.toLowerCase() === words.join(" ");
    rows.push(
      ...found.filter(exact),
      ...others.map((ticket) => openTicket(ticket, "Tickets")),
      ...found.filter((r) => !exact(r)),
    );
  }
  let message: string | undefined;
  if (!rows.length) {
    message =
      !typed && itemId
        ? "No commands here, so try a ticket or page."
        : tickets.length
          ? `Nothing matches. Try a ticket (${number}), a ticket and what to do (${number} stop), or a page (agents).`
          : "Nothing matches. Try a page (agents) or a project.";
    if (named) rows.push(openTicket(named));
  }
  const groups = Map.groupBy(rows, (r) => r.group);
  const ordered = [...groups.values()].flat();
  return { groups, matches: ordered, message, itemId, first: firstChoice(ordered, typed) };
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

function Palette(props: Props) {
  const { state, close, onBoard } = props;
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [query, filter] = useState("");
  const [moved, select] = useState<number>();
  const [snapshot] = useState(() => initial(props));
  const { groups, matches, message, itemId, first } = useMemo(() => results(snapshot, query), [snapshot, query]);
  const current = useMemo(() => (itemId ? ticketCommands(state, itemId, onBoard) : []), [state, itemId, onBoard]);
  const [expired, expire] = useState<Set<Result | string>>(new Set());
  const identity = (item: Result) => (item.action ? JSON.stringify([itemId, item.action]) : item);
  const lost = matches.filter(
    (item) => item.action && !item.disabled && !expired.has(identity(item)) && !offered(current, item.action),
  );
  if (lost.length) expire(new Set([...expired, ...lost.map(identity)]));
  useLayoutEffect(() => {
    function check() {
      const lost = snapshot.entries.filter((item) => !valid(item) && !expired.has(item));
      if (lost.length) expire(new Set([...expired, ...lost]));
    }
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["disabled", "hidden", "aria-disabled", "aria-label", "data-palette"],
    });
    window.addEventListener("resize", check);
    check();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", check);
    };
  }, [snapshot, expired]);
  const index = moved ?? first;
  const selected = matches[index];
  const active = selected ? id + index : undefined;
  useEffect(() => {
    input.current?.focus();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words put another row at the same place
  useLayoutEffect(() => {
    if (active) document.getElementById(active)?.scrollIntoView({ block: "nearest" });
  }, [active, query]);
  function disabled(item: Result) {
    return item.disabled || expired.has(identity(item));
  }
  function choose(item: Result) {
    if (disabled(item) || !valid(item)) return;
    flushSync(close);
    if (valid(item)) item.run(state);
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
        onChange={(e) => {
          filter(e.target.value);
          select(undefined);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey || !matches.length) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const next = e.key === "ArrowDown" ? index + 1 : Math.max(0, index) - 1;
            select((next + matches.length) % matches.length);
          } else if (e.key === "Enter" && selected && !e.repeat) {
            e.preventDefault();
            choose(selected);
          }
        }}
      />
      <div id={id} role="listbox" aria-label="Matches">
        {Array.from(groups, ([group, options]) => (
          <fieldset key={group} aria-label={group === props.ticket ? group : undefined}>
            {group !== props.ticket && <legend className="small">{group}</legend>}
            {options.map((item) => {
              const option = id + matches.indexOf(item);
              return (
                <button
                  disabled={disabled(item)}
                  type="button"
                  role="option"
                  aria-selected={item === selected}
                  key={option}
                  id={option}
                  tabIndex={-1}
                  className="row plain"
                  onClick={() => choose(item)}
                >
                  <Icon name={item.icon} />
                  <span className="grow">{item.label}</span>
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
            (matches.some((item) => !item.disabled && disabled(item)) ? (
              "Actions changed. Reopen for updates."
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
