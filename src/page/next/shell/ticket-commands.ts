import type { TicketAction } from "../../../actions.ts";
import type { BoardSnapshot } from "../../controller.ts";
import { isId } from "../../ids.ts";
import { lanesOf } from "../../lanes.ts";
import { actionKey, busyFor, isStarted } from "../../presses.ts";
import { type RunRow, runsOf, WORKING } from "../../runs.ts";
import { askedOn, type Card, isFresh, itemOf } from "../../view.ts";
import { canStart, startOf } from "../board/model.ts";

export type RunAction = Extract<TicketAction, { kind: "resume" | "cancel" | "start" }>;
type WishAction =
  | RunAction
  | Extract<TicketAction, { kind: "stop" | "take_over" }>
  | { kind: "instruct"; runId: string; revision: string };

export interface TicketCommand {
  label: string;
  action: WishAction | { kind: "review" } | { kind: "pull"; url: string };
  disabled?: boolean;
  reason?: string;
}

export type Ticket = { key: string; itemId?: string };
export type Wish = { ticket: Ticket; action: WishAction; offered: (state: BoardSnapshot, onBoard: boolean) => boolean };
export type Pending = { action: WishAction; take: () => void };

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

export function takeoverButton(state: BoardSnapshot, fresh: boolean, itemId: string, status: string) {
  if (state.connection.state !== "shown" || ["delivered", "closed", "taken_over"].includes(status)) return;
  const action = { kind: "take_over", itemId } as const;
  const last = state.sent[actionKey(action)];
  const reason = !fresh
    ? "Wait for a fresh board."
    : !state.connection.board.operations?.includes("TakeOverWork")
      ? "The factory does not offer takeover here."
      : status === "unknown"
        ? "The ticket’s current state is unknown."
        : last?.outcome === "sending" || last?.outcome.state === "accepted" || last?.outcome.state === "done"
          ? "Waiting for the handoff."
          : busyFor(state.sent, itemId)(action)
            ? "Wait for the current action to finish."
            : undefined;
  return { action, reason };
}

export function ticketCommands(state: BoardSnapshot, { key, itemId }: Ticket, onBoard: boolean): TicketCommand[] {
  const { connection, now } = state;
  if (connection.state !== "shown") return [];
  const fresh = isFresh(connection, now);
  const { board } = connection;
  if (!itemId) {
    const { rows, coverage } = lanesOf(board, state.queue, now, fresh);
    const row = rows.find((r) => !r.itemId && r.key === key);
    const action = row && startOf(row, board, state, coverage, fresh);
    return action ? [{ label: "Start…", action }] : [];
  }
  const { card, open } = itemOf(board, itemId, now, fresh);
  const rows: TicketCommand[] = [];
  if (open.length) rows.push({ label: "Review the change…", action: { kind: "review" } });
  const status = board.items.find((row) => row.status.itemId === itemId)?.status.status;
  const takeover = status && takeoverButton(state, fresh, itemId, status);
  if (takeover)
    rows.push({
      label: "Take over…",
      action: takeover.action,
      ...(takeover.reason && { disabled: true, reason: takeover.reason }),
    });
  if (!card) return rows;
  const writer = writerFor(state, card);
  if (writer && !askedOn(board, itemId))
    rows.push({ label: "Tell the agent…", action: { kind: "instruct", ...writer } });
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

export function offered(commands: TicketCommand[], action: TicketCommand["action"]) {
  return commands.some((c) => !c.disabled && JSON.stringify(c.action) === JSON.stringify(action));
}
