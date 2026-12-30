// What became of each press of a button. The only place that decides whether one is settled, and whether it may be sent
// again. Pure, so that every way through it can be tested without a browser.
import type { TicketAction as Action, Press as AnyPress, Outcome } from "../actions.ts";
import type { ApprovalDetail, Board, OpenApproval } from "../reads.ts";
import { runsOf } from "./runs.ts";
import { isFresh, obstacle, waiting } from "./view.ts";

type Press = AnyPress<Action>;

/** One press and what is known of it. */
interface Known {
  /** The item or the ticket that it is about. */
  readonly about: string;
  readonly action: Action;
  readonly commandId: string;
  readonly outcome: "sending" | Outcome;
  /** An earlier answer got lost, so the factory may have this already. */
  readonly doubt: boolean;
  /** Since when the factory has it without having carried it out. */
  readonly acceptedAt?: number;
  /** The page of its item or ticket has shown how it ended. */
  readonly read?: true;
  /** The board was read after the answer, so it shows what came of it. */
  readonly onBoard?: true;
  /** For a confirmed stop: the revision of its item on the first board that still showed the run at work. */
  readonly itemRevision?: string;
}
export type Presses = Readonly<Record<string, Known>>;

/** What the request that a decision is about does now. */
export type RequestNow = "waits" | "changed" | "gone" | "unknown";
export interface Sent extends Known {
  /** Whether the very same press may be sent once more. */
  readonly again: boolean;
  /** For a decision that can't be sent again, or whose request went before the factory settled it. */
  readonly request?: RequestNow;
}

/**
 * Of the presses with one key only one can be open. The same button gives the same key, whatever was typed. The three
 * answers to a request share one, because only one of them can count.
 */
export function actionKey(action: Action): string {
  if ("approvalId" in action) return `decide ${action.approvalId} ${action.digest}`;
  if (action.kind === "report") return `report ${action.stepId}`;
  if (action.kind === "answer") return `answer ${action.itemId} ${action.questionId}`;
  if (action.kind === "stop") return `stop ${action.itemId} ${action.runId}`;
  return `${action.kind} ${"itemId" in action ? action.itemId : action.ticket}`;
}

/** Nobody can say yet whether the factory carries it out. Until then no other press with its key is made. */
export const isOpen = ({ outcome }: Pick<Known, "outcome">): boolean =>
  outcome === "sending" || outcome.state === "accepted" || outcome.state === "unknown";

/**
 * The factory took this start or stop, and the board that is shown doesn't show yet what came of it. No other one is
 * needed.
 */
export const isStarted = ({ action, outcome, onBoard }: Pick<Known, "action" | "outcome" | "onBoard">): boolean =>
  (action.kind === "start" || action.kind === "stop") && outcome !== "sending" && outcome.state === "done" && !onBoard;
/**
 * A stop is confirmed when the run was told. While it prepares it can take minutes until it has ended. A run that is at
 * work at another revision of its item was stopped and resumed in between.
 */
function onBoardNow(known: Known, board: Board): Known {
  const { action, itemRevision } = known;
  if (action.kind !== "stop" || !runsOf(board, true).running.some(({ runId }) => runId === action.runId))
    return { ...known, onBoard: true };
  const revision = board.items.find(({ status }) => status.itemId === action.itemId)?.status.revision;
  if (revision === undefined || revision === itemRevision) return known;
  return itemRevision === undefined ? { ...known, itemRevision: revision } : { ...known, onBoard: true };
}
/** A board that is asked for now shows what came of these, but for a stop whose run is still at work. */
export const startsToRead = (presses: Presses): readonly string[] =>
  Object.values(presses).flatMap((each) => (isStarted(each) ? [each.commandId] : []));
export const boardRead = (presses: Presses, commandIds: readonly string[], board: Board): Presses =>
  Object.fromEntries(
    Object.entries(presses).map(([key, each]) => [
      key,
      commandIds.includes(each.commandId) ? onBoardNow(each, board) : each,
    ]),
  );

export const begun = (presses: Presses, { commandId, action }: Press, about: string): Presses => ({
  ...(action.kind === "resume" ? withoutStops(presses, action.itemId) : presses),
  [actionKey(action)]: { about, action, commandId, outcome: "sending", doubt: false },
});
/** A resumed run is at work again. Its ended stop is over, so it can be stopped once more. */
const withoutStops = (presses: Presses, itemId: string): Presses =>
  Object.fromEntries(
    Object.entries(presses).filter(
      ([, each]) => each.action.kind !== "stop" || each.action.itemId !== itemId || isOpen(each),
    ),
  );
export const repeated = (presses: Presses, key: string): Presses => {
  const known = presses[key];
  return known ? { ...presses, [key]: { ...known, outcome: "sending", doubt: true } } : presses;
};

/**
 * An answer to a press, or to the question about its receipt. After a lost answer only a receipt settles it: a refusal on
 * the way there says nothing about the first try.
 */
export function answered(presses: Presses, commandId: string, answer: Outcome, now: number): Presses {
  const [key, known] = Object.entries(presses).find(([, each]) => each.commandId === commandId) ?? [];
  if (key === undefined || !known || !isOpen(known)) return presses;
  const settles = answer.state === "done" || (answer.state === "refused" && (answer.receipt || !known.doubt));
  if (settles)
    return {
      ...presses,
      [key]: {
        ...known,
        outcome: answer,
        ...(known.action.kind === "stop" && { acceptedAt: known.acceptedAt ?? now }),
      },
    };
  if (answer.state === "accepted")
    return { ...presses, [key]: { ...known, outcome: answer, acceptedAt: known.acceptedAt ?? now } };
  // What the factory has said that it has, it has.
  if (known.acceptedAt !== undefined) return { ...presses, [key]: { ...known, outcome: { state: "accepted" } } };
  return { ...presses, [key]: { ...known, outcome: { state: "unknown" }, doubt: true } };
}

/** After this the factory should long have carried out what it has. */
const LONG_MS = 5 * 60_000;
/** Whether the owner may stop waiting for it. What that means then has to stand beside the button. */
export const mayStop = (known: Pick<Known, "action" | "outcome" | "acceptedAt" | "onBoard">, now: number): boolean => {
  const { action, outcome, acceptedAt } = known;
  if (outcome === "sending") return false;
  const held = outcome.state === "accepted" || (action.kind === "stop" && isStarted(known));
  return outcome.state === "unknown" || (held && acceptedAt !== undefined && now - acceptedAt >= LONG_MS);
};

/** The presses whose receipt has to be read. */
export const unsettled = (presses: Presses): readonly string[] =>
  Object.values(presses).flatMap((each) => (isOpen(each) && each.outcome !== "sending" ? [each.commandId] : []));
export const markRead = (presses: Presses, commandIds: readonly string[]): Presses =>
  Object.fromEntries(
    Object.entries(presses).map(([key, each]) => [
      key,
      !isOpen(each) && commandIds.includes(each.commandId) ? { ...each, read: true } : each,
    ]),
  );
/** What is open, or ended while its page was not there to show it, still has to be told. A start also holds its button. */
export const withoutRead = (presses: Presses): Presses =>
  Object.fromEntries(Object.entries(presses).filter(([, each]) => !each.read || isStarted(each)));
export const without = (presses: Presses, key: string): Presses =>
  Object.fromEntries(Object.entries(presses).filter(([each]) => each !== key));

interface Seen {
  readonly board: Board;
  readonly fresh: boolean;
  readonly detailOf: (approval: OpenApproval) => ApprovalDetail | undefined;
}
/** A decision may be sent again only where its button may stand now, for the same content. */
function requestNow(action: Extract<Action, { readonly approvalId: string }>, seen: Seen): RequestNow | "decidable" {
  const { board, fresh, detailOf } = seen;
  if (!fresh) return "unknown";
  const approval = waiting(board).find(({ approvalId }) => approvalId === action.approvalId);
  if (!approval) return board.approvals !== null && board.allApprovals ? "gone" : "unknown";
  if (approval.scopeDigest !== action.digest) return "changed";
  const detail = detailOf(approval);
  if (!detail || obstacle(approval, detail, fresh)) return "waits";
  return action.kind !== "send_back" || detail.returns?.state === "possible" ? "decidable" : "waits";
}

export function shown(
  presses: Presses,
  connection: { readonly board: Board; readonly problem?: unknown },
  now: number,
  detailOf: Seen["detailOf"],
): Readonly<Record<string, Sent>> {
  const seen = { board: connection.board, fresh: isFresh(connection, now), detailOf };
  return Object.fromEntries(
    Object.entries(presses).map(([key, known]): [string, Sent] => {
      if (known.outcome === "sending" || known.outcome.state !== "unknown") {
        const gone = isOpen(known) && "approvalId" in known.action && requestNow(known.action, seen) === "gone";
        return [key, { ...known, again: false, ...(gone && { request: "gone" }) }];
      }
      // These controls belong to a particular run or a detail outside the board. Only a receipt can settle them here.
      if (["stop", "report", "direction", "answer"].includes(known.action.kind))
        return [key, { ...known, again: false }];
      if (known.action.kind === "start" && seen.board.closed !== undefined) return [key, { ...known, again: false }];
      const request = "approvalId" in known.action ? requestNow(known.action, seen) : "decidable";
      return [key, request === "decidable" ? { ...known, again: true } : { ...known, again: false, request }];
    }),
  );
}

export function busyFor(sent: Readonly<Record<string, Sent>>, about: string): (action: Action) => boolean {
  const sending = Object.values(sent).some((each) => each.about === about && each.outcome === "sending");
  return (action) => {
    const own = sent[actionKey(action)];
    return sending || (own !== undefined && (isOpen(own) || isStarted(own)));
  };
}
