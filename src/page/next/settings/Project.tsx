import * as words from "@acharapakha/factory-client/words";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ProjectEnvironmentRead, ReportedEnvironment } from "../../../environment.ts";
import { useKeptPlace } from "../../kept-place.ts";
import { PROBLEMS } from "../../parts.tsx";
import { canAsk } from "../../project-presses.ts";
import { canOpen, checkingSettings, controlOf, hasNoControl, isOld, NO_CONTROL, unready } from "../../project-words.ts";
import { syncTiming } from "../../queue-rules.ts";
import { isLate } from "../../silence.ts";
import { capacity, clock, isFresh } from "../../view.ts";
import { Dialog, Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import { address } from "./Addition.tsx";
import type { ProjectProps } from "./Factory.tsx";
import {
  github,
  missingState,
  policy,
  refreshing,
  tracker,
  trackerReason,
  unreadableList,
  unreported,
  when,
} from "./facts.ts";
import { Options } from "./Options.tsx";
import { ControlResult, ListStatus, Pill, startStatus, unknownFact } from "./Status.tsx";

const focus = (node: HTMLElement | null) => node?.focus();

export function Project({ projects, controller, snapshot, current: shown, state }: ProjectProps) {
  const { settings } = snapshot;
  const current = shown || settings?.projectId || "";
  const request = settings?.projectId === current ? settings : undefined;
  const { connection, now, queue, silentSince } = state;
  const { control, list, awaitingList } = snapshot;
  const board = connection.state === "shown" ? connection.board : undefined;
  const fresh = connection.state === "shown" && isFresh(connection, now);
  const late = isLate(silentSince, now);
  const admission = board?.admission;
  const showsPolicy = admission && board?.operations?.includes("SetAdmission");
  const reason = board ? unreported : "The board couldn't be read.";
  const unknown = board || late ? unknownFact("Unknown", reason) : <Skeleton />;
  const old = isOld(snapshot, now);
  const listLate = isLate(snapshot.silentSince, now);
  const pending = awaitingList.includes(current);
  const listed = list?.state === "listed" ? list.rows.find((r) => r.projectId === current) : undefined;
  const checking = !!listed && checkingSettings(listed);
  const changing =
    checking ||
    (request?.kind === "change_project" && request.outcome?.state !== "refused" && request.outcome?.state !== "done");
  const previous = !list || checking ? request?.previous : undefined;
  const row = previous ?? listed;
  const revision = row?.revision;
  const [environment, setEnvironment] = useState<ProjectEnvironmentRead & { readFailed?: boolean }>();
  useEffect(() => {
    if (!revision || !snapshot.at) return;
    // The engine can publish a proposal without changing the project's revision.
    return controller.readDetail({ kind: "environment" }, (answer) =>
      setEnvironment((previous) => (answer.ok ? answer.value : { ...previous, readFailed: true })),
    );
  }, [controller, revision, snapshot.at]);
  const matchingEnvironment = environment?.revision === revision ? environment : undefined;
  const reported = environment?.environment;
  const currentEnvironment: ReportedEnvironment | null | undefined = reported ? JSON.parse(reported) : undefined;
  const waitingForSetup = !!matchingEnvironment && !!currentEnvironment?.proposedInstructions;
  const name = row?.name ?? ((list || listLate) && current ? current : "Project");
  const { repository, linearTeam, setup } = row ?? {};
  const url = repository && github(repository);
  const waiting = !list && !listLate;
  const loadingSettings =
    !request &&
    (connection.state === "loading" || (!list && !snapshot.problem) || (!!revision && !!snapshot.at && !environment));
  const noList = !list && listLate ? unreadableList : undefined;
  const missing = waiting ? (
    <Skeleton />
  ) : (
    <span className="muted" title={noList ?? "The project list didn't include this detail."}>
      {noList ? "Unknown" : "The factory doesn't tell the board."}
    </span>
  );
  const action = row && controlOf(row);
  const verb = action?.kind === "stop_project" ? "Stop project" : "Start project";
  const stops = control.state === "asking" && control.action.kind === "stop_project";
  const sending = control.state === "sending" && control.press.action.projectId === current;
  const closed = list?.state === "listed" ? list.closedBecause : undefined;
  const notFound =
    "problem" in connection &&
    connection.problem === "no_project" &&
    !!(list || listLate) &&
    !(row && (changing || request?.previous));
  const heading = useRef<HTMLHeadingElement>(null);
  const place = useKeptPlace("#openProject, #retryBoard, #setup, #tracker, .lifecycle", heading);
  const startsSection = useRef<HTMLElement>(null);
  const retryStarts = useKeptPlace("#retryStarts", notFound ? heading : startsSection);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    scrollTo(0, 0);
    return () => projects.answer(false);
  }, [projects]);
  const { busy, later, source } = syncTiming(current, queue, now);
  const syncDisabled = busy || !!later || (!fresh && !late) || (queue.readAt === undefined && !queue.failed);
  const blocked = unready(snapshot, now);
  const unavailable = noList ?? (!row && list?.state !== "older" ? missingState : undefined);
  const status = waiting ? (
    <Skeleton />
  ) : pending ? (
    unknownFact("Refreshing…", refreshing)
  ) : (
    startStatus(listed ?? row, admission, unavailable)
  );
  const sync = board ? tracker(current, queue, now) : "Tracker couldn't be read";
  const syncReason = board ? trackerReason(current, queue, now) : reason;
  const back = (
    <div>
      <a href="#settings" className="link">
        <Icon name="back" />
        All projects
      </a>
    </div>
  );
  if (notFound)
    return (
      <div className="projectSettings stack">
        {back}
        <h2 ref={heading} tabIndex={-1}>
          Project not found
        </h2>
        <Notice>{PROBLEMS.no_project}</Notice>
        <ControlResult {...{ projects, snapshot, heading }} />
      </div>
    );
  return (
    <div className={board && !fresh ? "projectSettings stack old" : "projectSettings stack"} {...place}>
      {back}
      <div className="row wrap projectSettingsHeading">
        <h2 ref={heading} tabIndex={-1}>
          Project settings
        </h2>
        {(list || previous) && (
          <Pill old={old || !list} row={listed ?? row} pending={pending} waitingForSetup={waitingForSetup} />
        )}
        <span className="grow" />
        {current && (!row || canOpen(row)) && (
          <a id="openProject" className="button" href={address(current)}>
            Open
          </a>
        )}
      </div>
      {row && !pending && (row.state !== "ready" || row.problem) && <p>{words.projectText(row, closed)}</p>}
      <ListStatus {...{ projects, snapshot, now }} />
      <details className="settingsIndex">
        <summary>Sections</summary>
        <nav className="row wrap" aria-label="Settings sections">
          {(
            [
              ["models", "Models and effort"],
              ["ticket-starts", "Ticket starts"],
              ["project-options", "Environment"],
              ["tracker-work", "Tracker and work"],
              ["setup", "Project details"],
            ] as const
          ).map(([id, label]) => (
            <button type="button" key={id} onClick={() => document.getElementById(id)?.scrollIntoView()}>
              {label}
            </button>
          ))}
        </nav>
      </details>
      <Options
        key={current}
        projectId={current}
        loading={loadingSettings}
        trackerFacts={
          <section
            className={
              queue.queue?.projectId === current && queue.readAt === undefined && !queue.failed && fresh
                ? "stack old"
                : "stack"
            }
            id="tracker"
            tabIndex={-1}
          >
            <dl>
              <dt>Status</dt>
              <dd>
                {!late && !queue.queue && !queue.failed ? (
                  <Skeleton />
                ) : syncReason ? (
                  unknownFact(sync, syncReason)
                ) : (
                  sync
                )}
              </dd>
              {(source || queue.failed) && (
                <>
                  <dt>Tickets</dt>
                  <dd className="row wrap">
                    <button
                      type="button"
                      aria-disabled={syncDisabled}
                      onClick={syncDisabled ? undefined : controller.refreshQueue}
                    >
                      {busy ? "Syncing…" : queue.failed ? "Retry" : "Sync now"}
                    </button>
                    {later && !busy && <span>Try again at {clock(later)}</span>}
                  </dd>
                </>
              )}
            </dl>
          </section>
        }
        startFacts={
          <section className="stack" id="starts" ref={startsSection} tabIndex={-1}>
            {fresh && !admission && <p id="missingStarts">{unreported}</p>}
            <dl>
              <dt>Tickets</dt>
              <dd>
                {admission ? (showsPolicy ? `${admission.activeItemIds.length} open` : capacity(admission)) : unknown}
              </dd>
              {!showsPolicy && (
                <>
                  <dt>Mode</dt>
                  <dd>{admission ? policy(admission) : unknown}</dd>
                </>
              )}
              <dt>Status</dt>
              <dd>{waitingForSetup ? "Waiting for setup approval" : board || checking ? status : unknown}</dd>
            </dl>
          </section>
        }
        board={board}
        rows={list?.state === "listed" ? list.rows : []}
        row={row}
        currentEnvironment={currentEnvironment}
        environmentBuild={matchingEnvironment?.environmentBuild}
        environmentReadFailed={!matchingEnvironment || !!environment?.readFailed}
        projects={projects}
        request={request}
        fresh={fresh}
        blocked={!!blocked || pending || !!previous}
        changing={!!changing}
      />
      {fresh && board ? (
        <div className="row wrap">
          <p className="small">Board updated at {when(board.asOf, now)}</p>
          {!admission && (
            <button
              type="button"
              id="retryStarts"
              aria-describedby="missingStarts"
              onClick={controller.retryBoard}
              {...retryStarts}
            >
              Retry
            </button>
          )}
        </div>
      ) : !late ? (
        <p className="small">{board ? `As of ${clock(board.asOf)}.` : <Skeleton />}</p>
      ) : (
        <Notice>
          {"problem" in connection && connection.problem && PROBLEMS[connection.problem]}{" "}
          {board && `Old board answer from ${when(board.asOf, now)}.`}
          <button id="retryBoard" type="button" onClick={controller.retryBoard}>
            Retry
          </button>
        </Notice>
      )}
      <ControlResult {...{ projects, snapshot, heading }} />
      <section className="surface settingsCard" id="setup" tabIndex={-1}>
        <h2>Setup</h2>
        <dl>
          <dt>Repository</dt>
          <dd>
            {url ? (
              <a className="purple" href={url}>
                {repository}
              </a>
            ) : (
              (repository ?? missing)
            )}
          </dd>
          <dt>{linearTeam ? "Linear team at addition" : "Linear team"}</dt>
          <dd>{linearTeam ?? missing}</dd>
        </dl>
        {setup && (
          <>
            <h3>When it was added</h3>
            <dl>
              <dt>Kind of work</dt>
              <dd>{setup.workType}</dd>
              <dt>Base branch</dt>
              <dd>{setup.baseBranch}</dd>
            </dl>
            <p className="muted" title="The project list doesn't include agent order.">
              The factory doesn't tell the board the order of its agents.
            </p>
          </>
        )}
      </section>
      {list?.state === "listed" && hasNoControl(list) && <Notice>{NO_CONTROL}</Notice>}
      {action && (
        <section
          className="surface pad stack lifecycle"
          id={`entry-${current}`}
          tabIndex={-1}
          ref={sending ? focus : undefined}
        >
          <h2>{verb}</h2>
          <p>
            {action.kind === "stop_project"
              ? "The project stays readable but starts no tickets until you start it again."
              : "The project's programs start and tickets can start again."}
          </p>
          {closed && <Notice>{words.projectClosed(closed)}</Notice>}
          <div>
            <button
              type="button"
              key={action.revision}
              disabled={
                !!blocked || pending || !!previous || !!changing || !(canAsk(control) || control.state === "asking")
              }
              aria-label={`${verb} ${name}`}
              onClick={() => projects.ask(action, name)}
            >
              {sending ? "Sending…" : verb}
            </button>
          </div>
        </section>
      )}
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
    </div>
  );
}
