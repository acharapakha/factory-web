import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { BoardSnapshot } from "../../controller.ts";
import { routeOf } from "../../routes.ts";
import { type Command, shortcutsFor } from "../../shortcuts.ts";
import { navigate } from "../navigation.ts";
import { type Glyph, Icon } from "../ui/Icon.tsx";
import { available, type here, operate, pageName } from "./keys.ts";
import { destinations } from "./tickets.ts";
import "./Commands.css";

const names: Record<Command, string> = {
  "go-overview": "Overview",
  "go-inbox": "Inbox",
  "go-board": "Board",
  "go-agents": "Agents",
  "go-analytics": "Analytics",
  "go-system": "System",
  "go-settings": "Settings",
  "next-row": "Next row",
  "previous-row": "Previous row",
  inspect: "Open focused ticket",
  "next-column": "Next column",
  "previous-column": "Previous column",
  "next-file": "Next file",
  "previous-file": "Previous file",
  "filter-board": "Filter tickets",
  help: "Keyboard shortcuts",
  commands: "Commands",
  "tab-activity": "Activity",
  "tab-live": "Live",
  "tab-changes": "Changes",
  "tab-metrics": "Metrics",
  "tab-chat": "Chat",
  instruct: "Write an instruction",
  back: "Back",
  approve: "Approve & push…",
  "send-back": "Send back…",
  submit: "Send instruction",
  dismiss: "Close or go back",
};

type Place = ReturnType<typeof here>;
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
                <span className="grow">{place.controls.get(command)?.dataset.commandLabel ?? names[command]}</span>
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
  group: "Actions" | "Pages" | "Projects" | "Tickets" | "Help";
  label: string;
  icon: Glyph;
  hint?: string | undefined;
  node?: HTMLElement;
  controlLabel?: string | undefined;
  run: () => void;
}

function labelOf(node: HTMLElement) {
  return node.dataset.palette || node.getAttribute("aria-label");
}

/** What a control does. A button that keeps its place may act on a newer state of the ticket. */
function meaning(node: HTMLElement) {
  return `${labelOf(node)} ${node.dataset.action}`;
}

function valid(item: Result) {
  return !item.node || (available(item.node) && meaning(item.node) === item.controlLabel);
}

function results(place: Place, state: BoardSnapshot) {
  const all: Result[] = [];
  const bindings = shortcutsFor(place.context);
  const hint = (id: Command) => bindings.find((b) => b.command === id)?.keys;
  const root = document.querySelector(".ticket[open]") ?? document.querySelector("main");
  for (const [command, node] of place.controls) {
    if (
      !["filter-board", "approve", "send-back", "instruct", "back", "help"].includes(command) &&
      !command.startsWith("tab-")
    )
      continue;
    all.push({
      group: command === "help" ? "Help" : "Actions",
      label: node.dataset.commandLabel ?? names[command],
      node,
      hint: hint(command),
      icon: "right",
      run: () => operate(command, node),
    });
  }
  for (const node of root?.querySelectorAll<HTMLElement>("[data-palette]") ?? []) {
    const label = labelOf(node);
    if (label && available(node)) all.push({ group: "Actions", label, node, icon: "right", run: () => node.click() });
  }
  for (const a of document.querySelectorAll<HTMLAnchorElement>("aside a.nav")) {
    const page = pageName(a);
    const id = `go-${page}` as Command;
    const project = a.closest(".projects");
    // The present project's link leads to the board too. It is a project, not a second page.
    if (!project && a.getAttribute("href")?.startsWith("#") && names[id])
      all.push({
        group: "Pages",
        label: names[id],
        hint: hint(id),
        icon: page === "system" ? "time" : (page as Glyph),
        run: () => a.click(),
      });
    if (project) all.push({ group: "Projects", label: a.textContent.trim(), icon: "cube", run: () => a.click() });
  }
  const route = routeOf(location.hash);
  if (state.connection.state === "shown" && !(route.kind === "page" && route.choices.all === "1")) {
    for (const { label, hash } of destinations(state.connection.board, state.queue.queue))
      all.push({
        group: "Tickets",
        label,
        icon: hash.startsWith("#board") ? "list" : "right",
        run: () => navigate(hash),
      });
  }
  // Help matches many words. It must not stand before the page or ticket somebody looks for.
  all.sort((a, b) => Number(a.group === "Help") - Number(b.group === "Help"));
  return all.map((item, i) => ({ ...item, i, controlLabel: item.node && meaning(item.node) }));
}

interface Props {
  place: Place;
  state: BoardSnapshot;
  palette: boolean;
  close: () => void;
}
export default function Commands(props: Props) {
  return props.palette ? <Palette {...props} /> : <Help place={props.place} />;
}

function Palette({ place, state, close }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [query, filter] = useState("");
  const [index, select] = useState(0);
  // Keep the order stable as new answers arrive. A vanished control cannot be invoked.
  const [items] = useState(() => results(place, state));
  const [expired, expire] = useState<Set<Result>>(new Set());
  useLayoutEffect(() => {
    function check() {
      const lost = items.filter((item) => !valid(item) && !expired.has(item));
      if (lost.length) expire(new Set([...expired, ...lost]));
    }
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["disabled", "hidden", "aria-disabled", "aria-label", "data-palette", "data-action"],
    });
    window.addEventListener("resize", check);
    check();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", check);
    };
  }, [items, expired]);
  const search = query.trim().toLowerCase();
  const matches = items.filter((item) => item.label.toLowerCase().includes(search));
  const selected = matches[index];
  const active = selected ? id + selected.i : undefined;
  useEffect(() => {
    input.current?.focus();
  }, []);
  useLayoutEffect(() => {
    if (active) document.getElementById(active)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  function choose(item: Result) {
    if (expired.has(item) || !valid(item)) return;
    flushSync(close);
    if (valid(item)) item.run();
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
        placeholder="Search pages, projects, tickets and actions…"
        value={query}
        autoComplete="off"
        onChange={(e) => {
          filter(e.target.value);
          select(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey || !selected) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            select((index + matches.length + (e.key === "ArrowDown" ? 1 : -1)) % matches.length);
          } else if (e.key === "Enter" && !e.repeat) {
            e.preventDefault();
            choose(selected);
          }
        }}
      />
      <div id={id} role="listbox" aria-label="Matches">
        {Array.from(
          Map.groupBy(matches, (r) => r.group),
          ([group, options]) => (
            <fieldset key={group}>
              <legend className="small">{group}</legend>
              {options.map((item) => {
                const option = id + item.i;
                return (
                  <button
                    disabled={expired.has(item)}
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
          ),
        )}
      </div>
      <div className="small row">
        <span className="grow" role="status">
          {expired.size > 0
            ? "Actions changed. Reopen for updates."
            : matches.length
              ? `${matches.length} ${matches.length === 1 ? "result" : "results"}`
              : "No results"}
        </span>
        ↑ ↓ Move · Enter Open · Esc Close
      </div>
    </div>
  );
}
