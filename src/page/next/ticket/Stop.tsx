import { useState } from "react";
import { isId } from "../../ids.ts";
import { actionKey, busyFor, isStarted } from "../../presses.ts";
import { type RunRow, runsOf, WORKING } from "../../runs.ts";
import { Dialog, Notice } from "../ui/controls.tsx";
import type { Controls } from "./Dock.tsx";

export function StopAgent({
  run,
  multiple,
  controller,
  state,
  itemId,
  fresh,
}: Controls & { run: RunRow; multiple?: boolean }) {
  const [asked, ask] = useState(false);
  const { runId, ticket } = run;
  const action = { kind: "stop", itemId, runId } as const;
  const last = state.sent[actionKey(action)];
  if (!isId(runId) || !isId(itemId)) return <span>Check the run in the terminal.</span>;
  if (last && (last.outcome === "sending" || last.outcome.state === "accepted" || isStarted(last)))
    return <span className="orange">Stopping…</span>;
  const disabled = !fresh || busyFor(state.sent, itemId)(action);
  return (
    <>
      <button type="button" disabled={disabled} onClick={() => ask(true)}>
        Stop agent{multiple && ` · ${runId}`}
      </button>
      {asked && (
        <Dialog title={`Stop agent · ${ticket}?`} close={() => ask(false)}>
          <div className="stack">
            <p>
              Stop only run <bdi>{runId}</bdi>. The ticket stays open. You can resume later, but the agent may have to
              start this step again and lose unfinished work.
            </p>
            {!fresh && <Notice>Out of date. Wait for a fresh board.</Notice>}
            <div className="row">
              <button
                type="button"
                className="primary"
                disabled={disabled}
                onClick={() => {
                  controller.act(action, itemId);
                  ask(false);
                }}
              >
                Stop agent
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function TicketStops(props: Controls) {
  const {
    state: { connection, live },
    itemId,
    fresh,
  } = props;
  if (connection.state !== "shown") return null;
  const runs = runsOf(connection.board, fresh).running.filter(
    (run) =>
      run.itemId === itemId &&
      !(live.state === "read" && live.activity.runId === run.runId && !WORKING.includes(live.activity.phase)),
  );
  if (!runs.length) return null;
  if (!connection.board.operations?.includes("StopWork")) return <p>To stop an agent, use the terminal.</p>;
  return runs.map((run) => <StopAgent key={run.runId} {...props} run={run} multiple={runs.length > 1} />);
}
