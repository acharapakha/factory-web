// The one boundary between the web controller and where data comes from.

import type { Outcome, Press } from "../actions.ts";
import type { ProjectList } from "../projects.ts";
import type { TicketQueue } from "../queue-read.ts";
import type {
  Activity,
  ApprovalDetail,
  Board,
  ItemUsage,
  Numbers,
  ReadProblem,
  Research,
  Review,
  Step,
  Talk,
  Visits,
} from "../reads.ts";

/** `offline`: the board's own server does not answer. `no_project`: the page's address names one that isn't there. */
export type Problem = ReadProblem | "offline" | "no_project";
export type ReadFailure = Problem | "signed_out";

export type ReadQuery =
  | { readonly kind: "board"; readonly projectId?: string }
  | { readonly kind: "approval"; readonly approvalId: string; readonly whole?: boolean }
  | { readonly kind: "step" | "manual" | "research"; readonly id: string }
  | { readonly kind: "usage"; readonly itemId: string }
  | { readonly kind: "talk"; readonly itemId: string }
  /** Without a project it is about the one that the page shows. */
  | { readonly kind: "receipt"; readonly commandId: string; readonly projectId?: string }
  | { readonly kind: "projects" }
  | { readonly kind: "review"; readonly itemId: string }
  | { readonly kind: "checkpoints"; readonly itemId: string }
  | { readonly kind: "activity"; readonly runId: string }
  | { readonly kind: "numbers" }
  | { readonly kind: "queue"; readonly askNow: boolean };

export interface ReadValues {
  readonly board: Board;
  readonly approval: ApprovalDetail;
  readonly manual: Pick<Board, "steps" | "partialSteps">;
  readonly step: Step;
  readonly research: Research;
  readonly usage: ItemUsage;
  readonly talk: Talk;
  readonly receipt: Outcome;
  readonly projects: ProjectList;
  readonly review: Review;
  readonly checkpoints: Visits;
  readonly activity: Activity;
  readonly numbers: Numbers;
  readonly queue: TicketQueue;
}

export type ReadResult<K extends ReadQuery["kind"], Failure extends ReadFailure = ReadFailure> =
  | { readonly ok: true; readonly value: ReadValues[K]; readonly at: string }
  | { readonly ok: false; readonly problem: Failure };

export type SignInResult = { readonly ok: true } | { readonly ok: false; readonly problem: string };

/** Sign-out takes effect immediately. Other changes prompt a refresh. */
export type ChangeHint = "board" | "queue" | "all" | "signed_out";

/** Values already known for one run. Opening will be a ticket press when the client supports it. */
export type RunActions = { readonly attachCommand?: string } & (
  | { readonly canOpen: false }
  | {
      readonly canOpen: true;
      open(): Promise<{ variant: "opened"; warning?: string | null } | { variant: "refused"; reason: string }>;
    }
);

export interface FactorySource {
  readonly runActions?: (target: { projectId: string; itemId: string; runId: string }) => RunActions | undefined;
  read<Q extends ReadQuery>(query: Q, signal: AbortSignal): Promise<ReadResult<Q["kind"]>>;
  /** Carries out one press. The same press again counts once. */
  act(press: Press, signal: AbortSignal): Promise<Outcome>;
  signIn(code: string, signal: AbortSignal): Promise<SignInResult>;
  endSession(signal: AbortSignal): Promise<boolean>;
  /** Subscribes to refresh hints until the returned function is called. */
  changes(onHint: (hint: ChangeHint) => void): () => void;
}
