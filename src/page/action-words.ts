// What the page says about something the owner pressed. Pure, so that the words can be tested without a browser.
import { reasonText } from "@acharapakha/factory-client/words";
import type { Action } from "../actions.ts";
import type { RequestNow, Sent } from "./presses.ts";

type Told = Pick<Sent, "action" | "outcome" | "again" | "request" | "acceptedAt">;

const SENDING: Readonly<Record<Action["kind"], string>> = {
  approve: "Sending your approval…",
  reject: "Sending your rejection…",
  send_back: "Sending the change back…",
  start: "Asking the factory to start it. It reads the ticket first, which can take a minute…",
  resume: "Asking the factory to let it go on…",
  cancel: "Asking the factory to cancel it…",
  instruct: "Sending your instruction…",
};

const DONE: Readonly<Record<Action["kind"], string>> = {
  approve: "Approved. The factory ships the change and merges it when the checks are green.",
  reject: "Rejected. Nothing of this change is merged, and the work on this ticket ends.",
  send_back: "Sent back. The agent goes on from this change with your words, and then the factory asks you again.",
  start: "Started.",
  resume: "It goes on as soon as an agent is free.",
  cancel: "Cancelled. The factory ends what is still running for it.",
  instruct: "Recorded. The agent reads it at its next turn.",
};

/** The codes of the contract that an action can meet. */
const REFUSED: Readonly<Record<string, string>> = {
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
  signed_out: "Your session has ended. Sign in again.",
};

/** Reasons of a refusal that speak of a command. Here the owner has a button. */
const REASONS: Readonly<Record<string, string>> = {
  writer_finished: REFUSED.writer_finished ?? "",
};

const REQUEST: Readonly<Record<RequestNow, string>> = {
  waits: "The request still waits. Decide it on the ticket's page, where the whole change has to stand.",
  changed: "Another request stands in its place now.",
  gone: "The request no longer waits.",
  unknown: "Whether the request still waits is unknown, too.",
};
/** After this the factory should long have carried it out. */
export const LONG_MS = 5 * 60_000;
const STOP = "If you stop waiting, you can press the button again. Both can then count.";

export function outcomeText({ action, outcome, again, request, acceptedAt }: Told, now: number): string {
  if (outcome === "sending") return SENDING[action.kind];
  switch (outcome.state) {
    case "done":
      return outcome.already ? "This ticket is already at work. Nothing new was started." : DONE[action.kind];
    case "accepted": {
      const waited = acceptedAt === undefined ? 0 : now - acceptedAt;
      return waited < LONG_MS
        ? "The factory has it, but has not carried it out yet. This page shows when it does."
        : `The factory has had it for ${Math.floor(waited / 60_000)} min and has not carried it out. Check that its worker runs. This page goes on asking. ${STOP}`;
    }
    case "refused": {
      const { code, reason } = outcome;
      // A reason without words comes back as it is.
      const words = reason === undefined ? undefined : (REASONS[reason] ?? reasonText(reason));
      const why =
        words !== undefined && words !== reason
          ? words
          : (REFUSED[code] ?? `The factory gives no reason that this page knows (${reason ?? code}).`);
      return `Refused, so nothing was done. ${why}`;
    }
    case "unknown":
      return again
        ? `It is not known whether the factory got this. This page goes on asking. Sent again, it counts only once. ${STOP}`
        : `It is not known whether the factory got this. ${REQUEST[request ?? "unknown"]}`;
  }
}
