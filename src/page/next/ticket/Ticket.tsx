import { lazy, Suspense, useLayoutEffect, useRef, useState } from "react";
import type { Attempt, Board } from "../../../reads.ts";
import type { Decisions } from "../../decisions.ts";
import { LivePanel } from "../../LivePanel.tsx";
import { lanesOf } from "../../lanes.ts";
import { PROBLEMS, PullRequest } from "../../parts.tsx";
import { recordedEnd } from "../../periods.ts";
import { actionKey } from "../../presses.ts";
import { hashOf, type Tab } from "../../routes.ts";
import { age, clock, itemOf, looks } from "../../view.ts";
import { utc } from "../analytics/time.ts";
import { canStart } from "../board/model.ts";
import { closeTicket, type ListRoute, navigate, pageOf, type Target } from "../navigation.ts";
import { Dialog, IconButton, moveTab, Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Results } from "../ui/Results.tsx";
import { Timeline, Visits } from "./Activity.tsx";
import { type Controls, Remarks, WorkDock } from "./Dock.tsx";
import "./ticket.css";

const Changes = lazy(() => import("./Changes.tsx"));
const Metrics = lazy(() => import("./Metrics.tsx"));
const labels = ["Activity", "Live", "Changes", "Metrics"];
interface Props extends Controls {
  board: Board;
  historical: Attempt | undefined;
  rows: Decisions["rows"];
  page: ListRoute;
  target: Target;
  full: boolean;
  name: string;
  toggle: () => void;
}

export default function Ticket(props: Props) {
  const { board, state, page, target, full, name, toggle, controller, fresh, itemId } = props;
  const item = itemOf(board, itemId, state.now, fresh);
  const { card, open } = item;
  const { historical } = props;
  const record = historical && recordedEnd(historical);
  // A peek over the board must respect the same tracker answer as its row.
  let allowStart = true;
  if (page.page === "board" && card && (card.start || state.sent[actionKey({ kind: "start", ticket: card.ticket })])) {
    const { rows, coverage } = lanesOf(board, state.queue, state.now, fresh);
    const row = rows.find((r) => r.itemId === itemId);
    allowStart = !!row && canStart(row, board, state.queue, coverage);
  }
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [dock, attach] = useState<HTMLElement | null>(null);
  const [help, show] = useState(false);
  const tabs: Tab[] = [];
  if (card || (state.checkpoints.state === "read" && state.checkpoints.visits.length)) tabs.push(0);
  if (state.live.state === "read" && state.live.activity.turn !== null) tabs.push(1);
  if (open.length) tabs.push(2);
  if (card && (card.at || (state.usage.state === "read" && state.usage.usage.quantitiesByUnit.length))) tabs.push(3);
  const tab = tabs.includes(target.tab) ? target.tab : tabs[0];
  const request = target.place?.request ?? 1;
  function address(t: Target) {
    return full ? pageOf(t) : hashOf({ ...page, peek: t });
  }
  const link = (request: number, file: number | "decide") =>
    address({ name: itemId, tab: 2, place: { request, file } });
  function back() {
    if (full && history.state?.back) history.go(-history.state.back);
    else closeTicket();
  }
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (full) el.show();
    else el.showModal();
    (el.querySelector<HTMLElement>(".results:not(:empty)") ?? heading.current)?.focus({ preventScroll: true });
    return () => el.close();
  }, [full]);
  const requests = open.map((a) => `${a.approvalId} ${a.scopeDigest}`).join(",");
  const [previous, remember] = useState(requests);
  const [changed, warn] = useState(false);
  if (previous !== requests) {
    remember(requests);
    if (previous) warn(true);
  }
  const notice = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each replacement needs attention
  useLayoutEffect(() => {
    if (changed && !document.activeElement?.closest(".results")) notice.current?.focus({ preventScroll: true });
  }, [changed, requests]);
  useLayoutEffect(() => {
    if (document.activeElement?.matches('.ticket [role="tab"][aria-selected="false"]'))
      dialog.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    if (document.activeElement === document.body || document.activeElement === dialog.current) {
      (dialog.current?.querySelector<HTMLElement>(".results:not(:empty)") ?? heading.current)?.focus({
        preventScroll: true,
      });
    }
  });
  useLayoutEffect(() => {
    function shortcutKey(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        document.querySelector("dialog[open]:not(.ticket),.choices:popover-open") ||
        document.activeElement?.closest("textarea,input,select,[contenteditable]")
      )
        return;
      const key = e.key.toLowerCase();
      const node = dialog.current;
      if (!node) return;
      if (key === "?") show(true);
      if (e.shiftKey) return;
      if (key === "u" || (key === "escape" && full)) back();
      if (key === "i") {
        e.preventDefault();
        node.querySelector("textarea")?.focus({ preventScroll: true });
      }
      const shortcut = node.querySelector<HTMLButtonElement>(`[data-key="${CSS.escape(key)}"]`);
      if (shortcut) {
        e.preventDefault();
        shortcut.click();
      }
      if (tab === 2 && (key === "j" || key === "k")) {
        const files = node.querySelectorAll<HTMLAnchorElement>("nav a");
        const at = typeof target.place?.file === "number" ? target.place.file : 0;
        const next = at && key === "k" ? at - 2 : at;
        if (next >= 0) files[next]?.click();
      }
    }
    window.addEventListener("keydown", shortcutKey);
    return () => window.removeEventListener("keydown", shortcutKey);
  });
  const color =
    card?.state === "delivered"
      ? "green"
      : card?.state === "working"
        ? "blue"
        : card?.state === "failed"
          ? "red"
          : "orange";
  const status = card && (
    <div className={["stuck", "failed"].includes(card.state) ? "surface pad reason" : ""}>
      {card.says}
      {card.next && card.way !== "workflow_missing" && <p>Next · {card.next}</p>}
      {card.note && <p>{card.note}</p>}
    </div>
  );
  const timeline = <Timeline state={state} item={item} />;
  const problem = state.connection.state === "shown" ? state.connection.problem : undefined;
  const decisions = props.rows.filter((row) => row.itemId === itemId);
  const warning = decisions.find((row) => row.warning)?.warning;
  const questions = decisions.flatMap((row) => (row.kind === "question" ? [row.record] : []));
  return (
    <dialog
      ref={dialog}
      className={full ? "ticket full" : "ticket peek"}
      aria-labelledby="ticketTitle"
      closedby={full ? "none" : "any"}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        closeTicket();
      }}
    >
      <div className="reading">
        <div className="stack paper">
          <div className="row crumb">
            {full && <IconButton label="Open navigation" icon="menu" extra="toggle" click={toggle} />}
            <span className="pi">
              <Icon name="cube" />
            </span>
            <span className="muted grow">
              {name} / {card?.ticket ?? historical?.ticket ?? itemId}
            </span>
            {full && fresh && (
              <span className="live">
                <i className="health" />
                Live
              </span>
            )}
            {full ? (
              <button type="button" onClick={back}>
                <Icon name="back" /> Back
              </button>
            ) : (
              <>
                <IconButton label="Open ticket page" icon="expand" click={() => navigate(pageOf(target))} />
                <IconButton label="Close peek" icon="close" click={closeTicket} />
              </>
            )}
          </div>
          <h1 id="ticketTitle" ref={heading} tabIndex={-1}>
            {card?.title || card?.ticket || historical?.title || historical?.ticket || itemId}
          </h1>
          {!fresh && (
            <Notice>
              {problem && PROBLEMS[problem]} Out of date · Last read {age(board.asOf, state.now)}. You can still inspect
              the ticket. Actions are paused.
              <button type="button" onClick={controller.refresh}>
                Refresh
              </button>
            </Notice>
          )}
          {board.closed && <Notice>{board.closed}</Notice>}
          {card ? (
            <div className="row wrap">
              <span className={`pill ${color}`}>
                <i />
                {looks[card.state].word}
              </span>
              <span className="small">Started {clock(card.startedAt)}</span>
              {card.at && <span className="muted">Last step {clock(card.at)}</span>}
              <PullRequest {...card} />
            </div>
          ) : (
            <Notice>
              This item is outside the latest {board.items.length} attempts.{" "}
              {historical && record ? (
                <span>
                  Recorded {record.end ?? historical.status}
                  {Number.isFinite(record.at) && ` · ${utc(record.at)}`}
                </span>
              ) : (
                "Its state is unknown."
              )}
            </Notice>
          )}
          <Results
            {...props}
            allowStart={() => allowStart}
            ticket={card?.ticket}
            requests={{ open, shown: tab === 2 ? request : 0, link }}
          />
          {changed && (
            <div className="warning requestChanged" role="status" ref={notice} tabIndex={-1}>
              {open.length
                ? "The request changed. Read the new request before deciding."
                : board.allApprovals && board.approvals
                  ? "The request no longer waits."
                  : "The request can’t be checked right now."}
            </div>
          )}
          {(!board.approvals || !board.allApprovals) && (
            <Notice>The inbox is incomplete. An approval may be waiting.</Notice>
          )}
          {warning && warning !== card?.says && <Notice>{warning}</Notice>}
          {questions.map((q) => (
            <section className="surface pad stack" key={q.id}>
              <strong>Agent question · Answer in the terminal</strong>
              <bdi>“{q.text}”</bdi>
              {q.options.map((option) => (
                <bdi key={option}>“{option}”</bdi>
              ))}
              <p>Waits until {clock(q.waitUntil)}</p>
            </section>
          ))}
          <div className="ticketgrid">
            <div className="stack">
              {((tab !== 0 && tab !== 2) || (tab === 2 && (card?.state === "stuck" || card?.note))) && status}
              {tab !== undefined && (
                <>
                  <div className="tabs" role="tablist" aria-label="Ticket">
                    {tabs.map((t, i) => (
                      <button
                        type="button"
                        className="plain"
                        id={`tab${t}`}
                        key={t}
                        data-key={t + 1}
                        role="tab"
                        aria-selected={t === tab}
                        tabIndex={t === tab ? 0 : -1}
                        aria-controls="panel"
                        onClick={(e) => {
                          e.currentTarget.focus({ preventScroll: true });
                          if (t !== tab) navigate(address({ name: itemId, tab: t }));
                        }}
                        onKeyDown={(e) => moveTab(e, i, tabs.length)}
                      >
                        {labels[t]}{" "}
                        <span className="shortcut" aria-hidden="true">
                          {t + 1}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div role="tabpanel" className="stack" id="panel" aria-labelledby={`tab${tab}`}>
                    <Suspense fallback={<p role="status">Loading {labels[tab]}…</p>}>
                      {tab === 0 ? (
                        <>
                          {status}
                          {!full && timeline}
                          <Visits state={state} item={item} />
                          <Remarks state={state} />
                        </>
                      ) : tab === 1 ? (
                        <LivePanel live={state.live} />
                      ) : tab === 2 ? (
                        <Changes {...props} {...{ request, open, link, dock }} file={target.place?.file} />
                      ) : (
                        card && (
                          <Metrics
                            controller={page.page === "analytics" && !full ? undefined : controller}
                            state={state}
                            card={card}
                          />
                        )
                      )}
                    </Suspense>
                  </div>
                </>
              )}
            </div>
            {full && timeline}
          </div>
        </div>
      </div>
      <footer ref={attach} className="dock stack">
        {card && <WorkDock {...props} allowStart={allowStart} card={card} />}
      </footer>
      {help && (
        <Dialog title="Ticket shortcuts" close={() => show(false)}>
          <p>1 Activity · 2 Live · 3 Changes · 4 Metrics</p>
          <p>J / K Move between files · A Review approval · S Send back</p>
          <p>I Write an instruction · U Back · Escape Close</p>
        </Dialog>
      )}
    </dialog>
  );
}
