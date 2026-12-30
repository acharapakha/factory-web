import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { Board } from "../../../reads.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import type { RowPage } from "../../filters.ts";
import { useKeptPlace } from "../../kept-place.ts";
import { type Lane, type LaneRow, lanesOf } from "../../lanes.ts";
import type { Sent } from "../../presses.ts";
import { hashOf } from "../../routes.ts";
import { clock } from "../../view.ts";
import { inboxRoute, type ListRoute, navigate } from "../navigation.ts";
import type { Summary } from "../overview/summary.ts";
import { Priority, TicketCard } from "../overview/TicketCard.tsx";
import { PageBoundary } from "../ui/Boundary.tsx";
import { Dialog, Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import {
  canStart,
  labels,
  laneCount,
  layouts,
  names,
  priorities,
  resultsOf,
  startButton,
  startOf,
  startWarning,
  statuses,
  trackerOf,
  unplacedOf,
  waitOf,
} from "./model.ts";
import { Blockers, Queue } from "./Queue.tsx";
import "./board.css";

const Graph = lazy(() => import("../graph/Graph.tsx"));
const Results = lazy(async () => ({ default: (await import("../ui/Results.tsx")).Results }));
const lanes = Object.keys(names) as Lane[];
const batchLanes: readonly Lane[] = ["queue", "progress", "attention", "delivered"];
interface Props {
  board: Board;
  data: Summary;
  base: ListRoute;
  state: BoardSnapshot;
  controller: BoardController;
}

// Keep a plain answer available even if the chunk with the full receipts fails to load.
function startAnswer(outcome: Sent["outcome"]) {
  if (outcome === "sending") return "Sending…";
  switch (outcome.state) {
    case "done":
      return outcome.already ? "Already at work." : "Started.";
    case "refused":
      return "The factory refused this start.";
    case "accepted":
      return "Accepted. Waiting for the factory.";
    case "unknown":
      return "Outcome unknown. Check the ticket in the terminal before starting it again.";
  }
}

export default function BoardPage({ board, data, base, state, controller }: Props) {
  const { fresh } = data;
  const { choices } = base;
  const layout = layouts.find((l) => l.list === choices.list) ?? layouts[0];
  const list = layout.name === "List";
  const graph = layout.name === "Graph";
  const older = choices.older === "1";

  const all = lanesOf(board, state.queue, state.now, fresh);
  const { rows, coverage } = all;
  const { warns: unplaced, steps } = unplacedOf(data.needs, rows);
  const [selected, select] = useState<string>();
  const { pages, matches, folded, failed, query, priority, status, filtered } = resultsOf(all, choices, selected);
  const wantNumbers =
    !!rows.length && !filtered && !list && !graph && coverage.work.older && (!state.itemId || !!base.peek);
  useEffect(() => (wantNumbers ? controller.openNumbers() : undefined), [controller, wantNumbers]);
  const lane = lanes.find((l) => l === choices.lane) ?? lanes.find((l) => pages[l].total) ?? "queue";
  const search = useRef<HTMLInputElement>(null);
  const typing = useRef(false);

  const [asked, ask] = useState<LaneRow>();
  const top = useRef<HTMLDivElement>(null);
  const place = useKeptPlace(".entryRow", top);
  useEffect(() => {
    // Back and Forward choose their own page, even if a different row still has focus.
    const reset = () => {
      select(undefined);
      typing.current = false;
    };
    window.addEventListener("popstate", reset);

    return () => {
      window.removeEventListener("popstate", reset);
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
  function pager(page: RowPage, index: number, lane?: Lane) {
    if (!page.hasNext && !page.hasPrevious) return null;
    function go(n: number) {
      // The page of a selected row would win. Not every browser moves the focus to a pressed button.
      select(undefined);
      change({ [`batch${index}`]: n ? String(n) : "" });
      requestAnimationFrame(() => {
        const column = lane && document.querySelector<HTMLElement>(`[data-lane="${lane}"] .laneBody`);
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
  const starts = Object.values(state.sent).filter((p) => p.action.kind === "start" && !p.read);
  const found =
    asked &&
    rows.find((r) => r.id === asked.id && r.key === asked.key && r.title === asked.title && r.group === asked.group);
  const action = found && startOf(found, board, state, coverage, fresh);
  function entry(row: LaneRow) {
    // A busy button still takes up its space in the row.
    const start = startButton(row, board, state, coverage, fresh);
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
          waitsSince={row.card && waitOf(data.rows, row.card.itemId)}
          ticket={row.key}
          title={row.title}
          priority={list ? row.priority : undefined}
          {...(label && { badge: label })}
          neutral={row.group === "started_problem"}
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
              {row.history.length > 0 && (
                <details>
                  <summary>History · {row.history.length}</summary>
                  {row.history.map((c) => (
                    <div key={c.itemId}>
                      <a className="link" href={hashOf({ ...base, peek: { name: c.itemId, tab: 0 } })}>
                        {labels[c.state]} · {clock(c.startedAt)}
                      </a>
                    </div>
                  ))}
                </details>
              )}
              {start && (
                <button
                  type="button"
                  key={JSON.stringify([row.title, row.group])}
                  disabled={start.disabled}
                  data-palette=""
                  aria-label={`${startLabel} ${row.key}`}
                  onClick={() => ask(row)}
                >
                  {startLabel}
                </button>
              )}
            </div>
          )}
        </TicketCard>
      </div>
    );
  }
  const olderRows = folded.length > 0 && (
    <details className="foldedTickets">
      <summary>Older failures and cancellations · {folded.length}</summary>
      {folded.map(entry)}
    </details>
  );
  const tracker = trackerOf(board, state.queue);
  const tickets = tracker?.answer?.list.tickets;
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
              {v === "failed" && ` · ${failed}`}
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
        {!graph && pages.list.total > 0 && (
          <span className="small hints">
            J K rows{!list && lanes.filter((l) => pages[l].total).length > 1 && " · H L columns"}
          </span>
        )}
        <div className="switch">
          {layouts.map((each) => (
            <button
              type="button"
              key={each.name}
              aria-pressed={each === layout}
              onClick={() => change({ list: each.list })}
            >
              <Icon name={each.icon} />
              {each.name}
            </button>
          ))}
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
      {/* The place for the answer comes with the question. Later it would move the rows under the pointer. */}
      {(asked || starts.length > 0) && (
        <div className="startAnswers">
          <PageBoundary
            address="starts"
            fallback={
              <div className="stack" role="status">
                {starts.map(({ about, commandId, outcome }) => (
                  <Notice key={commandId}>
                    Start {about} · {startAnswer(outcome)}
                  </Notice>
                ))}
              </div>
            }
          >
            <Suspense fallback={<p role="status">Reading start results…</p>}>
              <Results
                onBoard
                state={state}
                controller={controller}
                fresh={fresh}
                allowStart={(key) => rows.some((row) => row.key === key && canStart(row, board, state.queue, coverage))}
              />
            </Suspense>
          </PageBoundary>
        </div>
      )}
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
      ) : !matches.length ? (
        <div className="surface pad">
          <h2>No matches among loaded tickets</h2>
          <p>Try a different search or clear the filters.</p>
        </div>
      ) : graph ? (
        <PageBoundary address="graph">
          <Suspense fallback={<p role="status">Drawing the graph…</p>}>
            <Graph
              rows={filtered ? rows : rows.filter((row) => !row.folded)}
              shown={filtered ? matches : undefined}
              sought={JSON.stringify([query, status, priority])}
              {...{ tickets }}
              answered={!!tickets || state.queue.failed || (!!tracker && !tracker.asking)}
              open={(itemId) => navigate(hashOf({ ...base, peek: { name: itemId, tab: 0 } }))}
            />
          </Suspense>
        </PageBoundary>
      ) : list ? (
        <>
          <div className="surface rows">{pages.list.rows.map(entry)}</div>
          {pager(pages.list, 4)}
          {olderRows}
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
            {lanes.map((l) => {
              const { rows: shown, total } = pages[l];
              const count = laneCount(l, {
                board,
                all,
                total: total + (l === "queue" ? folded.length : 0),
                filtered,
                numbers: state.numbers,
                now: state.now,
                fresh,
                incomplete: !!data.incomplete,
                unplaced,
              });
              return (
                <section key={l} className="lane" data-lane={l} data-selected={lane === l} aria-label={names[l]}>
                  <h2 className="row">
                    <i className={`dot-${l}`} />
                    {names[l]} <span className="count">{count}</span>
                  </h2>
                  <div className="laneBody">
                    {!shown.length && !(l === "queue" && olderRows) && (
                      <p>{filtered ? "No loaded matches" : count === "0" ? "No tickets" : "None loaded"}</p>
                    )}
                    {Array.from(
                      Map.groupBy(shown, (r) => r.group),
                      ([group, items]) => (
                        <div className="laneGroup" key={group}>
                          {l !== "delivered" && (
                            <h3 className="small">
                              {labels[group]}
                              {group === "failed" && ` · ${failed}`}
                            </h3>
                          )}
                          {items.map(entry)}
                        </div>
                      ),
                    )}
                    {pager(pages[l], batchLanes.indexOf(l), l)}
                    {l === "queue" && olderRows}
                    {l === "attention" && steps > 0 && (
                      <a className="link small" href={hashOf(inboxRoute)}>
                        {steps} manual {steps === 1 ? "step" : "steps"} in the inbox
                      </a>
                    )}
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
