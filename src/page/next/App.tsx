import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Attempt } from "../../reads.ts";
import type { BoardController } from "../controller.ts";
import { PROBLEMS } from "../parts.tsx";
import { isOld } from "../project-words.ts";
import type { ProjectsStore } from "../projects-store.ts";
import { hashOf } from "../routes.ts";
import { age, isFresh } from "../view.ts";
import { boardRoute, closeTicket, inboxRoute, overview, useNavigation } from "./navigation.ts";
import Overview from "./overview/Overview.tsx";
import { summary } from "./overview/summary.ts";
import { listen } from "./shell/keys.ts";
import { options, Scope } from "./shell/Scope.tsx";
import { SignOut } from "./shell/Session.tsx";
import { Tools } from "./shell/Tools.tsx";
import { Failed, PageBoundary } from "./ui/Boundary.tsx";
import { Dialog, IconButton, Notice } from "./ui/controls.tsx";
import { Icon } from "./ui/Icon.tsx";
import mark from "./ui/mark.svg";

const AllProjects = lazy(() => import("./all/AllProjects.tsx"));
const Analytics = lazy(() => import("./analytics/Analytics.tsx"));
const Agents = lazy(() => import("./agents/Agents.tsx"));
const BoardPage = lazy(() => import("./board/Board.tsx"));
const Factory = lazy(() => import("./settings/Factory.tsx"));
const SignIn = lazy(() => import("./shell/SignIn.tsx"));
const Ticket = lazy(() => import("./ticket/Ticket.tsx"));

export function App({ controller, projects }: { controller: BoardController; projects: ProjectsStore }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const { connection, project, now, itemId } = state;
  const snapshot = useSyncExternalStore(projects.subscribe, projects.getSnapshot);
  const { list, problem } = snapshot;
  const allowed =
    connection.state === "shown" || (connection.state === "failed" && connection.problem !== "login_refused");
  const { page, full, target, missing } = useNavigation(controller);
  const onBoard = page.page === "board";
  const agents = page.page === "agents";
  const inbox = page.page === "inbox";
  const [collapsed, collapse] = useState(false);
  const [mobile, open] = useState(false);
  const settings = page.page === "settings";
  const system = page.page === "system";
  useEffect(() => controller.setQueueOpen(onBoard || system), [controller, onBoard, system]);
  const choices = options(list, page.page);
  // Keep the result through the first board answer, only for this visit to the page.
  const [settingUp, keepSetup] = useState<typeof page>();
  useEffect(() => {
    if (snapshot.adding.state === "none" || !allowed || settings || system) keepSetup(undefined);
    else if (!choices.length) keepSetup(page);
  }, [snapshot.adding.state, choices.length, allowed, settings, system, page]);
  useEffect(() => (allowed ? listen() : undefined), [allowed]);
  const main = useRef<HTMLElement>(null);
  const title = missing ? "Page unavailable" : page.page.charAt(0).toUpperCase() + page.page.slice(1);
  useEffect(() => {
    projects.run(allowed ? "page" : "off");
    if (!allowed) open(false);
  }, [projects, allowed]);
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
  const board = connection.state === "shown" ? connection.board : undefined;
  // Opening the full ticket closes Analytics. Keep just this attempt for the ticket and the browser title.
  const [kept, keep] = useState<Attempt>();
  const fromList = board && target && page.page === "analytics";
  const found =
    fromList && state.numbers.state === "read"
      ? state.numbers.numbers.attempts.find((a) => a.itemId === itemId)
      : undefined;
  const historical = found ?? (fromList && kept?.itemId === itemId ? kept : undefined);
  if (kept !== historical) keep(historical);
  const ticket =
    target &&
    (board?.items.find((row) => row.status.itemId === itemId)?.ticket.key ?? historical?.ticket ?? target.name);
  useEffect(() => {
    document.title = allowed ? `${ticket ?? title} · Factory` : "Factory";
  }, [allowed, title, ticket]);
  if (connection.state === "loading")
    return (
      <main className="alone" role="status">
        Asking the factory…
      </main>
    );
  if (connection.state === "signed_out")
    return (
      <PageBoundary address="sign-in">
        <Suspense>
          <SignIn controller={controller} ended={!!connection.ended} />
        </Suspense>
      </PageBoundary>
    );
  if (connection.state === "failed" && connection.problem === "login_refused")
    return (
      <main className="alone">
        <Notice>{PROBLEMS.login_refused}</Notice>
        <SignOut controller={controller} />
      </main>
    );

  const fresh = connection.state === "shown" && isFresh(connection, now);
  const data = board && summary(board, now, fresh, page.choices.oldest === "1");
  const current = board?.projectId ?? new URLSearchParams(location.search).get("project") ?? "";
  const name = choices.find((p) => p.id === current)?.name ?? project?.name ?? (current || "Choose project");

  const first = !missing && !settings && !system && list?.state === "listed" && (!choices.length || settingUp === page);
  const global = settings || system || first;
  const selected = full || missing || first ? undefined : page.page;
  const all = !global && page.choices.all === "1";
  const scope = all ? "?all=1" : "";
  const rail = (
    <>
      <nav aria-label="Main" onClickCapture={() => open(false)}>
        <a
          href={hashOf(overview) + scope}
          onClickCapture={() => keepSetup(undefined)}
          className={selected === "overview" ? "nav selected" : "nav"}
          aria-current={selected === "overview" ? "page" : undefined}
        >
          <Icon name="overview" size={17} />
          Overview
        </a>
        <a
          href={hashOf(inboxRoute) + scope}
          className={selected === "inbox" ? "nav selected" : "nav"}
          aria-current={selected === "inbox" ? "page" : undefined}
        >
          <Icon name="inbox" size={17} />
          Inbox{!all && data && data.total !== "0" && <span className="badge">{data.total}</span>}
        </a>
        <a
          href={`#agents${scope}`}
          className={selected === "agents" ? "nav selected" : "nav"}
          aria-current={selected === "agents" ? "page" : undefined}
        >
          <Icon name="agents" size={17} />
          Agents
        </a>
        <a
          href="#analytics?range=7&interval=day"
          className={selected === "analytics" ? "nav selected" : "nav"}
          aria-current={selected === "analytics" ? "page" : undefined}
        >
          <Icon name="analytics" size={17} />
          Analytics
        </a>
      </nav>
      <div className="group">Projects</div>
      <div className="projects">
        {choices.map((p) => (
          <a
            key={p.id}
            onClick={() => open(false)}
            href={current === p.id ? hashOf(boardRoute) : p.board}
            className={selected === "board" && current === p.id ? "nav selected" : "nav"}
            aria-current={selected === "board" && current === p.id ? "page" : undefined}
          >
            <span className="pi">
              <Icon name="cube" />
            </span>
            {p.name}
          </a>
        ))}
        {(!list && problem) || list?.state === "not_for_login" ? (
          <p>Project list unavailable</p>
        ) : isOld(snapshot, now) ? (
          <p>Project list out of date</p>
        ) : (
          !choices.length && <p>{list ? "No projects available" : "Loading projects…"}</p>
        )}
      </div>
      <span className="grow spacer" />
      <div
        className="bottom"
        onClickCapture={(e) => {
          if (e.target instanceof Element && e.target.closest("a")) open(false);
        }}
      >
        <a
          href="#system"
          className={selected === "system" ? "nav selected" : "nav"}
          aria-current={selected === "system" ? "page" : undefined}
        >
          <Icon name="time" size={17} />
          System
        </a>
        <a
          href="#settings"
          className={selected === "settings" ? "nav selected" : "nav"}
          aria-current={selected === "settings" ? "page" : undefined}
        >
          <Icon name="settings" size={17} />
          Settings
        </a>
        <SignOut controller={controller} />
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
  const menu = <IconButton label="Open navigation" icon="menu" extra="toggle" click={toggle} />;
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
        <div className="workspace" hidden={full && !!board}>
          <header>
            <div className="row heading">
              {menu}
              <h1 tabIndex={-1}>{title}</h1>
              {!global && (
                <Scope key={scope} choices={choices} name={name} current={current} page={page.page} all={all} />
              )}
            </div>
            <span className="grow" />
            <Tools key={JSON.stringify([current, location.hash])} state={state} name={title} />
            {!global && !all && (
              <span className="live" role="status" title={board ? `Updated ${age(board.asOf, now)}` : undefined}>
                <i className={fresh ? "health" : "health warn"} />
                {fresh
                  ? "Live"
                  : board
                    ? "Out of date"
                    : connection.problem === "no_project"
                      ? "No project"
                      : "Offline"}
              </span>
            )}
          </header>
          <main id="content" ref={main} tabIndex={-1}>
            {global && (
              <Suspense fallback={<p role="status">Opening projects…</p>}>
                <Factory {...{ projects, snapshot, state, first, system }} section={page.section} total={data?.total} />
              </Suspense>
            )}
            {!global && !all && !fresh && (
              <Notice>
                {connection.problem && PROBLEMS[connection.problem]}{" "}
                {board && `Last updated ${age(board.asOf, now)}. Showing an old answer.`}
                <button type="button" data-palette="Refresh board" onClick={controller.refresh}>
                  Refresh
                </button>
              </Notice>
            )}
            {!global && !all && board?.closed && <Notice>{board.closed}</Notice>}
            {!global && !all && page.page === "overview" && board?.older && (
              <p>Only the latest {board.items.length} attempts are shown. Today’s results may be incomplete.</p>
            )}
            {missing ? (
              <Notice>Check the address or open Overview.</Notice>
            ) : all ? (
              <Suspense fallback={<p role="status">Reading projects…</p>}>
                <AllProjects {...{ controller, state, current, choices, snapshot, page }} />
              </Suspense>
            ) : page.page === "analytics" && !global && board ? (
              <Suspense fallback={<p role="status">Opening analytics…</p>}>
                {!full && <Analytics {...{ page, controller, state }} />}
              </Suspense>
            ) : agents && !global && board && data ? (
              <Suspense fallback={<p role="status">Opening agents…</p>}>
                <Agents
                  key={board.projectId}
                  {...{ board, data, state, controller, name, snapshot }}
                  covered={!!target}
                />
              </Suspense>
            ) : onBoard && !global && board && data ? (
              <Suspense fallback={<p role="status">Opening board…</p>}>
                <BoardPage key={board.projectId} {...{ board, data, controller, state }} base={page} />
              </Suspense>
            ) : (
              !global && data && <Overview key={title} data={data} inbox={inbox} base={page} state={state} />
            )}
          </main>
        </div>
        {board && data && target && itemId && (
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
            <Suspense fallback={<p role="status">Opening ticket…</p>}>
              <Ticket
                rows={data.rows}
                key={JSON.stringify([current, itemId])}
                {...{ itemId, board, controller, state, page, full, target, name, fresh, toggle, historical }}
              />
            </Suspense>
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
