import { useLayoutEffect, useState } from "react";
import type { RunRow } from "../../runs.ts";
import { stopButton, ticketRuns } from "../shell/ticket-commands.ts";
import { Dialog, Notice } from "../ui/controls.tsx";
import type { Controls } from "./Dock.tsx";

export function StopAgent({
  run,
  multiple,
  pending,
  controller,
  state,
  itemId,
  fresh,
}: Controls & { run: RunRow; multiple?: boolean }) {
  const [asked, ask] = useState(false);
  const { runId, ticket } = run;
  const button = stopButton(state, fresh, run, multiple);
  useLayoutEffect(() => {
    if (pending?.action.kind === "stop" && pending.action.runId === runId) {
      pending.take();
      ask(true);
    }
  }, [pending, runId]);
  if (!button) return <span>Check the run in the terminal.</span>;
  const { action, disabled, stopping, label } = button;
  if (stopping) return <span className="orange">{label}</span>;
  return (
    <>
      <button type="button" disabled={disabled} onClick={() => ask(true)}>
        {label}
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
  const { runs, canStop } = ticketRuns(props.state, props.itemId, props.fresh);
  if (!runs.length) return null;
  if (!canStop) return <p>To stop an agent, use the terminal.</p>;
  return runs.map((run) => <StopAgent key={run.runId} {...props} run={run} multiple={runs.length > 1} />);
}
