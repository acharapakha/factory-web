import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Board } from "../../../reads.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import type { RowPage } from "../../filters.ts";
import { useKeptPlace } from "../../kept-place.ts";
import { type Lane, type LaneRow, laneOrder, lanesOf } from "../../lanes.ts";
import { TrackerLink } from "../../parts.tsx";
import type { Sent } from "../../presses.ts";
import { trackerUrl } from "../../queue-rules.ts";
import { hashOf } from "../../routes.ts";
import { unknownTrackerState } from "../../view.ts";
import { LoadingBoard } from "../Loading.tsx";
import { inboxRoute, type ListRoute, navigate } from "../navigation.ts";
import { Section } from "../overview/Section.tsx";
import type { Summary } from "../overview/summary.ts";
import { Priority, TicketCard } from "../overview/TicketCard.tsx";
import type { Pending } from "../shell/ticket-commands.ts";
import { PageBoundary } from "../ui/Boundary.tsx";
import { Dialog, Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { lazyView } from "../ui/lazy-view.ts";
import { Skeleton } from "../ui/Skeleton.tsx";
import {
  batchLanes,
  canStart,
  labels,
  layouts,
  names,
  nextUpNotice,
  openTicketsReason,
  priorities,
  resultsOf,
  rowPresentation,
  startButton,
  startOf,
  startWarning,
  statuses,
  trackerOf,
  unplacedOf,
  waitOf,
} from "./model.ts";
import { Blockers, Queue } from "./Queue.tsx";

const graphView = lazyView(() => import("../graph/Graph.tsx"));
export const prepareGraph = graphView.prepare;
const Results = lazy(async () => ({ default: (await import("../ui/Results.tsx")).Results }));
const RunResults = lazy(async () => ({ default: (await import("../overview/RunResults.tsx")).RunResults }));
const RunButtons = lazy(async () => ({ default: (await import("../overview/RunResults.tsx")).RunButtons }));
interface Props {
  board: Board;
  data: Summary;
  base: ListRoute;
  state: BoardSnapshot;
  controller: BoardController;
  pending: Pending | undefined;
  /** The factory starts nothing until it has updated itself. */
  paused: boolean;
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

export default function BoardPage({ board, data, base, state, controller, pending, paused }: Props) {
  const { fresh } = data;
  const { choices } = base;
  const layout = layouts.find((l) => l.list === choices.list) ?? layouts[0];
  const list = layout.name === "List";
  const graph = layout.name === "Graph";
  const older = choices.older === "1";

  // An old board stays as it was read. The buttons go by `fresh`.
  const all = lanesOf(board, state.queue, data.now, true);
  const { rows, coverage } = all;
  const unknown = rows.some((row) => row.group === "unknown");
  const incompleteQueue = coverage.queue?.current && !coverage.queue.complete;
  const missing = openTicketsReason(coverage.work.older, coverage.work.openElsewhere);
  const { warns: unplaced, steps } = unplacedOf(data.needs, rows);
  const [selected, select] = useState<string>();
  const { pages, matches, folded, query, priority, status, filtered } = resultsOf(all, choices, selected);
  const hasTakeovers = rows.some(({ lane }) => lane === "taken_over");
  const columns = laneOrder;
  const chosenLane = columns.find((l) => l === choices.lane);
  const fullNotice = nextUpNotice(
    board,
    rows.filter((r) => !r.folded),
    fresh,
    paused,
  );
  const countOf = (l: Lane) => pages[l].total + (l === "queue" ? folded.length : 0);
  const search = useRef<HTMLInputElement>(null);
  const typing = useRef(false);
  const [toolsOpen, setToolsOpen] = useState(false);

  const [asked, ask] = useState<LaneRow>();
  useLayoutEffect(() => {
    const action = pending?.action;
    if (action?.kind === "start") {
      pending?.take();
      ask(rows.find((row) => row.key === action.ticket));
    }
  }, [pending, rows]);
  const top = useRef<HTMLDivElement>(null);
  const place = useKeptPlace(".entryRow", top);
  useEffect(() => {
    // Back and Forward choose their own page, even if a different row still has focus.
    const reset = () => {
      ask(undefined);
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
    change(
      { batch0: "", batch1: "", batch2: "", batch3: "", batch4: "", batch5: "", batch6: "", lane: "", ...patch },
      replace,
    );
  }
  function pager(page: RowPage, lane: Lane | "list") {
    if (!page.hasNext && !page.hasPrevious) return null;
    function go(n: number) {
      // The page of a selected row would win. Not every browser moves the focus to a pressed button.
      select(undefined);
      const index = batchLanes.indexOf(lane);
      change({ [`batch${index}`]: n ? String(n) : "" });
      requestAnimationFrame(() => {
        const column =
          lane === "list" ? undefined : document.querySelectorAll<HTMLElement>(".laneBody")[columns.indexOf(lane)];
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
  const action = found && startOf(found, board, state, coverage, fresh && !paused);
  const tracker = trackerOf(board, state.queue);
  function entry(row: LaneRow) {
    const url = trackerUrl(tracker, row.key);
    // A busy button still takes up its space in the row.
    const start = startButton(row, board, state, coverage, fresh && !paused);
    const needs = row.lane === "attention" ? data.needs.filter((n) => n.item === row.itemId) : [];
    const stopped = needs.find((n) => n.card)?.card;
    const startLabel = row.card ? "Start again" : "Start";
    const warning = row.group === "failed" && startWarning(row, board, state.queue);
    return (
      <div key={row.id} className="entryRow" id={row.id} tabIndex={-1}>
        <TicketCard
          {...{ data, state, base, list }}
          card={row.card}
          decision={[...new Set(needs.map((n) => n.reason))].join(" ")}
          work={row.agentWork}
          waitsSince={row.card && waitOf(data.rows, row.card.itemId)}
          ticket={row.key}
          title={row.title}
          priority={list ? row.priority : undefined}
          {...(!row.card && { badge: rowPresentation(row) })}
        >
          {stopped && (
            <div className="stack runActions">
              <Suspense fallback={<Skeleton />}>
                <RunButtons card={stopped} {...{ state, controller, fresh }} />
              </Suspense>
            </div>
          )}
          {warning && <span className="small blockers">{warning}</span>}
          <Blockers row={row} rows={rows} base={base} />
          {(start || url || (!list && row.priority)) && (
            <div className="row wrap extras">
              {!list && row.priority && <Priority value={row.priority} />}
              {url && <TrackerLink url={url} />}
              {start && (
                <button
                  type="button"
                  key={JSON.stringify([row.title, row.group])}
                  disabled={start.disabled}
                  aria-label={`${startLabel} ${row.key}`}
                  onClick={() => ask(row)}
                >
                  {startLabel}
                </button>
              )}
            </div>
          )}
          {row.history.length > 0 && (
            <details className="extras small">
              <summary>History · {row.history.length}</summary>
              <ul>
                {row.history.map((c) => (
                  <li key={c.itemId}>
                    <a className="link" href={hashOf({ ...base, peek: { name: c.itemId, tab: 0 } })}>
                      <span className={c.presentation.tone}>{c.presentation.word}</span> · {c.itemId}
                    </a>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </TicketCard>
      </div>
    );
  }
  const past = folded.length > 0 && (
    <details className="folded stack" open={filtered || undefined}>
      <summary>Old failures and cancellations · {folded.length}</summary>
      {folded.map(entry)}
    </details>
  );
  const tickets = tracker?.answer?.list.tickets;
  const content = (
    <div
      className={graph ? "projectBoard" : "projectBoard compact"}
      data-open={toolsOpen || undefined}
      {...place}
      onFocusCapture={(e) => select(e.target.closest(".entryRow")?.id)}
    >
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
          {filtered && `${matches.length} of `}
          {rows.length} loaded
        </span>
        <button
          type="button"
          className={filtered ? "toolsToggle selected" : "toolsToggle"}
          data-command="filter-board"
          aria-expanded={toolsOpen}
          onClick={(e) => {
            setToolsOpen(!toolsOpen);
            if (!toolsOpen && !e.nativeEvent.isTrusted) requestAnimationFrame(() => search.current?.focus());
          }}
        >
          <Icon name="search" />
          Filter & sync{filtered && ` · ${matches.length}`}
        </button>
        <span className="grow" />
        {!graph && pages.list.total > 0 && (
          <span className="small hints">
            J K rows{!list && columns.filter((l) => pages[l].total).length > 1 && " · H L columns"}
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
      <Queue {...{ board, state, coverage, fresh, paused }} retry={controller.refreshQueue} />
      {!state.itemId &&
        Object.values(state.sent).some(({ action }) => action.kind === "resume" || action.kind === "cancel") && (
          <Suspense fallback={<Skeleton shape="rows" />}>
            <RunResults {...{ board, state, controller, fresh }} />
          </Suspense>
        )}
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
            <Suspense fallback={<Skeleton shape="rows" />}>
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
      {hasTakeovers && <Notice>{unknownTrackerState}</Notice>}
      {!rows.length && !state.queue.queue && !state.queue.failed ? (
        <LoadingBoard choices={choices} />
      ) : !rows.length && graph ? (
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
      ) : !matches.length && filtered ? (
        <div className="surface pad">
          <h2>No matches among loaded tickets</h2>
          <p>Try a different search or clear the filters.</p>
        </div>
      ) : graph ? (
        <>
          <PageBoundary address="graph">
            <Suspense fallback={<LoadingBoard choices={choices} />}>
              <graphView.Component
                rows={all.rows.filter((row) => !row.folded)}
                shown={filtered ? matches.filter((row) => !row.folded) : undefined}
                sought={JSON.stringify([query, status, priority])}
                {...{ tickets }}
                answered={!!tickets || state.queue.failed || (!!tracker && !tracker.asking)}
                open={(itemId) => navigate(hashOf({ ...base, peek: { name: itemId, tab: 0 } }))}
              />
            </Suspense>
          </PageBoundary>
          {past}
        </>
      ) : list ? (
        (() => {
          const byLane = Map.groupBy(pages.list.rows, (r) => r.lane);
          const showPastInQueue = folded.length > 0 && pages.list.page === 0;
          return (
            <>
              {columns.map((l) => {
                const items = byLane.get(l) ?? [];
                const n = countOf(l);
                return (
                  <section key={l} className="listGroup" aria-label={names[l]}>
                    <Section title={names[l]} count={String(n)} />
                    {l === "queue" && fullNotice && <p className="muted small">{fullNotice}</p>}
                    {items.length > 0 ? (
                      <div className="surface rows">{items.map(entry)}</div>
                    ) : !n ? (
                      <p className="muted small">{filtered ? "No loaded matches" : "None loaded"}</p>
                    ) : null}
                    {l === "queue" && showPastInQueue && past}
                  </section>
                );
              })}
              {pager(pages.list, "list")}
              {!showPastInQueue && past}
            </>
          );
        })()
      ) : (
        <>
          <select
            className="laneChoice"
            aria-label="Lane"
            value={chosenLane ?? ""}
            onChange={(e) => change({ lane: e.target.value })}
          >
            <option value="">All groups · {matches.length}</option>
            {columns.map((l) => (
              <option key={l} value={l}>
                {names[l]} · {countOf(l)}
              </option>
            ))}
          </select>
          <div className="lanes" data-all={chosenLane === undefined || undefined}>
            {columns.map((l) => {
              const { rows: shown, total } = pages[l];
              const n = countOf(l);
              const label = `${n} shown`;
              return (
                <section
                  key={l}
                  className="lane"
                  data-selected={chosenLane === undefined || chosenLane === l}
                  aria-label={names[l]}
                >
                  <h2 className="row">
                    <i className={`dot-${l}`} />
                    {names[l]}
                    <span className="count" title={label} aria-hidden="true">
                      {n}
                    </span>
                    <span className="visuallyHidden">{label}</span>
                  </h2>
                  <div className="laneBody">
                    {l === "queue" && fullNotice && <p className="small">{fullNotice}</p>}
                    {!n && <p>{filtered ? "No loaded matches" : "None loaded"}</p>}
                    {Array.from(
                      Map.groupBy(shown, (r) => r.group),
                      ([group, items]) => (
                        <div className="laneGroup" key={group}>
                          {l !== "delivered" && l !== "taken_over" && l !== "blocked" && (
                            <h3 className="small">
                              {labels[group]}
                              {group === "failed" &&
                                ` · ${matches.filter((row) => row.lane === l && row.group === "failed").length}`}
                            </h3>
                          )}
                          {items.map(entry)}
                        </div>
                      ),
                    )}
                    {pager(pages[l], l)}
                    {l === "queue" && past}
                    {l === "attention" && steps > 0 && (
                      <a className="link small" href={hashOf(inboxRoute)}>
                        {steps} manual {steps === 1 ? "step" : "steps"} in the inbox
                      </a>
                    )}
                    {l === "delivered" && total > 3 && (
                      <button
                        className="plain muted"
                        type="button"
                        onClick={() => change({ [`batch${batchLanes.indexOf(l)}`]: "", older: older ? "" : "1" })}
                      >
                        {older ? "Show newest" : `Show older · ${pages.delivered.more}`}
                      </button>
                    )}
                    {(l === "attention" || l === "progress" || l === "queue") && missing && <p>{missing}</p>}
                    {l === "progress" && board.older && <p>Older taken-over tickets may be missing.</p>}
                    {(l === "delivered" || l === "queue") && board.older && <p>Older attempts aren't loaded.</p>}
                    {incompleteQueue && (priority || l === "queue" || l === "blocked" || l === "progress") && (
                      <p>The tracker's list isn't complete.</p>
                    )}
                    {l === "attention" && data.incomplete && <p>Some decisions may be missing.</p>}
                    {(l === "progress" || l === "delivered") && unknown && <p>Some tickets have an unknown state.</p>}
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
