import { lazy, type ReactNode, Suspense, useLayoutEffect, useRef, useState } from "react";
import type { Attempt, Board } from "../../../reads.ts";
import type { Decisions } from "../../decisions.ts";
import { endWord } from "../../numbers.ts";
import { PROBLEMS, PullRequest, TrackerLink } from "../../parts.tsx";
import { recordedEnd } from "../../periods.ts";
import { actionKey } from "../../presses.ts";
import { trackerUrl } from "../../queue-rules.ts";
import { hashOf, type Tab } from "../../routes.ts";
import { WORKING } from "../../run-state.ts";
import { byNewestStart, clock, itemOf, unknownTrackerState } from "../../view.ts";
import { trackerOf } from "../board/model.ts";
import { LoadingTab, ticketTabs as labels } from "../Loading.tsx";
import { closeTicket, type ListRoute, navigate, pageOf, type Target } from "../navigation.ts";
import { caughtUp, type Need, nextNeed, type Summary } from "../overview/summary.ts";
import { Tools } from "../shell/Tools.tsx";
import { canRestart, type Wish } from "../shell/ticket-commands.ts";
import { PageBoundary } from "../ui/Boundary.tsx";
import { IconButton, moveTab, Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Results } from "../ui/Results.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import { Timeline } from "./Activity.tsx";
import { AgentWorkStatus } from "./AgentWork.tsx";
import { type Controls, Remarks, TakeOver, WorkDock } from "./Dock.tsx";
import { Question } from "./Question.tsx";
import { RunTools } from "./RunTools.tsx";
import "./ticket.css";

const Handoff = lazy(() => import("./Handoff.tsx"));
const Live = lazy(() => import("./Live.tsx"));
const TicketSteps = lazy(async () => ({ default: (await import("../overview/Manual.tsx")).TicketSteps }));
const Research = lazy(() => import("./Research.tsx"));
const Changes = lazy(() => import("./Changes.tsx"));
const Metrics = lazy(() => import("./Metrics.tsx"));
const Chat = lazy(() => import("./Chat.tsx"));
interface Props extends Controls {
  setWish: (wish?: Wish) => void;
  board: Board;
  historical: Attempt | undefined;
  rows: Decisions["rows"];
  inbox: Summary;
  page: ListRoute;
  target: Target;
  full: boolean;
  name: string;
  toggle: () => void;
  /** What stands above a full ticket. */
  notice: ReactNode;
  /** The factory has been away for longer than an update takes. */
  late: boolean;
}

export default function Ticket(props: Props) {
  const { board, state, page, target, full, name, toggle, controller, fresh, itemId, inbox } = props;
  const item = itemOf(board, itemId, inbox.now);
  const { card, open } = item;
  function agentControls(runId: string, name: string, phase: string) {
    const { live } = state;
    const current = live.state === "read" && live.activity.runId === runId ? live.activity : undefined;
    if (!board.runTools) return;
    const runPhase = phase === "idle" ? phase : (current?.phase ?? phase);
    const reason = !fresh
      ? "Wait for a fresh board."
      : runPhase === "idle"
        ? "The agent is between turns."
        : !WORKING.includes(runPhase)
          ? "The agent is unavailable in this run phase."
          : undefined;
    const role = live.state === "read" && !live.old && current?.role;
    return (
      <RunTools
        label={role ? `${name} · ${role}` : name}
        controller={controller}
        itemId={itemId}
        runId={runId}
        asOf={board.asOf}
        fresh={fresh}
        reason={reason}
        betweenTurns={runPhase === "idle"}
      />
    );
  }
  const attempts = card
    ? board.items
        .filter((row) => row.ticket.key === card.ticket && row.status.itemId !== itemId)
        .toSorted(byNewestStart)
    : [];
  const statusOfItem = board.items.find((row) => row.status.itemId === itemId)?.status;
  const research = statusOfItem?.workTypeId === "research" || statusOfItem?.stage?.stageId === "brief";
  const { historical } = props;
  const url = trackerUrl(trackerOf(board, state.queue), card?.ticket ?? historical?.ticket);
  const record = historical && recordedEnd(historical);
  const takeover = state.sent[actionKey({ kind: "take_over", itemId })]?.outcome;
  const taken =
    statusOfItem?.status === "taken_over" ||
    record?.end === "taken_over" ||
    (takeover !== "sending" && takeover?.state === "done");
  const onBoard = page.page === "board";
  const allowStart = !card || canRestart(state, card, onBoard, fresh);
  const heading = useRef<HTMLHeadingElement>(null);
  const [dock, attach] = useState<HTMLElement | null>(null);
  // Keep the timestamp's space when an offline ticket receives its first live answer.
  const [openedFromSnapshot] = useState(state.connection.state === "shown" && state.connection.restored);

  const tabs: Tab[] = [];
  if (card || (state.checkpoints.state === "read" && state.checkpoints.visits.length)) tabs.push(0);
  // From the start of a run to its end, so that no answer moves the tabs beside it.
  if (state.live.state !== "none") tabs.push(1);
  // A reason being written keeps its place when the request goes or the inbox can't be read.
  const [writing, hold] = useState(false);
  if (open.length || writing) tabs.push(2);
  if (card && (card.at || (state.usage.state === "read" && state.usage.usage.quantitiesByUnit.length))) tabs.push(3);
  if (card && board.operations?.includes("GetTicketChat") && board.operations.includes("AskTicket")) tabs.push(4);
  const tab = tabs.includes(target.tab) ? target.tab : tabs[0];
  const request = target.place?.request ?? 1;
  function address(t: Target) {
    return full ? pageOf(t) : hashOf({ ...page, peek: t });
  }
  const link = (request: number, file: number | "decide") =>
    address({ name: itemId, tab: 2, place: { request, file } });
  // A decided row leaves the board. The inbox as it stood with it says what followed.
  const orders = useRef(new Map<string, readonly Need[]>());
  useLayoutEffect(() => {
    for (const { item, decides } of inbox.needs)
      if (item === itemId && decides) orders.current.set(decides, inbox.needs);
  }, [inbox, itemId]);
  function onward(decided: string, taken: ReadonlySet<string>) {
    const next = nextNeed(inbox, decided, taken, orders.current.get(decided));
    if (!next?.item) return caughtUp(inbox, taken) ? "caught_up" : undefined;
    const { item: name, request } = next;
    if (!request) return { href: address({ name, tab: 0 }) };
    return { href: address({ name, tab: 2, ...(request > 1 && { place: { request, file: "decide" } }) }) };
  }
  function back() {
    if (full && history.state?.back) history.go(-history.state.back);
    else closeTicket();
  }
  const requests = open.map((a) => `${a.approvalId} ${a.scopeDigest}`).join(",");
  const [previous, remember] = useState(requests);
  const [before, keep] = useState<readonly string[]>([]);
  if (previous !== requests) {
    remember(requests);
    if (previous) keep(previous.split(","));
  }
  // The results above tell what became of the owner's own answer, and of its request while the answer is under way.
  // Only a refused one leaves something to warn about.
  const settled = new Set(
    Object.values(state.sent).flatMap(({ action, outcome }) =>
      "approvalId" in action && (outcome === "sending" || outcome.state !== "refused")
        ? [`${action.approvalId} ${action.digest}`]
        : [],
    ),
  );
  const present = requests ? requests.split(",") : [];
  const changed =
    before.some((each) => !present.includes(each) && !settled.has(each)) ||
    (before.length > 0 && present.some((each) => !before.includes(each)));
  const notice = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each replacement needs attention
  useLayoutEffect(() => {
    if (changed && !document.activeElement?.closest(".results,textarea,dialog.modal"))
      notice.current?.focus({ preventScroll: true });
  }, [changed, requests]);
  useLayoutEffect(() => {
    const dialog = heading.current?.closest("dialog");
    if (document.activeElement?.matches('.ticket [role="tab"][aria-selected="false"]'))
      dialog?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    if (document.activeElement === document.body || document.activeElement === dialog) {
      (dialog?.querySelector<HTMLElement>(".results:not(:empty)") ?? heading.current)?.focus({
        preventScroll: true,
      });
    }
  });
  const status = card && (
    <div className={["stuck", "failed"].includes(card.state) ? "surface pad reason" : ""}>
      {card.retryBackoff ? <p>The factory tried several times. Latest reason · {card.says}</p> : card.says}
      {/* An old answer must not say that nobody is needed. What a resume loses stays. */}
      {card.next &&
        (fresh || card.way === "resume" || openedFromSnapshot) &&
        !card.direction &&
        card.way !== "workflow_missing" && (
          <p className={!fresh && card.way !== "resume" ? "waitingForLive" : undefined}>Next · {card.next}</p>
        )}
      {card.note && <p>{card.note}</p>}
    </div>
  );
  const timeline = <Timeline state={state} item={item} />;
  const problem = state.connection.state === "shown" ? state.connection.problem : undefined;
  const decisions = props.rows.filter((row) => row.itemId === itemId);
  const warning = decisions.find((row) => row.warning)?.warning;
  const questions = decisions.flatMap((row) => (row.kind === "question" ? [row.record] : []));
  return (
    <>
      <div className="reading">
        <div className={fresh ? "stack paper" : "stack paper old"}>
          {full && props.notice}
          <div className="row crumb">
            {full && <IconButton label="Open navigation" icon="menu" extra="toggle" click={toggle} />}
            <span className="pi">
              <Icon name="cube" />
            </span>
            <span className="muted grow">
              {name} / <bdi>{card?.ticket ?? historical?.ticket ?? itemId}</bdi>
            </span>
            <Tools
              key={location.hash}
              state={state}
              name="Ticket"
              ticket={card?.ticket ?? historical?.ticket ?? itemId}
              setWish={(wish) => {
                if (tab === 4 && wish?.action.kind === "instruct") navigate(address({ name: itemId, tab: 0 }));
                props.setWish(wish);
              }}
              onBoard={onBoard}
            />
            {full && (fresh || openedFromSnapshot) && (
              <span className={fresh ? "live" : "live waitingForLive"}>
                <i className="health" />
                Live
              </span>
            )}
            {full ? (
              <button type="button" aria-label="Back" data-command="back" onClick={back}>
                <Icon name="back" /> <span>Back</span>
              </button>
            ) : (
              <>
                <IconButton label="Open ticket page" icon="expand" click={() => navigate(pageOf(target))} />
                <IconButton command="back" label="Close peek" icon="close" click={closeTicket} />
              </>
            )}
          </div>
          <h1 id="ticketTitle" ref={heading} tabIndex={-1}>
            {card?.title || card?.ticket || historical?.title || historical?.ticket || itemId}
          </h1>
          {(!fresh || openedFromSnapshot) && (
            <p className="small">
              As of {clock(board.asOf)}.{!fresh && " Actions wait for a new answer."}
            </p>
          )}
          {props.late && (
            <Notice>
              {problem && PROBLEMS[problem]}
              <button type="button" onClick={controller.refresh}>
                Refresh
              </button>
            </Notice>
          )}
          {board.closed && <Notice>{board.closed}</Notice>}
          {(card?.state === "taken_over" || record?.end === "taken_over") && <Notice>{unknownTrackerState}</Notice>}
          {card ? (
            <div className="row wrap">
              <span className={`pill ${card.presentation.tone}`}>
                <i />
                {card.presentation.word}
              </span>
              <span className="small">Started {clock(card.startedAt)}</span>
              {card.at && (
                <span className="muted">
                  {card.state === "taken_over" ? "Taken over" : "Last step"} {clock(card.at)}
                </span>
              )}
              <PullRequest {...card} />
              {url && <TrackerLink url={url} />}
            </div>
          ) : (
            <Notice>
              This item is not among the {board.items.length} attempts that the board shows.{" "}
              {historical && record ? (
                <span>
                  Recorded {endWord(record.end ?? historical.status)}
                  {Number.isFinite(record.at) && ` · ${clock(new Date(record.at).toISOString())}`}
                </span>
              ) : (
                "Its state is unknown."
              )}
              {url && <TrackerLink url={url} />}
            </Notice>
          )}
          {status}
          {taken && (
            <Suspense fallback={<Notice>Waiting for handoff details…</Notice>}>
              <Handoff
                {...props}
                at={statusOfItem?.status === "taken_over" ? statusOfItem.lastTransitionAt : undefined}
              />
            </Suspense>
          )}
          {card?.agentWork && <AgentWorkStatus work={card.agentWork} told={card} controls={agentControls} />}
          <Results
            {...props}
            allowStart={() => allowStart}
            ticket={card?.ticket}
            requests={{ open, shown: tab === 2 ? request : 0, link }}
            onward={onward}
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
          {card?.state !== "taken_over" &&
            statusOfItem?.tasks.variant === "known" &&
            statusOfItem.tasks.items.some((task) => task.state === "waiting_human_step") && (
              <Suspense fallback={<Skeleton shape="panel" />}>
                <TicketSteps {...props} />
              </Suspense>
            )}
          {research && (
            <Suspense fallback={<Skeleton shape="panel" />}>
              <Research {...props} status={statusOfItem} />
            </Suspense>
          )}
          {questions.map((q) => (
            <Question {...props} key={q.id} question={q} />
          ))}
          <div className="ticketgrid">
            <div className="stack">
              {tab !== undefined && (
                <>
                  <div className="tabs" role="tablist" aria-label="Ticket">
                    {tabs.map((t, i) => (
                      <button
                        type="button"
                        className="plain"
                        id={`tab${t}`}
                        key={t}
                        data-command={`tab-${labels[t]?.toLowerCase()}`}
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
                    <PageBoundary address={String(tab)}>
                      <Suspense fallback={<LoadingTab tab={tab} />}>
                        {tab === 0 ? (
                          <>
                            {timeline}
                            <Remarks state={state} />
                            {attempts.length > 0 && (
                              <details className="surface pad small">
                                <summary>Other attempts · {attempts.length}</summary>
                                <ul>
                                  {attempts.map(({ status, startedAt }) => (
                                    <li key={status.itemId}>
                                      <a className="link" href={address({ name: status.itemId, tab: 0 })}>
                                        {clock(startedAt)} · {status.itemId}
                                      </a>
                                    </li>
                                  ))}
                                </ul>
                              </details>
                            )}
                          </>
                        ) : tab === 1 ? (
                          <Live live={state.live} controller={controller} />
                        ) : tab === 4 ? (
                          <Chat {...props} />
                        ) : tab === 2 ? (
                          <Changes {...props} {...{ request, open, link, dock, hold }} file={target.place?.file} />
                        ) : (
                          card && <Metrics controller={controller} state={state} card={card} />
                        )}
                      </Suspense>
                    </PageBoundary>
                  </div>
                </>
              )}
            </div>
            {full && tab !== 0 && timeline}
          </div>
          {(statusOfItem || historical) && (
            <TakeOver
              {...props}
              key={itemId}
              ticket={card?.ticket ?? historical?.ticket ?? itemId}
              status={statusOfItem?.status ?? historical?.status ?? "unknown"}
            />
          )}
        </div>
      </div>
      <footer ref={attach} className="dock stack">
        {card && <WorkDock {...props} chat={tab === 4} allowStart={allowStart} card={card} />}
      </footer>
    </>
  );
}
