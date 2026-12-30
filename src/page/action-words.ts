// What the page says about something the owner pressed. Pure, so that the words can be tested without a browser.
import { reasonText } from "@acharapakha/factory-client/words";
import type { TicketAction as Action } from "../actions.ts";
import { mayStop, type RequestNow, type Sent } from "./presses.ts";

type Told = Pick<Sent, "action" | "outcome" | "again" | "request" | "acceptedAt">;

const SENDING: Readonly<Record<Action["kind"], string>> = {
  approve: "Sending your approval…",
  reject: "Sending your rejection…",
  send_back: "Sending the change back…",
  start: "Asking the factory to start it. It reads the ticket first, which can take a minute…",
  stop: "Stopping this agent…",
  take_over: "Waiting for the factory to hand over the work…",
  report: "Sending your report…",
  direction: "Sending your direction…",
  answer: "Sending your answer…",
  resume: "Asking the factory to let it go on…",
  cancel: "Asking the factory to cancel it…",
  ask: "Sending your question…",
  instruct: "Sending your instruction…",
};

const DONE: Readonly<Record<Exclude<Action["kind"], "report" | "direction">, string>> = {
  approve: "Approved. The factory ships the change and merges it when the checks are green.",
  reject: "Rejected. Nothing of this change is merged, and the work on this ticket ends.",
  send_back: "Sent back. The agent goes on from this change with your words, and then the factory asks you again.",
  start: "Started.",
  stop: "Stop request confirmed. Check the run’s status before resuming.",
  take_over: "Taken over.",
  answer: "Answer recorded.",
  resume: "It goes on as soon as an agent is free.",
  cancel: "Cancelled. The factory ends what is still running for it.",
  ask: "Question recorded.",
  instruct: "Recorded. The agent reads it at its next turn.",
};

/** The codes of the contract that an action can meet. */
const REFUSED: Readonly<Record<string, string>> = {
  unsupported: "This factory doesn’t offer that action here. Use the terminal.",
  invalid_request: "The factory doesn't accept this request. Reload the page and try again.",
  stale_revision: "It has changed since this page showed it. Look at what stands here now, then decide again.",
  attempt_superseded: "Another agent has taken over meanwhile. Send it again.",
  access_denied: "The factory doesn't have this for the board any more, or doesn't allow it.",
  unauthenticated: "The factory no longer accepts the board's login. Stop the factory and start it again.",
  approval_code_required:
    "This factory asks for a one-time code with each approval, and the board can't take one yet. Approve it in the terminal.",
  writer_finished: "No agent is writing on this ticket at the moment, so nobody can read an instruction.",
  quarantined: "The text holds something that looks like a login or a private value. Take it out and send it again.",
  scan_timeout: "The check for secrets took too long. Send it again.",
  rate_limited: "The factory gets too many requests at the moment. Try again in a minute.",
  unroutable: "This project takes no work at the moment. Is it stopped?",
  IDEMPOTENCY_CONFLICT: "This press was already used for something else. Press the button again.",
  not_sent: "The board got no usable answer from the factory, so it sent nothing. Try again in a minute.",
  signed_out: "Your session has ended. Sign in again.",
};

/** Reasons of a refusal that speak of a command. Here the owner has a button. */
const REASONS: Readonly<Record<string, string>> = {
  writer_finished: REFUSED.writer_finished ?? "",
};

const TAKEOVER: Readonly<Record<string, string>> = {
  ticket_taken_over: "The owner took over this ticket, so the factory can’t start it again.",
  takeover_under_way: "A takeover is in progress, so repeat Take over to finish it.",
  takeover_pending_shipment: "Wait for shipping to finish before taking over.",
  takeover_requires_end: "The factory can’t hand over this ticket in its current state.",
};

const REQUEST: Readonly<Record<RequestNow, string>> = {
  waits: "The request still waits. Decide it on the ticket's page, where the whole change has to stand.",
  changed: "Another request stands in its place now.",
  gone: "The request no longer waits.",
  unknown: "Whether the request still waits is unknown, too.",
};
const WHAT: Readonly<Record<Action["kind"], string>> = {
  approve: "your approval",
  reject: "your rejection",
  send_back: "your request to change it",
  start: "your request to start it",
  stop: "your request to stop the agent",
  take_over: "your request to take over",
  report: "your report",
  direction: "your direction",
  answer: "your answer",
  resume: "your request to let it go on",
  cancel: "your cancellation",
  ask: "your question",
  instruct: "your instruction",
};
/** Names what it repeats, because its own button can be gone or say something else by now. */
export const againLabel = ({ kind }: Action): string => `Send ${WHAT[kind]} again`;

const STOP =
  "If you stop waiting, that doesn't take it back. The factory may still carry it out, and a new press may count as well.";

/** What became of a press, and what it means to stop waiting for it wherever that is possible. */
export function outcomeText(told: Told, now: number): string {
  const { outcome, request } = told;
  const pending = outcome === "sending" || outcome.state === "accepted";
  const text = [stateText(told, now), pending && request && REQUEST[request]].filter(Boolean).join(" ");
  return mayStop(told, now) ? `${text} ${STOP}` : text;
}

function stateText(told: Told, now: number): string {
  const { action, outcome, again, request, acceptedAt } = told;
  const what = WHAT[action.kind];
  if (outcome === "sending") return SENDING[action.kind];
  switch (outcome.state) {
    case "done":
      if (action.kind === "take_over" && !outcome.kept)
        return "Taken over. No folder with kept work was named. To ask again, repeat the takeover in the terminal.";
      if (action.kind === "report") return `Reported “${action.outcome}”. The factory checks the step separately.`;
      if (action.kind === "direction")
        return action.choice === "decline" ? "Direction declined." : `Direction ${action.choice} recorded.`;
      return outcome.already ? "This ticket is already at work. Nothing new was started." : DONE[action.kind];
    case "accepted":
      if (action.kind === "stop" && !mayStop(told, now))
        return "Stopping this agent… Waiting for the factory to confirm.";
      return mayStop(told, now)
        ? `The factory has had ${what} for ${Math.floor((now - (acceptedAt ?? now)) / 60_000)} min and has not carried it out. Check that its worker runs. This page goes on asking.`
        : `The factory has ${what}, but has not carried it out yet. This page shows when it does.`;
    case "refused": {
      const { code, reason } = outcome;
      if (action.kind === "ask" && reason === "already_answering") return "The agent is already answering a question.";
      const refusal = reason && Object.hasOwn(TAKEOVER, reason) && TAKEOVER[reason];
      if (refusal) return refusal;
      if (action.kind === "take_over" && code === "invalid_request")
        return "The handover didn’t finish, so check the ticket before trying again.";
      // A reason without words comes back as it is.
      const words = reason === undefined ? undefined : (REASONS[reason] ?? reasonText(reason));
      const why =
        words !== undefined && words !== reason
          ? words
          : (REFUSED[code] ?? `The factory gives no reason that this page knows (${reason ?? code}).`);
      return `Refused, so nothing was done. ${why}`;
    }
    case "unknown":
      if (!again && !request) return `It is not known whether the factory got ${what}. This page goes on asking.`;
      return again
        ? `It is not known whether the factory got ${what}. This page goes on asking. Sent again, it counts only once.`
        : `It is not known whether the factory got ${what}. ${REQUEST[request ?? "unknown"]}`;
  }
}

export const RISK =
  "The factory can't find the workflow of this work, so it can't stop it. It may still run and publish changes. End it only if you accept that.";

export const TEXT_LIMIT = 16_000;
export const HEARD = {
  pending: "Not read yet",
  received: "The agent has read it",
  cancelled: "The agent never read it",
};
