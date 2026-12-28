import { useEffect, useRef, useState } from "react";
import type { Board } from "../../../reads.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import type { RowPage } from "../../filters.ts";
import { useKeptPlace } from "../../kept-place.ts";
import { type Lane, type LaneRow, lanesOf } from "../../lanes.ts";
import { hashOf } from "../../routes.ts";
import { inboxRoute, type ListRoute, navigate } from "../navigation.ts";
import type { Summary } from "../overview/summary.ts";
import { Priority, TicketCard } from "../overview/TicketCard.tsx";
import { Dialog, Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Results } from "../ui/Results.tsx";
import { canStart, labels, names, priorities, resultsOf, startOf, startWarning, statuses } from "./model.ts";
import { Blockers, Queue } from "./Queue.tsx";
import "./board.css";

const lanes = Object.keys(names) as Lane[];
interface Props {
  board: Board;
  data: Summary;
  base: ListRoute;
  state: BoardSnapshot;
  controller: BoardController;
}

function move(key: string) {
  if (!["j", "k", "h", "l"].includes(key)) return;
  const columns = [...document.querySelectorAll<HTMLElement>(".lane,.projectBoard .rows")].filter(
    (el) => el.offsetWidth && el.querySelector(".entryRow"),
  );
  const current = document.activeElement?.closest<HTMLElement>(".lane,.rows");
  const index = current ? columns.indexOf(current) : 0;
  const list = (i: number) => [...(columns[i]?.querySelectorAll<HTMLElement>(".entryRow") ?? [])];
  const row = list(index).findIndex((el) => el.contains(document.activeElement));
  const rows = list(index + (key === "l" ? 1 : key === "h" ? -1 : 0));
  const next = rows[Math.max(0, Math.min(rows.length - 1, row + (key === "j" ? 1 : key === "k" ? -1 : 0)))];
  (next?.querySelector<HTMLElement>("a.face,button") ?? next)?.focus();
}

export default function BoardPage({ board, data, base, state, controller }: Props) {
  const { fresh } = data;
  const { choices } = base;
  const list = choices.list === "1";
  const older = choices.older === "1";

  const all = lanesOf(board, state.queue, state.now, fresh);
  const { rows, coverage } = all;
  const unknown = rows.some((r) => r.group === "unknown");
  const unplaced = data.needs.some(({ item }) => !item || !rows.some((r) => r.itemId === item));
  const [selected, select] = useState<string>();
  const { pages, query, priority, status, filtered } = resultsOf(all, choices, selected);
  const lane =
    lanes.find((l) => l === choices.lane) ?? (filtered ? lanes.find((l) => pages[l].total) : undefined) ?? "queue";
  const search = useRef<HTMLInputElement>(null);
  const typing = useRef(false);
  const [help, showHelp] = useState(false);
  const [asked, ask] = useState<LaneRow>();
  const top = useRef<HTMLDivElement>(null);
  const place = useKeptPlace(".entryRow", top);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        e.isComposing ||
        document.querySelector("dialog[open],.choices:popover-open") ||
        document.activeElement?.matches("textarea,input,select,[contenteditable]")
      )
        return;
      if (e.key === "?") showHelp(true);
      else if (e.key === "/") {
        e.preventDefault();
        search.current?.focus();
      } else if (!e.shiftKey) move(e.key.toLowerCase());
    }
    // Back and Forward choose their own page, even if a different row still has focus.
    const reset = () => {
      select(undefined);
      typing.current = false;
    };
    window.addEventListener("popstate", reset);
    window.addEventListener("keydown", shortcut);
    return () => {
      window.removeEventListener("popstate", reset);
      window.removeEventListener("keydown", shortcut);
    };
  }, []);
  function change(patch: Record<string, string>, replace = false) {
    const next = { ...choices, ...patch };
    for (const k in next) if (!next[k]) delete next[k];
    navigate(hashOf({ ...base, choices: next }), replace);
  }
  function filter(patch: Record<string, string>, replace = false) {
    change({ batch0: "", batch1: "", batch2: "", batch3: "", batch4: "", lane: "", ...patch }, replace);
  }
  function pager(page: RowPage, index: number) {
    if (!page.hasNext && !page.hasPrevious) return null;
    function go(n: number) {
      // The page of a selected row would win. Not every browser moves the focus to a pressed button.
      select(undefined);
      change({ [`batch${index}`]: n ? String(n) : "" });
      requestAnimationFrame(() => {
        const column = document.querySelectorAll<HTMLElement>(".laneBody")[index];
        if (column) column.scrollTop = 0;
        (column?.querySelector<HTMLElement>(".entryRow") ?? top.current)?.focus();
      });
    }
    return (
      <div className="row wrap pager small">
        {page.hasPrevious && (
          <button type="button" onClick={() => go(page.page - 1)}>
            Previous 50
          </button>
        )}
        {page.from}–{page.to} of {page.total} loaded
        {page.hasNext && (
          <button type="button" onClick={() => go(page.page + 1)}>
            Show next 50
          </button>
        )}
      </div>
    );
  }
  const actionFor = (row: LaneRow) => startOf(row, board, state, coverage, fresh);
  const found =
    asked &&
    rows.find((r) => r.id === asked.id && r.key === asked.key && r.title === asked.title && r.group === asked.group);
  const action = found && actionFor(found);
  function entry(row: LaneRow) {
    const start = actionFor(row);
    const startLabel = row.card ? "Start again" : "Start";
    const warning = row.group === "failed" && startWarning(row, board, state.queue);
    const label = row.approvals.some((a) => a.critical.state === "critical")
      ? "Critical approval"
      : row.approvals.some((a) => a.critical.state === "unknown")
        ? "Approval (risk unknown)"
        : row.group === "working"
          ? undefined
          : labels[row.group];
    return (
      <div key={row.id} className="entryRow" id={row.id} tabIndex={-1}>
        <TicketCard
          {...{ data, state, base, list }}
          card={row.card}
          ticket={row.key}
          title={row.title}
          priority={list ? row.priority : undefined}
          {...(label && { badge: label })}
        >
          {warning && <span className="small blockers">{warning}</span>}
          <Blockers row={row} rows={rows} base={base} />
          {(start || row.tracker?.url || (!list && row.priority) || row.history.length > 0) && (
            <div className="row wrap extras">
              {!list && row.priority && <Priority value={row.priority} />}
              {row.tracker?.url && (
                <a href={row.tracker.url} target="_blank" rel="noreferrer" className="link">
                  Tracker ↗
                </a>
              )}
              {row.history.map((c) => (
                <a key={c.itemId} className="link" href={hashOf({ ...base, peek: { name: c.itemId, tab: 0 } })}>
                  Earlier {labels[c.state]} · {c.itemId}
                </a>
              ))}
              {start && (
                <button type="button" aria-label={`${startLabel} ${row.key}`} onClick={() => ask(row)}>
                  {startLabel}
                </button>
              )}
            </div>
          )}
        </TicketCard>
      </div>
    );
  }
  const content = (
    <div className="projectBoard" {...place} onFocusCapture={(e) => select(e.target.closest(".entryRow")?.id)}>
      <div className="row wrap tools" ref={top} tabIndex={-1}>
        <input
          type="search"
          ref={search}
          aria-label="Search tickets"
          placeholder="Search tickets…"
          value={query}
          onBlur={() => {
            typing.current = false;
          }}
          onChange={(e) => {
            filter({ q: e.target.value }, typing.current);
            typing.current = true;
          }}
        />
        <select
          aria-label="State"
          value={status}
          onChange={(e) => filter({ filter: e.target.value === "all" ? "" : e.target.value })}
        >
          {Object.entries(statuses).map(([v, name]) => (
            <option key={v} value={v}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label="Priority" value={priority} onChange={(e) => filter({ priority: e.target.value })}>
          <option value="">All priorities</option>
          {Object.entries(priorities).map(([v, name]) => (
            <option key={v} value={v}>
              {name}
            </option>
          ))}
        </select>
        {filtered && (
          <button
            className="plain"
            type="button"
            onClick={() => {
              filter({ q: "", filter: "", priority: "" });
              search.current?.focus();
            }}
          >
            Clear filters
          </button>
        )}
        <span className="small" role="status">
          {filtered && `${pages.list.total} of `}
          {rows.length} loaded
        </span>
        <span className="grow" />
        <span className="small hints">J K rows{!list && " · H L columns"}</span>
        <div className="switch">
          <button type="button" aria-pressed={!list} onClick={() => change({ list: "" })}>
            <Icon name="board" />
            Board
          </button>
          <button type="button" aria-pressed={list} onClick={() => change({ list: "1" })}>
            <Icon name="list" />
            List
          </button>
        </div>
      </div>
      <Queue {...{ board, state, coverage, fresh }} retry={controller.refreshQueue} />
      {data.incomplete && (
        <Notice>Incomplete information about {data.incomplete}. More decisions may be waiting.</Notice>
      )}
      {unplaced && (
        <Notice>
          Some decisions have no ticket on this board.{" "}
          <a className="link" href={hashOf(inboxRoute)}>
            Open Inbox
          </a>
        </Notice>
      )}
      <Results
        onBoard
        state={state}
        controller={controller}
        fresh={fresh}
        allowStart={(key) => rows.some((row) => row.key === key && canStart(row, board, state.queue, coverage))}
      />
      {!rows.length ? (
        <div className="surface pad">
          <h2>
            {coverage.queue?.current && coverage.queue.complete && !board.older && !unplaced
              ? "No tickets on the board"
              : "No tickets loaded"}
          </h2>
          <p>
            {board.items.length === 0 && !board.older
              ? "No attempts recorded in this project."
              : "There is no work to display."}
          </p>
        </div>
      ) : !pages.list.total ? (
        <div className="surface pad">
          <h2>No matches among loaded tickets</h2>
          <p>Try a different search or clear the filters.</p>
        </div>
      ) : list ? (
        <>
          <div className="surface rows">{pages.list.rows.map(entry)}</div>
          {pager(pages.list, 4)}
        </>
      ) : (
        <>
          <select
            className="laneChoice"
            aria-label="Lane"
            value={lane}
            onChange={(e) => change({ lane: e.target.value })}
          >
            {lanes.map((l) => (
              <option key={l} value={l}>
                {names[l]}
              </option>
            ))}
          </select>
          <div className="lanes">
            {lanes.map((l, index) => {
              const { rows: shown, total } = pages[l];
              const partial =
                !fresh ||
                coverage.work.older ||
                ((l === "progress" || l === "delivered") && unknown) ||
                (l === "attention" && (!!data.incomplete || unplaced)) ||
                (l === "queue" && (!coverage.queue?.current || !coverage.queue?.complete));
              return (
                <section key={l} className="lane" data-selected={lane === l} aria-label={names[l]}>
                  <h2 className="row">
                    <i className={`dot-${l}`} />
                    {names[l]} <span className="count">{partial ? (total ? `${total}+` : "?") : total}</span>
                  </h2>
                  <div className="laneBody">
                    {!shown.length && <p>{filtered ? "No loaded matches" : partial ? "None loaded" : "No tickets"}</p>}
                    {Array.from(
                      Map.groupBy(shown, (r) => r.group),
                      ([group, items]) => (
                        <div className="laneGroup" key={group}>
                          {l !== "delivered" && <h3 className="small">{labels[group]}</h3>}
                          {items.map(entry)}
                        </div>
                      ),
                    )}
                    {pager(pages[l], index)}
                    {l === "delivered" && total > 3 && (
                      <button
                        className="plain muted"
                        type="button"
                        onClick={() => change({ batch3: "", older: older ? "" : "1" })}
                      >
                        {older ? "Show newest" : `Show older · ${pages.delivered.more}`}
                      </button>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
  return (
    <>
      {content}
      {help && (
        <Dialog title="Board shortcuts" close={() => showHelp(false)}>
          <p>
            Press / to search. J and K move between tickets. H and L move between columns. Press Enter to open a focused
            link or button.
          </p>
        </Dialog>
      )}
      {asked && (
        <Dialog title={`Start ${asked.key}${asked.card ? " again" : ""}?`} close={() => ask(undefined)}>
          <div className="stack">
            <strong>{asked.title}</strong>
            <p>
              {asked.group === "failed"
                ? "The earlier attempt failed. This starts a new attempt."
                : "The factory will read this ticket and start work."}
            </p>
            {action ? (
              <div className="row">
                <button
                  className="primary"
                  type="button"
                  onClick={() => {
                    controller.act(action, asked.key);
                    ask(undefined);
                  }}
                >
                  Confirm start
                </button>
                <button type="button" onClick={() => ask(undefined)}>
                  Cancel
                </button>
              </div>
            ) : (
              <Notice>Work changed or is out of date. Close and check the queue.</Notice>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
