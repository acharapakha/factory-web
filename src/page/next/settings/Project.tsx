import * as words from "@acharapakha/factory-client/words";
import { useLayoutEffect, useRef, useState } from "react";
import type { ControlProject, Starts } from "../../../actions.ts";
import type { Admission, Board } from "../../../reads.ts";
import { WAITING_FOR_STARTS } from "../../controller.ts";
import { useKeptPlace } from "../../kept-place.ts";
import { PROBLEMS } from "../../parts.tsx";
import { canAsk } from "../../project-presses.ts";
import { canChangeStarts, canOpen, controlOf, hasNoControl, isOld, NO_CONTROL } from "../../project-words.ts";
import { syncTiming } from "../../queue-rules.ts";
import { clock, isFresh } from "../../view.ts";
import { Count } from "../ui/Count.tsx";
import { Dialog, Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { address } from "./Addition.tsx";
import type { ProjectProps } from "./Factory.tsx";
import { capacity, github, policy, starts, tracker, unreadableStarts, when } from "./facts.ts";
import { ControlResult, ListStatus, Pill } from "./Status.tsx";

function StartSettings({
  admission: current,
  previous,
  operations,
  retry,
  sending,
  disabled,
  change,
  status,
  projectId,
}: {
  admission: Admission | undefined;
  previous: Admission | undefined;
  operations: Board["operations"];
  retry: () => void;
  sending: ControlProject["kind"] | undefined;
  disabled: boolean;
  change: (action: Starts) => void;
  status: string;
  projectId: string;
}) {
  const [editedMode, setMode] = useState<Admission["mode"]>();
  const [editedLimit, setLimit] = useState<string>();
  const admission = current ?? previous;
  if (!admission)
    return (
      <div className="row wrap">
        <p>Starts couldn't be read.</p>
        <button type="button" onClick={retry}>
          Retry
        </button>
      </div>
    );
  const mode = editedMode ?? admission.mode;
  const limit = editedLimit ?? String(admission.maxOpen);
  const maxOpen = Number(limit);
  const changed = mode !== admission.mode || maxOpen !== admission.maxOpen;
  if (editedMode === admission.mode) setMode(undefined);
  if (editedLimit !== undefined && maxOpen === admission.maxOpen) setLimit(undefined);
  const valid = Number.isInteger(maxOpen) && maxOpen >= 1 && maxOpen <= 2147483647;
  const { draining } = admission;
  const editable = operations?.includes("SetAdmission");
  return (
    <>
      <dl>
        <dt>Tickets</dt>
        <dd>
          {current ? (
            capacity(current)
          ) : (
            <Count inline="text" value="?" reason={WAITING_FOR_STARTS}>
              Unknown
            </Count>
          )}
        </dd>
        <dt>Status</dt>
        <dd>{status}</dd>
        {!editable && current && (
          <>
            <dt>Mode</dt>
            <dd>{policy(admission)}</dd>
            <dt>Open tickets at most</dt>
            <dd>{admission.maxOpen}</dd>
          </>
        )}
      </dl>
      {editable && (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (disabled || !valid || !changed) return;
            change({ kind: "set_starts", projectId, mode, maxOpen });
          }}
        >
          <dl>
            <dt>Mode</dt>
            <dd>
              <div className="switch">
                {(["auto", "manual"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={mode === value}
                    onClick={() => {
                      if (mode !== value) setMode(value);
                    }}
                  >
                    {value === "auto" ? "Automatic" : "Manual"}
                  </button>
                ))}
              </div>
            </dd>
            <dt>
              <label htmlFor="maxOpen">Open tickets at most</label>
            </dt>
            <dd className="row wrap">
              <input
                type="number"
                id="maxOpen"
                min="1"
                max="2147483647"
                required
                value={limit}
                onChange={(event) => setLimit(event.target.value)}
              />
              <button
                type="submit"
                className="primary"
                disabled={!valid}
                aria-disabled={disabled || !changed || undefined}
              >
                {sending === "set_starts" ? "Saving…" : "Save"}
              </button>
            </dd>
          </dl>
        </form>
      )}
      {operations?.includes("DrainAdmission") && (
        <div className="row wrap drain">
          <button
            type="button"
            aria-disabled={disabled}
            onClick={() => {
              if (!disabled) change({ kind: draining ? "open_starts" : "close_starts", projectId });
            }}
          >
            {sending === "open_starts" || sending === "close_starts"
              ? "Sending…"
              : draining
                ? "Open new starts"
                : "Close new starts"}
          </button>
          <p>Work under way goes on and the mode and limit stay the same.</p>
        </div>
      )}
    </>
  );
}

export function Project({ projects, controller, snapshot, current, state }: ProjectProps) {
  const { connection, now, queue } = state;
  const { control, list, awaitingList } = snapshot;
  const board = connection.state === "shown" ? connection.board : undefined;
  const fresh = connection.state === "shown" && isFresh(connection, now);
  const previous = connection.state === "shown" ? connection.previousAdmission : undefined;
  const old = isOld(snapshot, now);
  const pending = awaitingList.includes(current);
  const row = list?.state === "listed" ? list.rows.find((r) => r.projectId === current) : undefined;
  const name = row?.name ?? (current || "Project");
  const { repository, linearTeam, setup } = row ?? {};
  const url = repository && github(repository);
  const missing = <span className="muted">The factory doesn't tell the board.</span>;
  const action = row && controlOf(row);
  const stops = action?.kind === "stop_project";
  const verb = stops ? "Stop project" : "Start project";
  const closed = list?.state === "listed" ? list.closedBecause : undefined;
  const heading = useRef<HTMLHeadingElement>(null);
  const place = useKeptPlace("#starts, #retryBoard", heading);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    scrollTo(0, 0);
    return () => projects.answer(false);
  }, [projects]);
  const { busy, later, source } = syncTiming(current, queue, now);
  const syncDisabled = busy || !!later;
  const controlDisabled = !!closed || old || pending || !(canAsk(control) || control.state === "asking");
  const back = (
    <div>
      <a href="#settings" className="link">
        <Icon name="back" />
        All projects
      </a>
    </div>
  );
  if ("problem" in connection && connection.problem === "no_project")
    return (
      <div className="projectSettings stack">
        {back}
        <h2 ref={heading} tabIndex={-1}>
          Project not found
        </h2>
        <Notice>{PROBLEMS.no_project}</Notice>
      </div>
    );
  return (
    <div className="projectSettings stack" {...place}>
      {back}
      <div className="row wrap">
        <h2 ref={heading} tabIndex={-1}>
          {name}
        </h2>
        <Pill {...{ old, row, pending }} />
        <span className="grow" />
        {current && (!row || canOpen(row)) && (
          <a className="button" href={address(current)}>
            Open
          </a>
        )}
      </div>
      {row && !pending && (row.state !== "ready" || row.problem) && <p>{words.projectText(row, closed)}</p>}
      <ListStatus {...{ snapshot, now }} />
      {fresh && board ? (
        <p className="small">Board updated at {when(board.asOf, now)}</p>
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
      <section className="surface pad stack">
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
          <dt>Linear team</dt>
          <dd>{linearTeam ?? missing}</dd>
          {!setup && (
            <>
              <dt>Agents</dt>
              <dd>{missing}</dd>
            </>
          )}
        </dl>
        {setup && (
          <>
            <h3>When it was added</h3>
            <dl>
              <dt>Model</dt>
              <dd>{setup.model}</dd>
              <dt>Effort</dt>
              <dd>{setup.effort}</dd>
              <dt>Kind of work</dt>
              <dd>{setup.workType}</dd>
              <dt>Base branch</dt>
              <dd>{setup.baseBranch}</dd>
            </dl>
            <p className="muted">The factory doesn't tell the board the order of its agents.</p>
          </>
        )}
      </section>
      <section className="surface pad stack">
        <h2>Tracker</h2>
        <dl>
          <dt>Status</dt>
          <dd>{board ? tracker(current, queue, now) : "Tracker couldn't be read."}</dd>
          {source && (
            <>
              <dt>Tickets</dt>
              <dd className="row wrap">
                <button
                  type="button"
                  aria-disabled={syncDisabled}
                  onClick={syncDisabled ? undefined : controller.refreshQueue}
                >
                  {busy ? "Syncing…" : "Sync now"}
                </button>
                {later && !busy && <span>Try again at {clock(later)}</span>}
              </dd>
            </>
          )}
        </dl>
      </section>
      <section className="surface pad stack" id="starts" tabIndex={-1}>
        <h2>Starts</h2>
        <StartSettings
          admission={board?.admission}
          previous={previous}
          operations={row && canChangeStarts(row) ? board?.operations : undefined}
          retry={controller.retryBoard}
          sending={control.state === "sending" ? control.press.action.kind : undefined}
          status={
            pending || previous
              ? "Refreshing…"
              : old || (!row && list?.state !== "older")
                ? unreadableStarts
                : starts(row?.state, board?.admission)
          }
          projectId={current}
          disabled={!fresh || !board?.admission || old || !canAsk(control)}
          change={(action) => projects.changeStarts(action, name)}
        />
      </section>
      {list?.state === "listed" && hasNoControl(list) && <Notice>{NO_CONTROL}</Notice>}
      {action && (
        <section className="surface pad stack lifecycle">
          <h2>{verb}</h2>
          <p>
            {stops
              ? "The project stays readable but starts no tickets until you start it again."
              : "The project's programs start and tickets can start again."}
          </p>
          {closed && <Notice>{words.projectClosed(closed)}</Notice>}
          <div>
            <button
              type="button"
              data-action={action.revision}
              className={stops ? "red" : ""}
              aria-disabled={controlDisabled}
              aria-label={`${verb} ${name}`}
              data-palette=""
              onClick={controlDisabled ? undefined : () => projects.ask(action, name)}
            >
              {control.state === "sending" && "revision" in control.press.action ? "Sending…" : verb}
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
