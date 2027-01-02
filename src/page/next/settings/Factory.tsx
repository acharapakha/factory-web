import * as words from "@acharapakha/factory-client/words";
import { lazy, type ReactNode, Suspense, useEffect, useRef, useState } from "react";
import type { ProjectRow } from "../../../projects.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import { useKeptPlace } from "../../kept-place.ts";
import { HOSTS } from "../../project-notices.ts";
import { canAdd } from "../../project-presses.ts";
import { canOpen, checkingSettings, fieldsOf, isComing, isOld, NO_FIELDS, unready } from "../../project-words.ts";
import { isVersionOld, type ProjectsSnapshot, type ProjectsStore } from "../../projects-store.ts";
import { openElsewhere } from "../../queue-view.ts";
import { isLate } from "../../silence.ts";
import { capacity, clock, isFresh } from "../../view.ts";
import type { Answer } from "../all/boards.ts";
import { useBoards } from "../all/useBoards.ts";
import { openTicketsReason } from "../board/model.ts";
import { countText, summary } from "../overview/summary.ts";
import type { Options } from "../shell/Scope.tsx";
import { PageBoundary } from "../ui/Boundary.tsx";
import { Count } from "../ui/Count.tsx";
import { Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import { Addition, address, Progress } from "./Addition.tsx";
import { Appearance } from "./Appearance.tsx";
import { policy, settingsRefusal, settingsRefusalText, shownRows, undatedChange, unreported, when } from "./facts.ts";
import { Project } from "./Project.tsx";
import { ControlResult, EarlierAttempt, ListStatus, Pill, startStatus, unknownFact } from "./Status.tsx";
import "./settings.css";

const Own = lazy(() => import("./Own.tsx"));

export interface ProjectProps {
  controller: BoardController;
  current: string;
  projects: ProjectsStore;
  snapshot: ProjectsSnapshot;
  state: BoardSnapshot;
}
interface Props extends ProjectProps {
  first: boolean;
  choices: Options;
  kept: Map<string, Answer>;
  section: "projects" | "project" | undefined;
}

export default function Factory(props: Props) {
  return props.section === "project" ? <Project {...props} /> : <List {...props} />;
}

function ProjectLink({
  answer: { board, since } = {},
  row,
  now,
  retry,
  name,
  href,
  pending,
  children,
}: {
  answer: Answer | undefined;
  row: ProjectRow | undefined;
  now: number;
  retry: () => void;
  name: string;
  children: ReactNode;
  href: string;
  pending: boolean;
}) {
  const waiting = !board && !isLate(since, now);
  const fresh = !!board && isFresh({ board, problem: since }, now);
  const showBoard = !pending && !(row && checkingSettings(row));
  const unavailable = board ? undefined : "The board couldn't be read.";
  const admission = board?.admission;
  const { total, incomplete } = board ? summary(board, now, fresh) : { total: "?", incomplete: "" };
  const reason =
    board && incomplete
      ? (openTicketsReason(board.older, openElsewhere(board)) ??
        `Incomplete information about ${incomplete}. More decisions may be waiting.`)
      : unavailable;
  return (
    <>
      <a className="projectName grow" href={href}>
        {children}
        {showBoard &&
          (waiting ? (
            <Skeleton shape="bars" />
          ) : (
            <div className={board && !fresh ? "old" : undefined}>
              <p>
                {board ? !fresh && <span>As of {clock(board.asOf)} · </span> : "This project couldn't be read. "}
                {admission ? (
                  <span>{capacity(admission)}</span>
                ) : (
                  unknownFact("Open count unknown", unavailable ?? unreported)
                )}
                {" · "}
                <Count inline="text" value={total} reason={reason}>
                  {total === "?" ? "Waiting count unknown" : `${countText(total)} waiting for you`}
                </Count>
                {" · "}
                {admission ? (
                  <span>{policy(admission)}</span>
                ) : (
                  unknownFact("Start mode unknown", unavailable ?? unreported)
                )}
                {" · "}
                <span>{startStatus(row, admission, unavailable)}</span>
              </p>
            </div>
          ))}
      </a>
      {showBoard && !waiting && (!admission || total === "?") && (
        <button type="button" aria-label={`Retry ${name}`} onClick={retry}>
          Retry
        </button>
      )}
    </>
  );
}

function List(props: Props) {
  const {
    projects,
    snapshot,
    state: { now },
    current,
    first,
    section,
  } = props;
  const { answers, retry } = useBoards(props);
  const { list, adding, awaitingList, settings, version, versionAt } = snapshot;
  const running = version?.running;
  const versionOld = isVersionOld(snapshot, now);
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
  const place = useKeptPlace(".projectEntry, #addProject", heading);
  const [dialog, show] = useState(false);
  const [ownOpen, setOwnOpen] = useState(false);
  const [draft, edit] = useState(() => {
    if (adding.state === "none") return NO_FIELDS;
    const { repository, linearTeam, name = "" } = adding.press.action;
    return { repository, linearTeam, name };
  });
  const rows = list?.state === "listed" ? shownRows(list) : [];
  const empty = list?.state === "listed" && !rows.length;
  useEffect(() => {
    if (section) {
      const id = requestAnimationFrame(() => heading.current?.focus());
      return () => cancelAnimationFrame(id);
    }
  }, [section]);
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
      id="addProject"
      className={empty ? "primary" : ""}
      onClick={blocked ? undefined : add}
      aria-disabled={!!blocked}
    >
      <span aria-hidden="true">＋</span>Add project
    </button>
  );
  const entries =
    list?.state === "older"
      ? list.projectIds.map((id) => ({ id, name: id, row: undefined }))
      : rows.map((row) => ({ id: row.projectId, name: row.name, row }));
  return (
    <>
      {!first && (
        <>
          <div className="section">
            <h2>System settings</h2>
          </div>
          <div className="surface rows">
            <Appearance />
            <div className="row wrap">
              <span className="grow">Versions</span>
              <div>
                <div>Board {import.meta.env.BOARD_VERSION}</div>
                {running && running !== "unknown" ? (
                  <div className={versionOld ? "old" : undefined}>
                    <span>Factory {running}</span>
                    {versionOld && versionAt && <span> · As of {clock(versionAt)}</span>}
                  </div>
                ) : (
                  <div>The factory didn’t report its version.</div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
      <section className="surface pad stack ownSection" aria-labelledby="own-settings">
        <h2 className="row">
          <button
            id="own-settings"
            type="button"
            aria-expanded={ownOpen}
            aria-controls="own-settings-panel"
            onClick={() => setOwnOpen(!ownOpen)}
          >
            Instructions and skills
          </button>
        </h2>
        <div id="own-settings-panel">
          {ownOpen && (
            <PageBoundary address="own">
              <Suspense fallback={<Skeleton shape="bars" />}>
                <Own controller={props.controller} />
              </Suspense>
            </PageBoundary>
          )}
        </div>
      </section>
      {!empty && (
        <div className="section" {...place}>
          <h2 className="grow" tabIndex={-1} ref={heading}>
            Projects
          </h2>
          {list?.state === "listed" && canAdd(adding) && addButton}
        </div>
      )}
      <ListStatus {...{ projects, snapshot, now }} connected />
      {unavailable && <Notice>{unavailable}</Notice>}
      <div className="stack factory" {...place}>
        {empty && (
          <div className="surface pad stack welcome">
            <span className="tile purple">
              <Icon name="cube" size={20} />
            </span>
            <h2 tabIndex={-1} ref={heading}>
              {adding.state === "none" ? "Add your first project" : "Your first project"}
            </h2>
            <p>Connect a GitHub repository and its Linear team to start work.</p>
            {canAdd(adding) && addButton}
          </div>
        )}
        {!dialog && adding.state !== "none" && (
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
        <ControlResult {...{ projects, snapshot, heading }} />
        {entries.length > 0 && (
          <ul className="surface rows" aria-label="Projects">
            {entries.map(({ id, name, row }, index) => {
              const checking = !!row && checkingSettings(row);
              const open = id && (!row || canOpen(row) || checking);
              const refusal =
                id && list?.state === "listed" && !checking
                  ? settingsRefusal(
                      list.rows,
                      id,
                      row,
                      settings?.projectId === id && settings.kind === "change_project" ? settings.commandId : undefined,
                    )
                  : undefined;
              const active = id && id === current;
              const pending = !!id && awaitingList.includes(id);
              const key = row?.requestId ?? id ?? index;
              const details = (
                <>
                  <div className="row wrap">
                    <span className="pi">
                      <Icon name="cube" />
                    </span>
                    <strong>{name}</strong>
                    <Pill {...{ row, old, pending }} />
                    {open && (
                      <span className="projectChevron">
                        <Icon name="right" />
                      </span>
                    )}
                  </div>
                  {row && !pending && (row.state !== "ready" || row.problem) && (
                    <p>
                      {words.projectText(row, closed)}
                      {row.since && <span className="small"> Since {when(row.since, now)}</span>}
                    </p>
                  )}
                  {row && isComing(row) && <p className="small">{HOSTS}</p>}
                  {refusal === "undated" ? (
                    <p className="small">{undatedChange}</p>
                  ) : refusal?.earlier ? (
                    <EarlierAttempt row={refusal.row} />
                  ) : (
                    refusal && <p className="red">Change refused. {settingsRefusalText(refusal.row)}</p>
                  )}
                </>
              );
              return (
                <li key={key} id={`entry-${key}`} tabIndex={-1} className="row wrap projectEntry">
                  {open ? (
                    <ProjectLink
                      answer={answers.get(id)}
                      {...{ row, now, name, pending }}
                      href={`${active ? "" : address(id)}#settings/project`}
                      retry={() => retry(id)}
                    >
                      {details}
                    </ProjectLink>
                  ) : (
                    <div className="grow">{details}</div>
                  )}
                  {row?.state === "refused" && !row.changeOf && row.repository && row.linearTeam && canAdd(adding) && (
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
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {dialog && <Addition {...{ adding, projects, draft, edit, blocked, old }} close={closeForm} />}
    </>
  );
}
