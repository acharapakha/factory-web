// What became of each press of a button. The only place that decides whether one is settled, and whether it may be sent
// again. Pure, so that every way through it can be tested without a browser.
import type { Action, Outcome, Press } from "../actions.ts";
import type { ApprovalDetail, Board, OpenApproval } from "../reads.ts";
import { isFresh, obstacle, waiting } from "./view.ts";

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
}
export type Presses = Readonly<Record<string, Known>>;

/** What the request that a decision is about does now. */
export type RequestNow = "waits" | "changed" | "gone" | "unknown";
export interface Sent extends Known {
  /** Whether the very same press may be sent once more. */
  readonly again: boolean;
  /** For a decision that can't be sent again. */
  readonly request?: RequestNow;
}

/** What a press does to what. The same button gives the same one, whatever was typed. */
export function actionKey(action: Action): string {
  const { kind } = action;
  if ("approvalId" in action) return `${kind} ${action.approvalId} ${action.digest}`;
  return `${kind} ${"itemId" in action ? action.itemId : action.ticket}`;
}

/** Nobody can say yet whether the factory carries it out. Until then the same button makes no other press. */
export const isOpen = ({ outcome }: Pick<Known, "outcome">): boolean =>
  outcome === "sending" || outcome.state === "accepted" || outcome.state === "unknown";

export const begun = (presses: Presses, { commandId, action }: Press, about: string): Presses => ({
  ...presses,
  [actionKey(action)]: { about, action, commandId, outcome: "sending", doubt: false },
});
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
  if (settles) return { ...presses, [key]: { ...known, outcome: answer } };
  if (answer.state === "accepted")
    return { ...presses, [key]: { ...known, outcome: answer, acceptedAt: known.acceptedAt ?? now } };
  // What the factory has said that it has, it has.
  if (known.acceptedAt !== undefined) return { ...presses, [key]: { ...known, outcome: { state: "accepted" } } };
  return { ...presses, [key]: { ...known, outcome: { state: "unknown" }, doubt: true } };
}

/** The presses whose receipt has to be read. */
export const unsettled = (presses: Presses): readonly string[] =>
  Object.values(presses).flatMap((each) => (isOpen(each) && each.outcome !== "sending" ? [each.commandId] : []));
/** What is settled was read. The rest still has to be told. */
export const withoutSettled = (presses: Presses): Presses =>
  Object.fromEntries(Object.entries(presses).filter(([, each]) => isOpen(each)));
export const without = (presses: Presses, key: string): Presses =>
  Object.fromEntries(Object.entries(presses).filter(([each]) => each !== key));

interface Seen {
  readonly board: Board;
  readonly fresh: boolean;
  readonly detailOf: (approval: OpenApproval) => ApprovalDetail | undefined;
}
/** A decision may be sent again only where its button may stand now, for the same content. */
function requestNow(action: Extract<Action, { readonly digest: string }>, seen: Seen): RequestNow | "decidable" {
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
      if (known.outcome === "sending" || known.outcome.state !== "unknown") return [key, { ...known, again: false }];
      const request = "approvalId" in known.action ? requestNow(known.action, seen) : "decidable";
      return [key, request === "decidable" ? { ...known, again: true } : { ...known, again: false, request }];
    }),
  );
}
