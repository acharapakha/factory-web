import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { BoardController } from "../controller.ts";
import { PROBLEMS } from "../parts.tsx";
import { isOld } from "../project-words.ts";
import type { ProjectsStore } from "../projects-store.ts";
import { age, isFresh } from "../view.ts";
import { Overview } from "./overview/Overview.tsx";
import { summary } from "./overview/summary.ts";
import { options, Scope } from "./shell/Scope.tsx";
import { Settings, SignIn, SignOut } from "./shell/Session.tsx";
import { Dialog, IconButton, Notice } from "./ui/controls.tsx";
import { Icon } from "./ui/Icon.tsx";
import mark from "./ui/mark.svg";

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
  const { connection, project, now } = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const snapshot = useSyncExternalStore(projects.subscribe, projects.getSnapshot);
  const { list, problem } = snapshot;
  const allowed =
    connection.state === "shown" || (connection.state === "failed" && connection.problem !== "login_refused");
  const [inbox, navigate] = useState(location.hash === "#/inbox");
  const [collapsed, collapse] = useState(false);
  const [mobile, open] = useState(false);
  const [settings, configure] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const main = useRef<HTMLElement>(null);
  const title = inbox ? "Inbox" : "Overview";
  useEffect(() => {
    projects.run(allowed ? "page" : "off");
    if (!allowed) {
      open(false);
      configure(false);
    }
  }, [projects, allowed]);
  useEffect(() => {
    function route() {
      open(false);
      navigate(location.hash === "#/inbox");
      window.scrollTo(0, 0);
      requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
    }
    const phone = matchMedia("(max-width:760px)");
    function resize() {
      if (!phone.matches) open(false);
    }
    phone.addEventListener("change", resize);
    window.addEventListener("hashchange", route);
    window.addEventListener("keydown", move);
    return () => {
      phone.removeEventListener("change", resize);
      window.removeEventListener("hashchange", route);
      window.removeEventListener("keydown", move);
    };
  }, []);
  useEffect(() => {
    document.title = allowed ? `${title} · Factory` : "Factory";
  }, [allowed, title]);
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

  const board = connection.state === "shown" ? connection.board : undefined;
  const fresh = connection.state === "shown" && isFresh(connection, now);
  const data = board && summary(board, now, fresh);
  const choices = options(list, inbox);
  const current = board?.projectId ?? new URLSearchParams(location.search).get("project") ?? "";
  const name = choices.find((p) => p.id === current)?.name ?? project?.name ?? (current || "Choose project");
  const base = `/?project=${encodeURIComponent(current)}`;
  const rail = (
    <>
      <nav aria-label="Main" onClickCapture={() => open(false)}>
        <a href="#/" className={inbox ? "nav" : "nav selected"} aria-current={inbox ? undefined : "page"}>
          <Icon name="overview" size={17} />
          Overview
        </a>
        <a href="#/inbox" className={inbox ? "nav selected" : "nav"} aria-current={inbox ? "page" : undefined}>
          <Icon name="inbox" size={17} />
          Inbox{data && data.total !== "0" && <span className="badge">{data.total}</span>}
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
      <div className="bottom">
        <button type="button" className="nav" onClick={() => configure(true)}>
          <Icon name="settings" size={17} />
          Settings
        </button>
        <SignOut controller={controller} />
      </div>
    </>
  );
  function toggle() {
    if (matchMedia("(max-width:760px)").matches) open(true);
    else {
      collapse(!collapsed);
      requestAnimationFrame(() =>
        document.querySelector<HTMLButtonElement>(collapsed ? "aside button" : ".toggle")?.focus(),
      );
    }
  }
  return (
    <div className={collapsed ? "collapsed" : ""}>
      <button type="button" className="skiplink button" onClick={() => main.current?.focus()}>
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
      <div className="workspace">
        <header>
          <div className="row heading">
            <IconButton label="Open navigation" icon="menu" extra="toggle" click={toggle} />
            <h1 ref={heading} tabIndex={-1}>
              {title}
            </h1>
            <Scope choices={choices} name={name} current={current} />
          </div>
          <span className="grow" />
          <span className="live" role="status" title={board ? `Updated ${age(board.asOf, now)}` : undefined}>
            <i className={fresh ? "health" : "health warn"} />
            {fresh ? "Live" : board ? "Out of date" : connection.problem === "no_project" ? "No project" : "Offline"}
          </span>
        </header>
        <main id="content" ref={main} tabIndex={-1}>
          {!fresh && (
            <Notice>
              {connection.problem && PROBLEMS[connection.problem]}{" "}
              {board && `Last updated ${age(board.asOf, now)}. Showing an old answer.`}
              <button type="button" onClick={controller.refresh}>
                Refresh
              </button>
            </Notice>
          )}
          {board?.closed && <Notice>{board.closed}</Notice>}
          {!inbox && board?.older && (
            <p>Only the latest {board.items.length} attempts are shown. Today’s results may be incomplete.</p>
          )}
          {data && <Overview key={title} data={data} inbox={inbox} base={base} />}
        </main>
      </div>
      {mobile && (
        <Dialog title="Navigation" mobile close={() => open(false)}>
          {rail}
        </Dialog>
      )}
      {settings && (
        <Dialog title="Settings" close={() => configure(false)}>
          <Settings />
        </Dialog>
      )}
    </div>
  );
}
