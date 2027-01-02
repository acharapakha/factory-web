import {
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import mark from "/assets/mark-light.svg";
import type { Attempt } from "../../reads.ts";
import type { BoardController, BoardSnapshot, Live } from "../controller.ts";
import { PROBLEMS } from "../parts.tsx";
import { isOld } from "../project-words.ts";
import type { ProjectsStore } from "../projects-store.ts";
import { hashOf } from "../routes.ts";
import { withLiveSignals, withoutSaid } from "../run-state.ts";
import { isLate } from "../silence.ts";
import { age, clock, isFresh } from "../view.ts";
import { LoadingPage, LoadingTab, ticketTabs } from "./Loading.tsx";
import { boardRoute, closeTicket, current, useNavigation } from "./navigation.ts";
import { summary } from "./overview/summary.ts";
import { entries } from "./shell/entries.ts";
import { listen } from "./shell/keys.ts";
import { usePutAway } from "./shell/put-away.ts";
import { options, Scope } from "./shell/Scope.tsx";
import { SignIn, SignOut } from "./shell/Session.tsx";
import { Tools } from "./shell/Tools.tsx";
import { Failed, PageBoundary } from "./ui/Boundary.tsx";
import { Count, countReason } from "./ui/Count.tsx";
import { Dialog, IconButton, Notice } from "./ui/controls.tsx";
import { Icon } from "./ui/Icon.tsx";
import { lazyView } from "./ui/lazy-view.ts";
import { LoadingStatus, Skeleton } from "./ui/Skeleton.tsx";

const overviewView = lazyView(() => import("./overview/Overview.tsx"));
const views = {
  agents: lazyView(() => import("./agents/Agents.tsx")),
  all: lazyView(() => import("./all/AllProjects.tsx")),
  analytics: lazyView(() => import("./analytics/Analytics.tsx")),
  board: lazyView(async () => {
    const board = await import("./board/Board.tsx");
    if (current().page.choices.list === "2") await board.prepareGraph();
    return board;
  }),
  inbox: overviewView,
  overview: overviewView,
  settings: lazyView(() => import("./settings/Factory.tsx")),
};
const ticketView = lazyView(() => import("./ticket/Ticket.tsx"));
const Update = lazy(() => import("./shell/Update.tsx"));

function wantsQueue({ page, target, missing }: ReturnType<typeof current>, connection: BoardSnapshot["connection"]) {
  return (
    page.page === "board" ||
    page.section === "project" ||
    !!target ||
    (page.page === "overview" &&
      !missing &&
      ((connection.state === "loading" && new URLSearchParams(location.search).has("project")) ||
        connection.state === "shown"))
  );
}

export async function prepareView(controller: BoardController) {
  const route = current();
  controller.setItemId(route.target?.name);
  const { connection } = controller.getSnapshot();
  controller.setQueueOpen(wantsQueue(route, connection));
  const { page, target } = route;
  if (connection.state === "shown")
    await Promise.all([views[page.choices.all === "1" ? "all" : page.page]?.prepare(), target && ticketView.prepare()]);
}

/**
 * What the pages show while no answer comes. The last answers stand as they were, and what was never read is on its way.
 * The header says from when they are.
 */
function asRead(state: BoardSnapshot): BoardSnapshot {
  const { queue, numbers } = state;
  return {
    ...state,
    queue: { ...queue, failed: false },
    ...(numbers.state === "unreadable" && { numbers: { state: "loading" } }),
  };
}

function TicketDialog({ full, outline, children }: { full: boolean; outline: ReactNode; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // The board answer replaces this pending child with Ticket, keeping the same focused fallback until both load.
  const [waitingForBoard] = useState(() => new Promise<never>(() => {}));
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (full) el.show();
    else el.showModal();
    (el.querySelector<HTMLElement>(".results:not(:empty)") ?? el.querySelector<HTMLElement>("#ticketTitle"))?.focus({
      preventScroll: true,
    });
    return () => el.close();
  }, [full]);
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
      <LoadingStatus />
      <Suspense fallback={outline}>{children ?? waitingForBoard}</Suspense>
    </dialog>
  );
}

/** The control comes with the next drawing. On a phone the first one can be out of sight. */
function focusSoon(selector: string) {
  requestAnimationFrame(() =>
    [...document.querySelectorAll<HTMLElement>(selector)].find((node) => node.checkVisibility())?.focus(),
  );
}

export function App({ controller, projects }: { controller: BoardController; projects: ProjectsStore }) {
  const given = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const { connection, project, now, itemId, restarting } = given;
  const late = isLate(given.silentSince, now);
  const fresh = connection.state === "shown" && isFresh(connection, now);
  const state = fresh || late ? given : asRead(given);
  const snapshot = useSyncExternalStore(projects.subscribe, projects.getSnapshot);
  const { list, problem } = snapshot;
  const { version } = snapshot;
  const loading =
    connection.state === "loading" ||
    (connection.state === "failed" && !late && ["offline", "no_answer"].includes(connection.problem));
  const allowed =
    connection.state === "shown" || (connection.state === "failed" && connection.problem !== "login_refused");
  const route = useNavigation(controller);
  const { page, full, target, missing, setWish, pending } = route;
  const onBoard = page.page === "board";
  const agents = page.page === "agents";
  const inbox = page.page === "inbox";
  const [collapsed, collapse] = useState(false);
  const [mobile, open] = useState(false);
  const settings = page.page === "settings";
  const wantQueue = wantsQueue(route, connection);
  useLayoutEffect(() => controller.setQueueOpen(wantQueue), [controller, wantQueue]);
  const previous = page.section === "project" ? snapshot.settings?.previous : undefined;
  const choices = options(list, page.page, previous);
  // Without a first project each read of the board is refused, which takes the list away until it is read again. The
  // form for the project stays meanwhile, with what is typed in it.
  const [firstRun, keepFirstRun] = useState(false);
  const noProject = list?.state === "listed" && !choices.length;
  if (list && firstRun !== noProject) keepFirstRun(noProject);
  // Keep the result through the first board answer, only for this visit to the page.
  const [settingUp, keepSetup] = useState<typeof page>();
  useEffect(() => {
    if (snapshot.adding.state === "none" || !allowed || settings) keepSetup(undefined);
    else if (list && !choices.length) keepSetup(page);
  }, [snapshot.adding.state, list, choices.length, allowed, settings, page]);
  useEffect(() => (allowed ? listen() : undefined), [allowed]);
  const main = useRef<HTMLElement>(null);
  const title = missing ? "Page unavailable" : page.page.charAt(0).toUpperCase() + page.page.slice(1);
  useLayoutEffect(() => {
    // The factory list can be read while the project's first board is on its way.
    projects.run(
      allowed || connection.state === "loading" ? "page" : connection.state === "failed" ? "refused" : "off",
      connection.state === "loading",
    );
    if (!allowed) open(false);
  }, [projects, allowed, connection.state]);
  // Each view asks only while it is open. What it read stays for the next visit, and goes with the login.
  const { kept } = projects;
  const shown = connection.state === "shown";
  // Settings stays open while everything is read afresh after a refusal, so what is typed there isn't lost.
  const [begun, begin] = useState(false);
  if (connection.state !== "loading" && begun !== (connection.state !== "signed_out")) begin(!begun);
  const [activity] = useState(() => new Map<string, Live>());
  useLayoutEffect(() => {
    if (!shown) activity.clear();
  }, [shown, activity]);
  useEffect(() => {
    const phone = matchMedia("(max-width:760px)");
    function resize() {
      if (!phone.matches) open(false);
    }
    phone.addEventListener("change", resize);

    return () => {
      phone.removeEventListener("change", resize);
    };
  }, []);
  const [putAway, setPutAway] = usePutAway(version);
  /** The notice was asked for again, so the keyboard goes there as soon as it is loaded. */
  const wanted = useRef(false);
  const rawBoard = connection.state === "shown" ? connection.board : undefined;
  const freshLive =
    fresh && state.live.state === "read" && !state.live.old
      ? ({ state: "read", old: false, activity: withoutSaid(state.live.activity) } as const)
      : undefined;
  useLayoutEffect(() => {
    if (freshLive) activity.set(freshLive.activity.runId, freshLive);
  }, [activity, freshLive]);
  const liveSignals = freshLive ? new Map([...activity, [freshLive.activity.runId, freshLive]]) : activity;
  const board = rawBoard && fresh ? withLiveSignals(rawBoard, liveSignals) : rawBoard;
  // Opening the full ticket closes Analytics. Keep just this attempt for the ticket and the browser title.
  const [opened, keep] = useState<Attempt>();
  const fromList = board && target && page.page === "analytics";
  const found =
    fromList && state.numbers.state === "read"
      ? state.numbers.numbers.attempts.find((a) => a.itemId === itemId)
      : undefined;
  const historical = found ?? (fromList && opened?.itemId === itemId ? opened : undefined);
  if (opened !== historical) keep(historical);
  const ticket =
    target && (board?.items.find((row) => row.status.itemId === itemId)?.ticket.key ?? historical?.ticket ?? "Ticket");
  const current =
    board?.projectId ??
    new URLSearchParams(location.search).get("project") ??
    previous?.projectId ??
    (list?.state === "listed" ? list.defaultProjectId : undefined) ??
    "";
  const known = choices.find((p) => p.id === current)?.name ?? project?.name;
  // The ID stands for the name only once the list can't give one.
  const naming = !known && !list && !problem;
  const name = known ?? (naming ? "Project" : current || "Choose project");
  const pageTitle = settings && page.section === "project" ? name : title;
  useEffect(() => {
    document.title = allowed || loading ? `${ticket ?? pageTitle} · Factory` : "Factory";
  }, [allowed, loading, pageTitle, ticket]);
  if (connection.state === "signed_out") {
    if (mobile) open(false);
    return <SignIn controller={controller} ended={!!connection.ended} />;
  }
  const data = board && summary(board, now, fresh, page.choices.oldest === "1");

  const first = !missing && !settings && (settingUp === page || (firstRun && (!!list || !board)));
  const global = settings || first;
  const selected = full || missing || first ? undefined : page.page;
  const all = !global && page.choices.all === "1";
  const scope = all ? "?all=1" : "";
  const menu = <IconButton label="Open navigation" icon="menu" extra="toggle" click={toggle} />;
  const outline = <LoadingPage page={page} />;
  const Heading = full ? "h1" : "h2";
  // A full ticket stands in the place of the page, unless its project can't be shown.
  const inTicket = full && (loading || !!board);
  const notable = restarting || (version && !["current", "updating"].includes(version.state));
  const notice = notable && !(putAway && !restarting) && (
    <Suspense>
      <Update
        {...{ projects, snapshot, now, restarting, current, wanted }}
        compact={allowed && !inTicket && onBoard && !global && !all && !missing && page.choices.list !== "2"}
        away={() => {
          setPutAway(true);
          focusSoon("aside .updateAway, .toggle");
        }}
      />
    </Suspense>
  );
  if (connection.state === "failed" && connection.problem === "login_refused") {
    // Until the next answer nobody knows whether a scheduled update has begun.
    const asking = snapshot.updating !== undefined && snapshot.versionUnread && !isLate(snapshot.updating, now);
    return (
      <main className="alone">
        {restarting ? notice : asking ? <Skeleton shape="bars" /> : <Notice>{PROBLEMS.login_refused}</Notice>}
        <SignOut controller={controller} />
      </main>
    );
  }
  const ticketOutline = target && (
    <div className="stack openingTicket">
      {full && notice}
      <div className="row">
        {full && menu}
        <Heading className="grow" id="ticketTitle" tabIndex={-1}>
          {ticket}
        </Heading>
        {!full && <IconButton command="back" label="Close" icon="close" click={closeTicket} />}
      </div>
      <Skeleton shape="bars" count={4} />
      <div className="tabs wrap" role="tablist" aria-label="Ticket">
        {ticketTabs.slice(0, 4).map((label, tab) => (
          <button type="button" className="plain" key={label} role="tab" aria-selected={target.tab === tab} disabled>
            {label}
          </button>
        ))}
      </div>
      <LoadingTab tab={target.tab} />
    </div>
  );
  const rail = (
    <>
      <nav aria-label="Main" onClickCapture={() => open(false)}>
        {entries(missing || first ? undefined : page.page, full, scope).map((e) => (
          <a
            key={e.page}
            href={e.href}
            onClickCapture={e.page === "overview" ? () => keepSetup(undefined) : undefined}
            className={e.marked ? "nav selected" : "nav"}
            aria-current={e.marked ? "page" : undefined}
            aria-description={e.page === "inbox" && !all && data ? countReason(data.total) : undefined}
          >
            <Icon name={e.page} size={17} />
            {e.label}
            {e.page === "inbox" && !all && data && data.total !== "0" && (
              <span className={fresh ? "badge" : "badge old"}>
                <Count inline="link" value={data.total} />
              </span>
            )}
          </a>
        ))}
      </nav>
      {board && !fresh && <p className="small asOf">As of {clock(board.asOf)}</p>}
      <div className="group">Projects</div>
      <div className="projects">
        {choices.map((p) => (
          <a
            key={p.id}
            onClick={() => open(false)}
            href={
              p.checking
                ? current === p.id
                  ? "#settings/project"
                  : p.href
                : current === p.id
                  ? hashOf(boardRoute)
                  : p.board
            }
            className="nav"
          >
            <span className="pi">
              <Icon name="cube" />
            </span>
            {p.name}
          </a>
        ))}
        {(!list && isLate(snapshot.silentSince, now)) || list?.state === "not_for_login" ? (
          <p>Project list unavailable</p>
        ) : isOld(snapshot, now) && snapshot.at && (fresh || !board) ? (
          <p className="small asOf">As of {clock(snapshot.at)}</p>
        ) : (
          !choices.length &&
          (list ? (
            <p>No projects available</p>
          ) : (
            <span className="nav">
              <Skeleton />
            </span>
          ))
        )}
      </div>
      <span className="grow spacer" />
      <div
        className="bottom"
        onClickCapture={(e) => {
          if (e.target instanceof Element && e.target.closest("a")) open(false);
        }}
      >
        {notable && putAway && !restarting && (
          <button
            type="button"
            className="nav updateAway"
            onClick={() => {
              open(false);
              wanted.current = true;
              setPutAway(false);
            }}
          >
            <Icon name="time" size={17} />
            {version?.state === "available" ? "Update available" : "Factory update"}
          </button>
        )}
        <a
          href="#settings"
          className={selected === "settings" ? "nav selected" : "nav"}
          aria-current={selected === "settings" ? "page" : undefined}
        >
          <Icon name="settings" size={17} />
          Settings
        </a>
        {allowed && <SignOut controller={controller} />}
      </div>
    </>
  );
  function toggle() {
    if (matchMedia("(max-width:760px)").matches) open(true);
    else {
      collapse(!collapsed);
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLButtonElement>(collapsed ? "aside button" : ".toggle:not([hidden] .toggle)")
          ?.focus(),
      );
    }
  }
  const unavailable = (
    <div className="workspace">
      <header>
        {menu}
        <h1 tabIndex={-1}>{ticket ?? title}</h1>
      </header>
      <main ref={main} tabIndex={-1}>
        <Failed />
      </main>
    </div>
  );
  return (
    <div className={collapsed ? "collapsed" : ""}>
      <LoadingStatus />
      <button
        type="button"
        className="skiplink button"
        onClick={() => (document.querySelector<HTMLElement>(".ticket h1") ?? main.current)?.focus()}
      >
        Skip to content
      </button>
      <aside>
        <div className="brand">
          <img src={mark} alt="" />
          Factory
          <span className="grow" />
          <IconButton label="Collapse sidebar" icon="panel" click={toggle} />
        </div>
        {rail}
      </aside>
      <PageBoundary address={location.hash} fallback={unavailable}>
        <div className="workspace" hidden={inTicket}>
          <header>
            <div className="row heading">
              {menu}
              <h1 tabIndex={-1}>{pageTitle}</h1>
              {!global &&
                (!all && (naming || (loading && !current)) ? (
                  <span className="muted single">
                    <Skeleton />
                  </span>
                ) : (
                  <Scope key={scope} choices={choices} name={name} current={current} page={page.page} all={all} />
                ))}
            </div>
            <span className="grow" />
            <Tools
              key={JSON.stringify([current, location.hash])}
              state={state}
              name={title}
              setWish={setWish}
              onBoard={onBoard}
            />
            {!global && !loading && (!all || (board && !fresh)) && (
              <span className="live" role="status" title={board ? `Updated ${age(board.asOf, now)}` : undefined}>
                <i className={fresh ? "health" : "health warn"} />
                {fresh
                  ? "Live"
                  : board
                    ? `As of ${clock(board.asOf)}`
                    : connection.problem === "no_project"
                      ? "No project"
                      : "Offline"}
              </span>
            )}
          </header>
          <main
            id="content"
            ref={main}
            tabIndex={-1}
            className={board && !fresh && !all && !global ? "old" : undefined}
          >
            {!inTicket && notice}
            {(begun || connection.state !== "loading") && global && (
              <Suspense fallback={outline}>
                <views.settings.Component
                  {...{ projects, snapshot, state, first, controller, choices, current, kept }}
                  section={page.section}
                />
              </Suspense>
            )}
            {!global && !(late && connection.state === "loading") && (late || (!all && !board && !loading)) && (
              <Notice>
                {"problem" in connection && connection.problem && PROBLEMS[connection.problem]}{" "}
                <button type="button" onClick={controller.refresh}>
                  Refresh
                </button>
              </Notice>
            )}
            {!global && !all && board?.closed && <Notice>{board.closed}</Notice>}
            {!global && !all && page.page === "overview" && board?.older && (
              <p>Only {board.items.length} attempts are shown. Today’s results may be incomplete.</p>
            )}
            {missing ? (
              <Notice>Check the address or open Overview.</Notice>
            ) : loading ? (
              !(begun && global) && outline
            ) : all ? (
              <Suspense fallback={outline}>
                <views.all.Component {...{ controller, state, current, choices, snapshot, page, kept }} />
              </Suspense>
            ) : page.page === "analytics" && !global && board ? (
              <Suspense fallback={outline}>
                {!full && <views.analytics.Component {...{ page, controller, state, fresh }} />}
              </Suspense>
            ) : agents && !global && board && data ? (
              <Suspense fallback={outline}>
                <views.agents.Component
                  key={board.projectId}
                  {...{ board, data, state, controller, name, snapshot, activity }}
                  covered={!!target}
                />
              </Suspense>
            ) : onBoard && !global && board && data ? (
              <Suspense fallback={outline}>
                <views.board.Component
                  key={board.projectId}
                  {...{ board, data, controller, state }}
                  paused={version?.state === "waiting" || version?.state === "due"}
                  pending={target ? undefined : pending}
                  base={page}
                />
              </Suspense>
            ) : (
              !full &&
              !global &&
              board &&
              data && (
                <Suspense fallback={outline}>
                  <views.overview.Component
                    key={title}
                    {...{ data, inbox, controller, board }}
                    paused={version?.state === "waiting" || version?.state === "due"}
                    state={{ ...state, numbers: given.numbers }}
                    base={page}
                  />
                </Suspense>
              )
            )}
          </main>
        </div>
        {target && (loading || (board && data && itemId)) && (
          <PageBoundary
            address={location.hash}
            fallback={
              full ? (
                <div className="workspace">
                  <header>
                    {menu}
                    <h1>{ticket}</h1>
                  </header>
                  <Failed>
                    <button type="button" onClick={closeTicket}>
                      Back
                    </button>
                  </Failed>
                </div>
              ) : (
                <Dialog title={ticket ?? "Ticket"} close={closeTicket}>
                  <Failed />
                </Dialog>
              )
            }
          >
            <TicketDialog full={full} outline={ticketOutline}>
              {board && data && itemId ? (
                <ticketView.Component
                  rows={data.rows}
                  inbox={data}
                  key={JSON.stringify([current, itemId])}
                  pending={pending}
                  setWish={setWish}
                  {...{
                    itemId,
                    board,
                    controller,
                    state,
                    page,
                    full,
                    target,
                    name,
                    fresh,
                    toggle,
                    historical,
                    notice,
                    late,
                  }}
                />
              ) : null}
            </TicketDialog>
          </PageBoundary>
        )}
      </PageBoundary>
      {mobile && (
        <Dialog title="Navigation" mobile close={() => open(false)}>
          {rail}
        </Dialog>
      )}
    </div>
  );
}
