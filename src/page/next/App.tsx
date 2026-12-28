import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { BoardController } from "../controller.ts";
import { PROBLEMS } from "../parts.tsx";
import { isOld } from "../project-words.ts";
import type { ProjectsStore } from "../projects-store.ts";
import { hashOf } from "../routes.ts";
import { age, isFresh } from "../view.ts";
import { inboxRoute, overview, useNavigation } from "./navigation.ts";
import { Overview } from "./overview/Overview.tsx";
import { summary } from "./overview/summary.ts";
import { options, Scope } from "./shell/Scope.tsx";
import { SignIn, SignOut } from "./shell/Session.tsx";
import { Dialog, IconButton, Notice } from "./ui/controls.tsx";
import { Icon } from "./ui/Icon.tsx";
import mark from "./ui/mark.svg";

const Agents = lazy(() => import("./agents/Agents.tsx"));
const Factory = lazy(() => import("./settings/Factory.tsx"));
const Ticket = lazy(() => import("./ticket/Ticket.tsx"));

function move(event: KeyboardEvent) {
  const key = event.key.toLowerCase();
  if (
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    !["j", "k"].includes(key)
  )
    return;
  if (
    document.querySelector("dialog[open],.choices:popover-open") ||
    document.activeElement?.matches("input,textarea,select,[contenteditable]")
  )
    return;
  const rows = [...document.querySelectorAll<HTMLAnchorElement>("main a:not(.link)")];
  const at = rows.indexOf(document.activeElement as HTMLAnchorElement);
  rows[Math.max(0, Math.min(rows.length - 1, at + (key === "j" ? 1 : -1)))]?.focus();
}

export function App({ controller, projects }: { controller: BoardController; projects: ProjectsStore }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const { connection, project, now, itemId } = state;
  const snapshot = useSyncExternalStore(projects.subscribe, projects.getSnapshot);
  const { list, problem } = snapshot;
  const allowed =
    connection.state === "shown" || (connection.state === "failed" && connection.problem !== "login_refused");
  const { page, full, target, missing } = useNavigation(controller);
  const agents = page.page === "agents";
  const inbox = page.page === "inbox";
  const [collapsed, collapse] = useState(false);
  const [mobile, open] = useState(false);
  const settings = page.page === "settings";
  const system = page.page === "system";
  // A first board may arrive while the owner is still reading the setup result.
  const [settingUp, keepSetup] = useState(false);
  useEffect(() => {
    if (snapshot.adding.state === "none" || !allowed || settings || system) keepSetup(false);
    else if (list?.state === "listed" && !list.rows.length) keepSetup(true);
  }, [snapshot.adding.state, list, allowed, settings, system]);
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
    window.addEventListener("keydown", move);
    return () => {
      phone.removeEventListener("change", resize);
      window.removeEventListener("keydown", move);
    };
  }, []);
  const board = connection.state === "shown" ? connection.board : undefined;
  const ticket = target && (board?.items.find((row) => row.status.itemId === itemId)?.ticket.key ?? target.name);
  useEffect(() => {
    document.title = allowed ? `${ticket ?? title} · Factory` : "Factory";
  }, [allowed, title, ticket]);
  if (connection.state === "loading")
    return (
      <main className="alone" role="status">
        Asking the factory…
      </main>
    );
  if (connection.state === "signed_out") return <SignIn controller={controller} ended={!!connection.ended} />;
  if (connection.state === "failed" && connection.problem === "login_refused")
    return (
      <main className="alone">
        <Notice>{PROBLEMS.login_refused}</Notice>
        <SignOut controller={controller} />
      </main>
    );

  const fresh = connection.state === "shown" && isFresh(connection, now);
  const data = board && summary(board, now, fresh, page.choices.oldest === "1");
  const choices = options(list, page.page);
  const current = board?.projectId ?? new URLSearchParams(location.search).get("project") ?? "";
  const name = choices.find((p) => p.id === current)?.name ?? project?.name ?? (current || "Choose project");

  const first =
    !missing &&
    !settings &&
    !system &&
    list?.state === "listed" &&
    (!choices.length || settingUp || (!board && snapshot.adding.state !== "none"));
  const global = settings || system || first;
  const selected = full || missing || first ? undefined : page.page;
  const rail = (
    <>
      <nav aria-label="Main" onClickCapture={() => open(false)}>
        <a
          href={hashOf(overview)}
          className={selected === "overview" ? "nav selected" : "nav"}
          aria-current={selected === "overview" ? "page" : undefined}
        >
          <Icon name="overview" size={17} />
          Overview
        </a>
        <a
          href={hashOf(inboxRoute)}
          className={selected === "inbox" ? "nav selected" : "nav"}
          aria-current={selected === "inbox" ? "page" : undefined}
        >
          <Icon name="inbox" size={17} />
          Inbox{data && data.total !== "0" && <span className="badge">{data.total}</span>}
        </a>
        <a
          href="#agents"
          className={selected === "agents" ? "nav selected" : "nav"}
          aria-current={selected === "agents" ? "page" : undefined}
        >
          <Icon name="agents" size={17} />
          Agents
        </a>
      </nav>
      <div className="group">Projects</div>
      <div className="projects">
        {choices.map((p) => (
          <a
            key={p.id}
            href={p.href}
            className={current === p.id ? "nav selected" : "nav"}
            aria-current={current === p.id ? "true" : undefined}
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
          .querySelector<HTMLButtonElement>(collapsed ? "aside button" : full ? ".ticket .toggle" : ".toggle")
          ?.focus(),
      );
    }
  }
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
      <div className="workspace" hidden={full && !!board}>
        <header>
          <div className="row heading">
            <IconButton label="Open navigation" icon="menu" extra="toggle" click={toggle} />
            <h1 tabIndex={-1}>{title}</h1>
            {!global && <Scope choices={choices} name={name} current={current} />}
          </div>
          <span className="grow" />
          {!global && (
            <span className="live" role="status" title={board ? `Updated ${age(board.asOf, now)}` : undefined}>
              <i className={fresh ? "health" : "health warn"} />
              {fresh ? "Live" : board ? "Out of date" : connection.problem === "no_project" ? "No project" : "Offline"}
            </span>
          )}
        </header>
        <main id="content" ref={main} tabIndex={-1}>
          {global && (
            <Suspense fallback={<p role="status">Opening projects…</p>}>
              <Factory
                {...{ projects, snapshot, controller, state, first, system }}
                section={page.section}
                total={data?.total}
              />
            </Suspense>
          )}
          {!global && !fresh && (
            <Notice>
              {connection.problem && PROBLEMS[connection.problem]}{" "}
              {board && `Last updated ${age(board.asOf, now)}. Showing an old answer.`}
              <button type="button" onClick={controller.refresh}>
                Refresh
              </button>
            </Notice>
          )}
          {!global && board?.closed && <Notice>{board.closed}</Notice>}
          {!global && page.page === "overview" && board?.older && (
            <p>Only the latest {board.items.length} attempts are shown. Today’s results may be incomplete.</p>
          )}
          {missing ? (
            <Notice>Check the address or open Overview.</Notice>
          ) : agents && !global && board && data ? (
            <Suspense fallback={<p role="status">Opening agents…</p>}>
              <Agents
                key={board.projectId}
                {...{ board, data, state, controller, name, snapshot }}
                covered={!!target}
              />
            </Suspense>
          ) : (
            !global && data && <Overview key={title} data={data} inbox={inbox} base={page} />
          )}
        </main>
      </div>
      {board && data && target && itemId && (
        <Suspense fallback={<p role="status">Opening ticket…</p>}>
          <Ticket
            rows={data.rows}
            key={itemId}
            {...{ itemId, board, controller, state, page, full, target, name, fresh, toggle }}
          />
        </Suspense>
      )}
      {mobile && (
        <Dialog title="Navigation" mobile close={() => open(false)}>
          {rail}
        </Dialog>
      )}
    </div>
  );
}
