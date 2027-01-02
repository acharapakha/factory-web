import * as words from "@acharapakha/factory-client/words";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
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
import { buildAdvice } from "./Environment.tsx";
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
  workTypeName,
} from "./facts.ts";
import { FoldTitle, jump, Line } from "./Line.tsx";
import { Options } from "./Options.tsx";
import { SectionsIndex, SectionsMenu } from "./SettingsLoading.tsx";
import { ControlResult, ListStatus, Pill, startStatus, unknownFact } from "./Status.tsx";

function Fact({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="settingLine">
      <dt className="settingLabel">{label}</dt>
      <dd className="settingField">
        <div className="settingValue">{children}</div>
        {note && <p className="small">{note}</p>}
      </dd>
    </div>
  );
}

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
  const [environment, setEnvironment] = useState<
    (ProjectEnvironmentRead & { readFailed?: boolean; cached?: boolean }) | undefined
  >(() => {
    const cached = controller.cached?.({ kind: "environment" })?.value;
    return cached && { ...cached, cached: true };
  });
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
  const buildFailed = matchingEnvironment?.environmentBuild?.state === "failed" && !waitingForSetup;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [lifecycle, setLifecycle] = useState<boolean>();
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
  // A stopped project waits for this one press, so it is in sight.
  const lifecycleOpen = lifecycle ?? action?.kind === "start_project";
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
        <SectionsMenu />
        {current && (!row || canOpen(row)) && (
          <a id="openProject" className="button" href={address(current)}>
            Open
          </a>
        )}
      </div>
      <div className="settingsFacts small">
        <section id="starts" ref={startsSection} tabIndex={-1} aria-label="Ticket starts now">
          {fresh && !admission && <p id="missingStarts">{unreported}</p>}
          <dl>
            <dt className="visuallyHidden">Tickets</dt>
            <dd>
              {admission
                ? showsPolicy
                  ? `${admission.activeItemIds.length} open ${admission.activeItemIds.length === 1 ? "ticket" : "tickets"}`
                  : capacity(admission)
                : unknown}
            </dd>
            {!showsPolicy && (
              <>
                <dt className="visuallyHidden">Mode</dt>
                <dd>{admission ? policy(admission) : unknown}</dd>
              </>
            )}
            <dt className="visuallyHidden">Status</dt>
            <dd>{waitingForSetup ? "New tickets wait for approval" : board || checking ? status : unknown}</dd>
          </dl>
        </section>
        {fresh && board ? (
          <>
            <span>Board updated at {when(board.asOf, now)}</span>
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
          </>
        ) : (
          !late && <span>{board ? `As of ${clock(board.asOf)}.` : <Skeleton />}</span>
        )}
      </div>
      {late && !(fresh && board) && (
        <Notice>
          {"problem" in connection && connection.problem && PROBLEMS[connection.problem]}{" "}
          {board && `Old board answer from ${when(board.asOf, now)}.`}
          <button id="retryBoard" type="button" onClick={controller.retryBoard}>
            Retry
          </button>
        </Notice>
      )}
      {row && !pending && (row.state !== "ready" || row.problem) && <p>{words.projectText(row, closed)}</p>}
      <ListStatus {...{ projects, snapshot, now }} />
      {!loadingSettings && (waitingForSetup || buildFailed) && (
        <div className={`warning row wrap settingsNotice${buildFailed ? " failed" : ""}`} role="status">
          <div className="grow">
            <strong>
              {buildFailed
                ? `${currentEnvironment?.run === "machine" ? "Environment" : "Sandbox"} build failed.`
                : "Setup needs approval."}
            </strong>
            <p className="small">
              {buildFailed ? buildAdvice(currentEnvironment) : "Review the steps to allow new tickets."}
            </p>
          </div>
          <button type="button" onClick={() => jump(buildFailed ? "project-options" : "setup-proposal")}>
            {buildFailed ? "View setup" : "Review setup"}
          </button>
        </div>
      )}
      <div className="settingsColumns">
        <div className="settingsCards">
          <Options
            key={current}
            projectId={current}
            loading={loadingSettings}
            trackerFacts={
              <section
                className={
                  queue.queue?.projectId === current && queue.readAt === undefined && !queue.failed && fresh
                    ? "old"
                    : undefined
                }
                id="tracker"
                aria-label="Tracker"
                tabIndex={-1}
              >
                <dl>
                  <div className="settingLine">
                    <dt className="settingLabel">Sync</dt>
                    <dd className="settingField">
                      <div className="settingValue">
                        <span className="grow">
                          {!late && !queue.queue && !queue.failed ? (
                            <Skeleton />
                          ) : syncReason ? (
                            unknownFact(sync, syncReason)
                          ) : (
                            sync
                          )}
                        </span>
                        {later && !busy && <span className="small">Try again at {clock(later)}</span>}
                        {(source || queue.failed) && (
                          <button
                            type="button"
                            aria-disabled={syncDisabled}
                            onClick={syncDisabled ? undefined : controller.refreshQueue}
                          >
                            {busy ? "Syncing…" : queue.failed ? "Retry" : "Sync now"}
                          </button>
                        )}
                      </div>
                    </dd>
                  </div>
                </dl>
              </section>
            }
            board={board}
            rows={list?.state === "listed" ? list.rows : []}
            row={row}
            currentEnvironment={currentEnvironment}
            environmentBuild={matchingEnvironment?.environmentBuild}
            environmentReadFailed={!matchingEnvironment || !!environment?.readFailed}
            environmentPending={!!environment?.cached}
            projects={projects}
            request={request}
            fresh={fresh}
            blocked={!!blocked || pending || !!previous}
            changing={!!changing}
          />
          <ControlResult {...{ projects, snapshot, heading }} />
          <section className="surface settingsCard" id="setup" tabIndex={-1}>
            <FoldTitle
              title="Project details"
              summary={[repository?.split("/").at(-1), setup?.baseBranch].filter(Boolean).join(" · ")}
              open={detailsOpen}
              controls="setup-fields"
              toggle={() => setDetailsOpen(!detailsOpen)}
            />
            <dl className="settingsFields" id="setup-fields" hidden={!detailsOpen}>
              <Fact label="Repository">
                {url ? (
                  <a className="purple" href={url}>
                    {repository}
                  </a>
                ) : (
                  (repository ?? missing)
                )}
              </Fact>
              <Fact label={linearTeam ? "Initial team" : "Linear team"}>{linearTeam ?? missing}</Fact>
              {setup && (
                <>
                  <Fact label="Base branch">{setup.baseBranch}</Fact>
                  <Fact label="Initial work type" note="From when the project was added.">
                    {workTypeName(setup.workType)}
                  </Fact>
                </>
              )}
            </dl>
          </section>
          {list?.state === "listed" && hasNoControl(list) && <Notice>{NO_CONTROL}</Notice>}
          {action && (
            <section
              className="surface settingsCard lifecycle"
              id={`entry-${current}`}
              tabIndex={-1}
              ref={sending ? focus : undefined}
            >
              <FoldTitle
                title={verb}
                summary={row && words.projectLook(row.state)}
                open={lifecycleOpen}
                controls="lifecycle-fields"
                toggle={() => setLifecycle(!lifecycleOpen)}
              />
              <div className="settingsFields" id="lifecycle-fields" hidden={!lifecycleOpen}>
                <Line label="Ticket starts">
                  <div>
                    <button
                      type="button"
                      key={action.revision}
                      disabled={
                        !!blocked ||
                        pending ||
                        !!previous ||
                        !!changing ||
                        !(canAsk(control) || control.state === "asking")
                      }
                      aria-label={`${verb} ${name}`}
                      onClick={() => projects.ask(action, name)}
                    >
                      {sending ? "Sending…" : verb}
                    </button>
                  </div>
                  <p className="small">
                    {action.kind === "stop_project"
                      ? "No new tickets start. You can still read the project and start it again."
                      : "The project’s programs start and tickets can start again."}
                  </p>
                  {closed && <Notice>{words.projectClosed(closed)}</Notice>}
                </Line>
              </div>
            </section>
          )}
        </div>
        <SectionsIndex />
      </div>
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
