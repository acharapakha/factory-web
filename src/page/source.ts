// The one boundary between the web controller and where data comes from.

import type { Handoff, Outcome, Press } from "../actions.ts";
import type { ProjectEnvironmentRead } from "../environment.ts";
import type { boardProjects, ProjectAnswer } from "../projects.ts";
import type { TicketQueue } from "../queue-read.ts";
import type {
  Activity,
  ApprovalDetail,
  Board,
  Chat,
  ItemUsage,
  LatestCommand,
  Numbers,
  ReadProblem,
  Research,
  Review,
  RunHistory,
  Step,
  Talk,
  Visits,
} from "../reads.ts";
import type { RunActions } from "../run-actions.ts";
import type { CommandReply, CommandSeen } from "./next/ticket/output.ts";
import type { OfflineActivity } from "./offline-program.ts";

/** `offline`: the board's own server does not answer. `no_project`: the page's address names one that isn't there. */
export type Problem = ReadProblem | "offline" | "no_project";
export type ReadFailure = Problem | "signed_out";
/** The factory answered that something may not be read. Every other failure is no answer. */
export type Refusal = Extract<ReadFailure, "login_refused" | "no_project" | "signed_out">;
export const isRefusal = (problem: string): problem is Refusal =>
  problem === "login_refused" || problem === "no_project" || problem === "signed_out";
/** A press can hear of it first. To a press the factory says in its own word that it refuses the login. */
export const refusalIn = (outcome: Outcome): Refusal | undefined => {
  if (outcome.state !== "refused") return undefined;
  const code = outcome.code === "unauthenticated" ? "login_refused" : outcome.code;
  return isRefusal(code) ? code : undefined;
};

export type ReadQuery =
  | { readonly kind: "board"; readonly projectId?: string; readonly retry?: boolean }
  | { readonly kind: "approval"; readonly approvalId: string; readonly whole?: boolean }
  | {
      readonly kind: "step" | "manual" | "research" | "run-actions" | "chat" | "run-history" | "takeover";
      readonly id: string;
    }
  | {
      readonly kind: "run-command";
      readonly id: string;
      readonly observe?: (before: CommandSeen | undefined, value: CommandReply, at: string) => CommandSeen;
    }
  | { readonly kind: "usage"; readonly itemId: string }
  | { readonly kind: "talk"; readonly itemId: string }
  /** Without a project it is about the one that the page shows. */
  | { readonly kind: "receipt"; readonly commandId: string; readonly projectId?: string }
  | { readonly kind: "projects" }
  | { readonly kind: "environment" }
  | { readonly kind: "own" }
  | { readonly kind: "review"; readonly itemId: string }
  | { readonly kind: "checkpoints"; readonly itemId: string }
  | { readonly kind: "activity"; readonly runId: string }
  | { readonly kind: "numbers" }
  | { readonly kind: "queue"; readonly askNow: boolean; readonly projectId?: string };

export interface ReadValues {
  readonly board: Board;
  readonly approval: ApprovalDetail;
  readonly manual: Pick<Board, "steps" | "partialSteps">;
  readonly step: Step;
  readonly research: Research;
  readonly "run-actions": RunActions;
  readonly "run-command": LatestCommand;
  readonly takeover: Handoff;
  readonly chat: Chat;
  readonly usage: ItemUsage;
  readonly talk: Talk;
  readonly receipt: Outcome;
  readonly projects: ProjectAnswer;
  readonly environment: ProjectEnvironmentRead;
  readonly own: Awaited<ReturnType<ReturnType<typeof boardProjects>["own"]>>;
  readonly review: Review;
  readonly "run-history": RunHistory;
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

export interface FactorySource {
  read<Q extends ReadQuery>(query: Q, signal: AbortSignal): Promise<ReadResult<Q["kind"]>>;
  /** Whether there is a credential to try before the board answers. */
  hasSession?(): boolean;
  /** A saved display answer, always older than a live read. */
  kept?<Q extends ReadQuery>(query: Q): Extract<ReadResult<Q["kind"]>, { ok: true }> | undefined;
  /** The last answer in the page's memory, as it arrived. `failed`: no usable one came when it was asked for again. */
  cached?<Q extends ReadQuery>(
    query: Q,
  ):
    | (Extract<ReadResult<Q["kind"]>, { ok: true }> & { readonly failed: boolean; readonly seen?: CommandSeen })
    | undefined;
  /** What the address names from now on, and the project that stands for. Null: the one of the settings. */
  open?(named: string | null, project: string | null): void;
  prepareOffline?(activity: () => OfflineActivity): Promise<void>;
  forget?(): void;
  /** Carries out one press. The same press again counts once. */
  act(press: Press, signal: AbortSignal): Promise<Outcome>;
  signIn(code: string, signal: AbortSignal): Promise<SignInResult>;
  endSession(signal: AbortSignal): Promise<boolean>;
  /** Subscribes to refresh hints until the returned function is called. */
  changes(onHint: (hint: ChangeHint) => void): () => void;
}
