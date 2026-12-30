import type { TicketAction } from "../../../actions.ts";
import { approvalKey, type BoardSnapshot } from "../../controller.ts";
import { isId } from "../../ids.ts";
import { lanesOf } from "../../lanes.ts";
import { actionKey, busyFor, isStarted } from "../../presses.ts";
import { type RunRow, runsOf, WORKING } from "../../runs.ts";
import { type Card, isFresh, itemOf, obstacle } from "../../view.ts";
import { canStart, startOf } from "../board/model.ts";

export type RunAction = Extract<TicketAction, { kind: "resume" | "cancel" | "start" }>;
type Action =
  | RunAction
  | Extract<TicketAction, { kind: "stop" }>
  | { kind: "approve" | "send_back"; request: number; approvalId: string; digest: string }
  | { kind: "instruct"; runId: string; revision: string }
  | { kind: "pull"; url: string };

export interface TicketCommand {
  label: string;
  action: Action;
  disabled?: boolean;
}

export type Wish = { itemId: string; action: Action };

export function canRestart(state: BoardSnapshot, card: Card, onBoard: boolean, fresh: boolean) {
  const open = card.itemId === state.itemId;
  if ((open && !onBoard) || (!card.start && !state.sent[actionKey({ kind: "start", ticket: card.ticket })]))
    return true;
  if (state.connection.state !== "shown") return false;
  const { board } = state.connection;
  const { rows, coverage } = lanesOf(board, state.queue, state.now, fresh);
  const row = rows.find((r) => r.itemId === card.itemId);
  return !!row && (open ? canStart(row, board, state.queue, coverage) : !!startOf(row, board, state, coverage, fresh));
}

export function runDisabled({ sent }: BoardSnapshot, fresh: boolean, action: RunAction) {
  return !fresh || busyFor(sent, action.kind === "start" ? action.ticket : action.itemId)(action);
}

export function writerFor({ told, itemId }: BoardSnapshot, card: Card) {
  return card.itemId === itemId && card.state !== "taken_over" && told.state === "read" && told.talk.writer;
}

export function ticketRuns({ connection, live }: BoardSnapshot, itemId: string, fresh: boolean) {
  if (connection.state !== "shown") return { runs: [], canStop: false };
  const runs = runsOf(connection.board, fresh).running.filter(
    (run) =>
      run.itemId === itemId &&
      !(live.state === "read" && live.activity.runId === run.runId && !WORKING.includes(live.activity.phase)),
  );
  return { runs, canStop: connection.board.operations?.includes("StopWork") };
}

export function stopButton({ sent }: BoardSnapshot, fresh: boolean, { itemId, runId }: RunRow, multiple = false) {
  if (!isId(runId) || !isId(itemId)) return;
  const action = { kind: "stop", itemId, runId } as const;
  const last = sent[actionKey(action)];
  const stopping = last && (last.outcome === "sending" || last.outcome.state === "accepted" || isStarted(last));
  const label = stopping ? "Stopping…" : multiple ? `Stop agent · ${runId}` : "Stop agent";
  return { action, stopping, label, disabled: !!stopping || !fresh || busyFor(sent, itemId)(action) };
}

export function ticketCommands(state: BoardSnapshot, itemId: string, onBoard: boolean, request = 1): TicketCommand[] {
  const { connection, now } = state;
  if (connection.state !== "shown") return [];
  const fresh = isFresh(connection, now);
  const { board } = connection;
  const { card, open } = itemOf(board, itemId, now, fresh);
  const rows: TicketCommand[] = [];
  const approval = open[request - 1];
  if (approval) {
    const target = { request, approvalId: approval.approvalId, digest: approval.scopeDigest };
    const action = { kind: "approve", ...target } as const;
    const asked = state.approvals[approvalKey(target.approvalId, target.digest)];
    const detail = asked?.state === "read" ? asked.detail : undefined;
    const blocked = detail ? !!obstacle(approval, detail, fresh) : !fresh || !approval.decidable;
    const disabled = asked?.state === "unreadable" || blocked || busyFor(state.sent, itemId)(action);
    rows.push({ label: "Review and approve…", action, disabled });
    if (!detail || detail.returns?.state === "possible")
      rows.push({ label: "Send back…", action: { kind: "send_back", ...target }, disabled });
  }
  if (!card) return rows;
  const writer = writerFor(state, card);
  if (writer) rows.push({ label: "Tell the agent…", action: { kind: "instruct", ...writer } });
  const { runs, canStop } = ticketRuns(state, itemId, fresh);
  if (canStop && fresh) {
    for (const run of runs) {
      const button = stopButton(state, fresh, run, runs.length > 1);
      if (button)
        rows.push({
          label: button.stopping ? button.label : `${button.label}…`,
          action: button.action,
          disabled: button.disabled,
        });
    }
  }
  if (card.resume && !runDisabled(state, fresh, card.resume)) rows.push({ label: "Resume…", action: card.resume });
  if (card.start && canRestart(state, card, onBoard, fresh) && !runDisabled(state, fresh, card.start))
    rows.push({ label: "Start again…", action: card.start });
  if (card.pullRequest?.url)
    rows.push({ label: "Open pull request", action: { kind: "pull", url: card.pullRequest.url } });
  if (card.cancel)
    rows.push({ label: "Cancel run…", action: card.cancel, disabled: runDisabled(state, fresh, card.cancel) });
  return rows;
}

export function offered(commands: TicketCommand[], action: Action) {
  return commands.some((c) => !c.disabled && JSON.stringify(c.action) === JSON.stringify(action));
}
