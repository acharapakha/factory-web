import * as words from "@acharapakha/factory-client/words";
import { useEffect, useRef, useState } from "react";
import type { BoardSnapshot } from "../../controller.ts";
import { useKeptPlace } from "../../kept-place.ts";
import { PROBLEMS } from "../../parts.tsx";
import { canAdd, canAsk } from "../../project-presses.ts";
import {
  canOpen,
  controlNotice,
  controlOf,
  fieldsOf,
  HOSTS,
  hasNoControl,
  isComing,
  isOld,
  markOf,
  NO_CONTROL,
  NO_FIELDS,
  refusedChanges,
  shownRows,
  unready,
} from "../../project-words.ts";
import type { ProjectsSnapshot, ProjectsStore } from "../../projects-store.ts";
import { isFresh } from "../../view.ts";
import { Count } from "../ui/Count.tsx";
import { Dialog, Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Addition, address, Progress } from "./Addition.tsx";
import { Appearance } from "./Appearance.tsx";
import { policy, starts, when } from "./facts.ts";
import { System } from "./System.tsx";
import "./settings.css";

interface Props {
  projects: ProjectsStore;
  snapshot: ProjectsSnapshot;
  state: BoardSnapshot;
  first: boolean;
  total: string | undefined;
  section: "projects" | undefined;
  system: boolean;
}

const focus = (node: HTMLElement | null) => node?.focus();
const tone = (mark: string) =>
  mark === "ready" ? "green" : mark === "failed" ? "red" : mark === "working" ? "blue" : "orange";

export default function Factory({ projects, snapshot, state, first, total, section, system }: Props) {
  const { list, at, problem, control, adding, awaitingList } = snapshot;
  const { connection, now } = state;
  const board = connection.state === "shown" ? connection.board : undefined;
  const fresh = connection.state === "shown" && isFresh(connection, now);
  const old = isOld(snapshot, now);
  const closed = list?.state === "listed" ? list.closedBecause : undefined;
  const unavailable =
    list?.state === "older"
      ? words.OLDER_FACTORY
      : list?.state === "not_for_login"
        ? words.PROJECTS_FOR_OWNER
        : closed
          ? words.projectClosed(closed)
          : undefined;
  const blocked = unready(snapshot, now) && (unavailable ?? "Wait for a fresh project list before sending.");
  const heading = useRef<HTMLHeadingElement>(null);
  const place = useKeptPlace(".projectEntry", heading);
  const [dialog, show] = useState(false);
  const [draft, edit] = useState(() => {
    if (adding.state === "none") return NO_FIELDS;
    const { repository, linearTeam, name = "" } = adding.press.action;
    return { repository, linearTeam, name };
  });
  const result = controlNotice(control);
  const stops = control.state === "asking" && control.action.kind === "stop_project";
  const rows = list?.state === "listed" ? shownRows(list) : [];
  const empty = list?.state === "listed" && !rows.length;
  useEffect(() => {
    if (section) {
      const id = requestAnimationFrame(() => heading.current?.focus());
      return () => cancelAnimationFrame(id);
    }
  }, [section]);
  useEffect(() => {
    if (system) show(false);
    return () => projects.answer(false);
  }, [system, projects]);
  function add() {
    if (adding.state === "taken") {
      projects.leaveAddition();
      edit(NO_FIELDS);
    }
    show(true);
  }
  function closeForm() {
    show(false);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        (document.querySelector<HTMLElement>(".factory .additionResult button") ?? heading.current)?.focus();
    });
  }
  const addButton = (
    <button
      type="button"
      className={empty ? "primary" : ""}
      data-palette="Add project"
      onClick={add}
      disabled={!!blocked}
    >
      <span aria-hidden="true">＋</span>Add project
    </button>
  );
  const entries =
    list?.state === "older"
      ? list.projectIds.map((id) => ({ id, name: id, row: undefined }))
      : rows.map((row) => ({ id: row.projectId, name: row.name, row }));
  const current = board?.projectId ?? new URLSearchParams(location.search).get("project");
  const waiting = fresh && total && total !== "?" ? total : undefined;
  entries.sort((a, b) => Number(b.id === current) - Number(a.id === current));
  return (
    <>
      {system ? (
        <System {...{ state, snapshot, fresh, old, empty }} />
      ) : (
        !first && (
          <>
            <div className="section">
              <h2>Appearance</h2>
            </div>
            <Appearance />
          </>
        )
      )}
      {!empty && (
        <div className="section">
          <h2 className="grow" tabIndex={-1} ref={heading}>
            Projects
          </h2>
          {!system && list?.state === "listed" && canAdd(adding) && addButton}
          {system && (
            <a className="link" href="#settings/projects">
              Manage projects <Icon name="arrow" />
            </a>
          )}
        </div>
      )}
      {!list && !problem && <p role="status">Asking the factory…</p>}
      {old && (
        <Notice>
          {list && at && <strong>Old project list from {when(at, now)}.</strong>}
          {problem && PROBLEMS[problem]} Project controls are unavailable. This page retries automatically.
        </Notice>
      )}
      {unavailable && <Notice>{unavailable}</Notice>}
      {!system && list?.state === "listed" && hasNoControl(list) && <Notice>{NO_CONTROL}</Notice>}
      <div className={system && entries.length ? "stack factory diagnostics" : "stack factory"} {...place}>
        {empty && (
          <div className="surface pad stack welcome">
            <span className="tile purple">
              <Icon name="cube" size={20} />
            </span>
            <h2 tabIndex={-1} ref={heading}>
              {adding.state === "none" ? "Add your first project" : "Your first project"}
            </h2>
            <p>Connect a GitHub repository and its Linear team to start work.</p>
            {system ? (
              <a href="#settings/projects" className="button">
                Manage projects
              </a>
            ) : (
              canAdd(adding) && addButton
            )}
          </div>
        )}
        {!system && !dialog && adding.state !== "none" && (
          <div className="surface pad stack additionResult" role="status">
            <Progress adding={adding} />
            <div className="row wrap">
              <button type="button" onClick={() => show(true)}>
                {adding.state === "refused" ? "Correct request" : "View request"}
              </button>
              {canAdd(adding) && (
                <button
                  type="button"
                  onClick={() => {
                    projects.leaveAddition();
                    edit(NO_FIELDS);
                    heading.current?.focus();
                  }}
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>
        )}
        {result && (
          <div className="surface pad stack" role="status" tabIndex={-1} ref={focus}>
            <strong className={result.tone === "bad" ? "red" : ""}>{result.title}</strong>
            <p>{result.text}</p>
            <div>
              <button
                type="button"
                onClick={() => {
                  projects.leaveControl();
                  heading.current?.focus();
                }}
              >
                {control.state === "unknown" ? "Stop waiting" : "OK"}
              </button>
            </div>
          </div>
        )}
        {entries.map(({ id, name, row }, index) => {
          const open = id && (!row || canOpen(row));
          const active = id && id === current;
          const action = row && controlOf(row);
          const verb = action?.kind === "stop_project" ? "Stop" : "Start";
          const pending = id && awaitingList.includes(id);
          const admission = active && fresh && !pending && !old ? board?.admission : undefined;
          const sending = control.state === "sending" && control.press.action.projectId === id;
          const key = row?.requestId ?? id ?? index;
          return (
            <div
              key={key}
              id={`entry-${key}`}
              ref={sending ? focus : undefined}
              tabIndex={-1}
              className="surface pad row wrap projectEntry"
            >
              <div className="grow">
                <div className="row wrap">
                  <span className="pi">
                    <Icon name="cube" />
                  </span>
                  <strong>{name}</strong>
                  <span className={`pill ${row && !old && !pending ? tone(markOf(row)) : "orange"}`} role="status">
                    <i />
                    {pending ? "Refreshing…" : row ? words.projectLook(row.state) : "State unknown"}
                  </span>
                </div>
                {row && !pending && (row.state !== "ready" || row.problem) && (
                  <p>
                    {words.projectText(row, closed)}
                    {row.since && <span className="small"> Since {when(row.since, now)}</span>}
                  </p>
                )}
                {row && !system && isComing(row) && <p className="small">{HOSTS}</p>}
                {row &&
                  list?.state === "listed" &&
                  refusedChanges(list, row).map((change) => (
                    <p className="red" key={change.requestId ?? change.since}>
                      Change refused. {words.projectText(change, closed)}
                    </p>
                  ))}
                {system ? (
                  open && (
                    <>
                      <div>
                        {starts(old || pending ? "unknown" : row?.state, admission)}
                        {admission && ` · ${admission.activeItemIds.length} of ${admission.maxOpen} open`}
                      </div>
                      {(!active || !board) && <p className="small">Tracker status unknown</p>}
                    </>
                  )
                ) : (
                  <>
                    <p>
                      {[row?.repository, row?.linearTeam, open && active && policy(admission)]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {open && (
                      <span className="small">
                        {active ? (
                          <>
                            {admission ? (
                              `${admission.activeItemIds.length} open`
                            ) : (
                              <>
                                Open count <Count inline="text" value="?" />
                              </>
                            )}{" "}
                            ·{" "}
                            {!pending && !old && waiting ? (
                              `${waiting} waiting for you`
                            ) : (
                              <>
                                Waiting count <Count inline="text" value="?" />
                              </>
                            )}
                            {admission?.draining && " · New starts closed"}
                          </>
                        ) : (
                          "Ticket counts and start mode unknown"
                        )}
                      </span>
                    )}
                  </>
                )}
                {active && !fresh && (
                  <p className="orange">
                    {board ? `Old board answer from ${when(board.asOf, now)}.` : "Board unavailable."} Retrying…
                  </p>
                )}
              </div>
              {!system && action && (
                <button
                  type="button"
                  key={action.revision}
                  disabled={!!blocked || !!pending || !(canAsk(control) || control.state === "asking")}
                  aria-label={`${verb} project ${name}`}
                  data-palette=""
                  onClick={() => projects.ask(action, name)}
                >
                  {sending ? "Sending…" : `${verb} project`}
                </button>
              )}
              {!system &&
                row?.state === "refused" &&
                !row.changeOf &&
                row.repository &&
                row.linearTeam &&
                canAdd(adding) && (
                  <button
                    type="button"
                    onClick={() => {
                      edit(fieldsOf(row, adding));
                      projects.leaveAddition();
                      show(true);
                    }}
                  >
                    Correct and ask again
                  </button>
                )}
              {open && !active && (
                <a
                  className="button"
                  aria-label={`View details for ${name}`}
                  href={address(id) + (system ? "#system" : "#settings/projects")}
                >
                  View details
                </a>
              )}
              {open && !system && (
                <a className="button" aria-label={`Open ${name}`} href={address(id)}>
                  Open
                </a>
              )}
            </div>
          );
        })}
      </div>
      {!system && dialog && <Addition {...{ adding, projects, draft, edit, blocked, old }} close={closeForm} />}
      {control.state === "asking" && (
        <Dialog title={stops ? "Stop this project?" : "Start this project?"} close={() => projects.answer(false)}>
          <div className="stack">
            <p>{(stops ? words.projectStopQuestion : words.projectStartQuestion)(control.name)}</p>
            <div className="row wrap">
              <span className="grow" />
              <button type="button" onClick={() => projects.answer(false)}>
                Leave it as it is
              </button>
              <button type="button" className={stops ? "red" : "primary"} onClick={() => projects.answer(true)}>
                {stops ? "Stop" : "Start"}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
