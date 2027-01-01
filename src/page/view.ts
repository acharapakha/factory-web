// What a card says. Pure, so that the words can be read and tested without a browser.

import {
  acceptMissingReason,
  agentTask,
  looks as clientLooks,
  statusSentence as clientSentence,
  isMerged,
  lateStart,
  readRoundRetry,
  reasonText,
  stoppedNext,
} from "@acharapakha/factory-client/words";
import type { TicketAction as Action } from "../actions.ts";
import type { Admission, AgentSignal, ApprovalDetail, Board, OpenApproval, OpenQuestion } from "../reads.ts";
import { sayingOf } from "./checkpoints.ts";
import { isId } from "./ids.ts";
import { type Path, pathOf } from "./path.ts";
import { ASKING, knownTasks, WAITS_FOR_ANSWER, WORKING, workingRun } from "./run-state.ts";

// The released client reads open statuses before it has words for them.
export const unknownTrackerState = "The tracker’s state is unknown for taken-over tickets.";

export const looks = { ...clientLooks, taken_over: { word: "Taken over", mark: "↗" } };
export type State = keyof typeof looks;

/** The client's sentences give their times in UTC. The page shows all of them where the browser is. */
const localTimes = (text: string) =>
  text.replace(/(\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC/g, (_, day, time) => clock(`${day}T${time}Z`));

const statusSentence: typeof clientSentence = (facts, now) => {
  if (facts.work.status === "taken_over" && !("taken_over" in clientLooks))
    return { now: "You’re continuing this work outside the factory.", next: "" };
  const sentence = clientSentence(facts, now);
  return { ...sentence, now: localTimes(sentence.now), next: localTimes(sentence.next) };
};

export const retryText = (at: string) => `The factory retries at ${clock(at)}.`;

type Row = Board["items"][number];

/** `end`: all that can be done about it today is to end the item. `resume`: the stopped run can also go on. */
export type Way = "end" | "resume" | "workflow_missing";

export interface StatusPresentation {
  readonly word: string;
  readonly tone: "grey" | "green" | "blue" | "orange" | "red";
}

export interface Card extends CardFacts {
  readonly presentation: StatusPresentation;
}

interface CardFacts {
  readonly itemId: string;
  readonly ticket: string;
  readonly title?: string;
  readonly state: State;
  /** What happens now. The list keeps the second line only for a decision, a delay or a deadline. */
  readonly says: string;
  readonly next?: string;
  readonly note?: string;
  /** The factory is backing off. Stage visits carry times and checkpoints but no failure outcomes. */
  readonly retryBackoff?: true;
  readonly way?: Way;
  /** Whether its agent asks something that can be read on the item's page. */
  readonly asks?: true;
  readonly direction?: true;
  /** What a button on this card does. Each names the state of the item that the card is about. */
  readonly resume?: Extract<Action, { readonly kind: "resume" }>;
  readonly cancel?: Extract<Action, { readonly kind: "cancel" }>;
  readonly start?: Extract<Action, { readonly kind: "start" }>;
  readonly startedAt: string;
  /** When the item last went a step on, or when its start failed before the first step. */
  readonly at?: string;
  readonly pullRequest?: { readonly label: string; readonly url?: string };
  readonly path?: Path;
  /** What the agent at work says it does. */
  readonly saying?: string;
  readonly agentWork?: AgentWork;
}

export type AgentWork =
  | { readonly state: "working" | "quiet"; readonly agents: readonly AgentProgress[] }
  | { readonly state: "idle"; readonly reason: string; readonly retryAt?: string }
  | { readonly state: "unknown" };

interface AgentProgress extends AgentSignal {
  readonly phase: string;
  readonly quiet?: string;
  readonly reportAge?: string;
  readonly activeAge?: string;
}

export const waitingForAgent = (work?: AgentWork) => work?.state === "idle" || work?.state === "quiet";

export const isPaused = (card?: Pick<CardFacts, "state" | "way">) => card?.state === "waiting" && card.way === "resume";

const stateTones: Record<State, StatusPresentation["tone"]> = {
  working: "blue",
  taken_over: "blue",
  delivered: "green",
  failed: "red",
  stuck: "red",
  waiting: "grey",
  needs_you: "grey",
  cancelled: "grey",
  unknown: "grey",
};

function present(card: CardFacts, row: Row, open: readonly OpenApproval[]): StatusPresentation {
  const { state, agentWork } = card;
  const wait = currentWait(row);
  const check = wait?.reason?.split(":")[0];
  if (open.some((approval) => approval.critical.state === "critical"))
    return { word: "Critical approval", tone: "red" };
  if (open.some((approval) => approval.critical.state === "unknown"))
    return { word: "Approval (risk unknown)", tone: "grey" };
  if (open.length) return { word: "Approval", tone: "grey" };

  if (isPaused(card)) return { word: "Stopped", tone: "orange" };
  if (
    (state === "waiting" || state === "stuck") &&
    (wait?.kind === "main_repair" || (wait?.kind === "checks" && (check === "ci_failed" || check === "ci_return")))
  )
    return { word: "Check failed", tone: "red" };
  if (state === "waiting") {
    if (agentWork?.state === "quiet") return { word: "Silent", tone: "orange" };
    if (wait?.kind === "checks") return { word: "Waiting for checks", tone: "grey" };
    if (wait?.kind === "code_host") return { word: "Waiting for code host", tone: "grey" };
    if (wait?.kind === "run_slot") return { word: "Waiting for a slot", tone: "grey" };
  }
  const shown =
    state === "working" && agentWork?.state !== "working"
      ? agentWork?.state === "idle"
        ? "waiting"
        : "unknown"
      : state;
  return { word: looks[shown].word, tone: stateTones[shown] };
}

function agentWorkOf(row: Row, says: string, board: Board, now: number, fresh: boolean): AgentWork | undefined {
  const { status, tasks } = row.status;
  if (ENDED.includes(status)) return;
  if (!fresh || status === "unknown") return { state: "unknown" };
  if (status === "running" && tasks.variant === "known") {
    const runs = new Map(
      tasks.items.flatMap(({ state, run }) =>
        run && workingRun(state, run.phase) ? [[run.runId, run.phase] as const] : [],
      ),
    );
    if (runs.size) {
      const agents = [...runs].map(([runId, phase]): AgentProgress => {
        const signal = phase === "in_turn" ? board.agentSignals?.find((signal) => signal.runId === runId) : undefined;
        const report = signal?.report;
        const minutes = report ? Math.floor((now - Date.parse(report.at)) / 60_000) : 0;
        const reportAge = report && age(report.at, now);
        const activeAge = signal?.lastActiveAt && age(signal.lastActiveAt, now);
        const last = activeAge
          ? `last active ${activeAge}`
          : reportAge
            ? `last report ${reportAge}`
            : "last activity unknown";
        const quiet = minutes >= 10 ? `no report for ${minutes} min` : signal?.silent && last;
        return {
          runId,
          phase,
          ...signal,
          ...(quiet && { quiet }),
          ...(reportAge && { reportAge }),
          ...(activeAge && { activeAge }),
        };
      });
      return { state: agents.every((agent) => agent.quiet) ? "quiet" : "working", agents };
    }
  }
  // The factory records no tasks until the first run of a stage.
  const beforeRun = tasks.variant === "unknown" && (row.status.stage || currentWait(row)?.kind === "code_host");
  if (!beforeRun && !knownTasks(row.status)) return { state: "unknown" };
  return retryOf(row) ?? { state: "idle", reason: says };
}

function retryOf(row: Row) {
  if (row.status.status !== "running") return;
  const retry = readRoundRetry(row.reason);
  if (!retry) return;
  const reason =
    retry.reason === "review_objected" || retry.reason === "review_objection"
      ? "The review sent the change back."
      : retry.reason === "sent_back"
        ? "The change was sent back."
        : retry.reason === "base_clash" || retry.reason === "returned:round:base_clash"
          ? "The target branch changed the same places as this work."
          : reasonText(retry.reason);
  return { state: "idle" as const, reason, retryAt: retry.at };
}
export interface ApprovalCard extends OpenApproval {
  /** Absent for an item that is not in the list. */
  readonly card?: Card;
}
export interface View {
  readonly now: number;
  readonly currentAttempts: ReadonlySet<string>;
  readonly approvals: readonly ApprovalCard[];
  /** What needs a decision or intervention from the owner. */
  readonly look: readonly Card[];
  /** Today's last attempts that failed, of tickets that are still to do. Nothing waits for them, but one can start again. */
  readonly failed: readonly Card[];
  readonly underWay: readonly Card[];
  readonly unknown: readonly Card[];
  readonly ended: readonly Card[];
}

/** A merge can overtake a wait for delivery. A repair starts after the merge. */
export function currentWait({ status, progress }: Row) {
  if (status.status === "taken_over") return;
  const wait = progress.waitsFor;
  if (wait?.kind === "workflow_missing") return wait;
  if (OVER.includes(status.status) || (isMerged(progress) && wait?.kind !== "main_repair")) return;
  return wait;
}

// Neither a stopped run nor another wait may mask an agent's request.
function askingWork({ status, progress }: Row) {
  const { tasks } = status;
  if (status.status !== "running" || tasks.variant !== "known" || isMerged(progress)) return;
  const task = tasks.items.find(({ run }) => run && ASKING.includes(run.phase));
  if (task) return { ...status, tasks: { ...tasks, items: [task] } };
  const waits = tasks.items.find(({ state }) => state === WAITS_FOR_ANSWER);
  // The client has words for a question only in the phase of a run.
  if (waits) {
    const run = { ...waits.run, phase: "awaiting_input" } as NonNullable<typeof waits.run>;
    return { ...status, tasks: { ...tasks, items: [{ ...waits, run }] } };
  }
}

/** A reviewed plan whose tickets can't be created before somebody has looked. The other steps go on by themselves. */
const planNeedsPerson = (row: Row) => {
  const wait = currentWait(row);
  return wait?.kind === "plan_publication" && /^\d+:\d+:(repair|confirm_absent):/.test(wait.reason ?? "");
};

/** What the item waited for is gone, and only a person can cancel it and start the ticket again. */
const lostItsWait = (row: Row) => {
  const wait = currentWait(row);
  return wait?.kind === "standstill" && (wait.reason === "lost" || wait.reason === "review");
};

/** Which part of the board an item belongs to. The words themselves come from the terminal. */
function stateOf(row: Row, now: number, openApprovals: number | null, asked: boolean | null): State {
  const { status, progress, reason } = row;
  if (status.status === "taken_over") return "taken_over";
  const wait = currentWait(row)?.kind;
  if (wait === "workflow_missing") return "stuck";
  const over = reason.ciWaitUntil !== undefined && Date.parse(reason.ciWaitUntil) <= now;
  if (status.status === "running" && over && (wait === "checks" || wait === "code_host")) return "stuck";
  if (openApprovals || (asked && !OVER.includes(status.status))) return "needs_you";
  switch (status.status) {
    case "received":
    case "triaging":
    case "ready":
      return lateStart(status, now) ? "stuck" : "waiting";
    case "awaiting_type":
      return "needs_you";
    case "parked_migration":
    case "parked_runtime":
      return "stuck";
    case "paused":
    case "stopping":
      return "waiting";
    case "delivered":
    case "closed":
      return "delivered";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "running":
      break;
    default:
      return "unknown";
  }
  if (askingWork(row) || planNeedsPerson(row) || lostItsWait(row)) return "needs_you";
  const task = agentTask(status);
  const phase = task?.run?.phase ?? "";
  if ((!wait || wait === "run_slot") && phase !== "stopped" && !isMerged(progress) && retryOf(row)) return "stuck";
  if (wait && wait !== "resume") return wait === "approval" ? "needs_you" : "waiting";
  if (isMerged(progress)) return "working";
  if (wait === "resume" || phase === "stopped") return "waiting";
  if (over) return "stuck";
  if (status.stage?.stageId === "ship") return openApprovals === null ? "unknown" : "working";
  if (WORKING.includes(phase) || phase === "finishing") return "working";
  if (!status.stage) return knownTasks(status) && (!task || phase === "completed") ? "working" : "unknown";
  if (!task) return "waiting";
  // The owner chooses the direction of the research.
  if (status.stage.stageId === "brief" && phase === "completed") return "needs_you";
  if (["stopping", "completed", "cancelled", "failed", "superseded"].includes(phase)) return "waiting";
  return "unknown";
}

/**
 * How the item goes on, or undefined when it waits for nobody or one press can't say which of several runs is meant.
 * The terminal chooses the run in the same way.
 */
function resumeOf({ status: { itemId, revision, status, tasks } }: Row): Card["resume"] {
  if (revision === undefined || !isId(itemId) || !isId(revision)) return undefined;
  const target = { kind: "resume", itemId, revision } as const;
  if (status === "paused") return target;
  // One that is left out can be stopped, too.
  if (tasks.variant !== "known" || tasks.omitted > 0) return undefined;
  const [run, ...others] = tasks.items
    .flatMap(({ run }) => run ?? [])
    .filter(({ phase }) => phase === "stopping" || phase === "stopped");
  return run && others.length === 0 && isId(run.runId) ? { ...target, runId: run.runId } : undefined;
}

const CANCELLABLE = ["received", "triaging", "ready", "running", "parked_migration", "parked_runtime"];
/** A request for an approval is answered instead, and what is merged stays merged. */
function cancelOf({ status, progress }: Row, openApprovals: number | null, missing: boolean): Card["cancel"] {
  const { itemId, revision } = status;
  if (revision === undefined || !isId(itemId) || !isId(revision)) return undefined;
  if (missing) return { kind: "cancel", itemId, revision, reason: acceptMissingReason(itemId) };
  if (openApprovals || isMerged(progress) || !CANCELLABLE.includes(status.status)) return undefined;
  return { kind: "cancel", itemId, revision };
}

/** After these the ticket can be started again. */
export const FREE: readonly string[] = ["closed", "failed", "cancelled"];
/**
 * Whether new starts are open. The factory counts a ticket that only waits as open, too, and doesn't say how many places
 * are free. So the number of open tickets closes nothing here, and the factory itself refuses a start.
 */
export const takesStarts = ({ admission, closed }: Board): boolean => closed === undefined && !admission?.draining;
export const capacity = (a: Admission) =>
  `${a.activeItemIds.length} open · ${a.maxOpen} ${a.maxOpen === 1 ? "place" : "places"}`;

/** Whether the writer of an item asks something. Null when that can't be read. */
export const askedOn = ({ questions, partialQuestions }: Board, itemId: string): boolean | null =>
  (questions ?? partialQuestions)?.some((question) => question.itemId === itemId) || (questions ? false : null);

/** Whether a person has a step that this item waits for. Before and after that the step is the factory's. */
const stepAsks = ({ steps, partialSteps }: Board, itemId: string) =>
  (steps ?? partialSteps)?.some(({ itemIds }) => itemIds?.includes(itemId)) ?? false;

export const heldApprovalNext = "Make the approval valid again or cancel this run.";

function cardOf(
  row: Row,
  board: Board,
  now: number,
  openApprovals: number | null,
  on: "list" | "item" | "old",
): CardFacts {
  const { ticket, status, progress, reason } = row;
  const asked = askedOn(board, status.itemId);
  const step = stepAsks(board, status.itemId);
  const state = stateOf(row, now, openApprovals, asked || step);
  const at = status.lastTransitionAt ?? (state === "failed" ? row.startedAt : undefined);
  const { kind: wait, reason: why } = currentWait(row) ?? {};
  const retry = state === "stuck" && (!wait || wait === "run_slot") ? retryOf(row) : undefined;
  // A real request takes precedence over a wait left on the change.
  const asking = state === "needs_you" && askingWork(row);
  const showWait = wait === "workflow_missing" || (wait && !openApprovals && (wait === "resume" || !asking));
  const sentence = statusSentence(
    {
      work: asking || status,
      reason,
      progress: showWait ? progress : { pullRequest: progress.pullRequest },
      openApprovals,
      openQuestion: asked,
    },
    now,
  );
  let { now: says, next } = sentence;
  let way: Way | undefined =
    sentence.action === "cancel"
      ? "end"
      : sentence.action === "talk" || sentence.action === "direction" || sentence.action === "plan_publication"
        ? undefined
        : sentence.action;
  let note: string | undefined;
  const waitingRun = state === "waiting" && status.status === "running";
  // The released client doesn't know yet that a run can be finishing.
  const unread = () => agentTask(status)?.run?.phase === "finishing" && next === "Unknown.";
  const betweenSteps = state === "working" && !isMerged(progress) && (!status.stage || unread());
  if (retry) {
    says = retry.reason;
    next = retryText(retry.retryAt);
    way = undefined;
  } else if (betweenSteps) {
    says = "The factory is preparing the next step.";
  } else if (
    waitingRun &&
    (wait === "resume" || ((!wait || wait === "run_slot") && agentTask(status)?.run?.phase === "stopped"))
  ) {
    // The full run list can include a stopped run omitted from the tasks on this page.
    if (way !== "resume") {
      says = "The agent's run was stopped. It doesn't go on by itself.";
      next = stoppedNext;
      way = "resume";
    }
  } else if (waitingRun) {
    // A failed check still has an "end" action in the released words. Only the wait describes what happens now.
    way = undefined;
    if (wait === "main_repair" && reasonText(wait) === wait) {
      // The released client reads this wait before it has words for it.
      says = "A check failed on the target branch after the merge.";
      next = "The factory waits for the repair to merge and pass its checks.";
    } else if (wait === "checks") {
      const [code, ...names] = why?.split(":") ?? [];
      if (code === "ci_failed") next = "The factory may rerun the check once or send the change back to the agent.";
      if (code === "ci_return") {
        says = `A check on the pull request failed${names.length ? `: ${names.join(", ")}` : ""}.`;
        next = "The factory is sending the failed check back to the agent.";
      }
    }
  } else if (state === "needs_you" && step && !asked && !asking && !openApprovals && !way) {
    says = "A step that only a person can do is open.";
    next = "Do the manual step and report its result.";
  } else if (openApprovals && way !== "workflow_missing") way = undefined;
  else if (!asked && status.status === "running" && wait === "approval") {
    says = "The approval no longer applies.";
    next = heldApprovalNext;
    way = "end";
  } else if (sentence.action === "end" && on !== "item") {
    note = "It can't be answered here or in the terminal.";
  }
  // An old answer must never say nobody is needed. Keep the warning about losing work on resume.
  const important = state === "stuck" || state === "needs_you" || !!wait || !!retry;
  const showNext =
    on === "item" || way === "resume" || (on === "list" && important && !note && way !== "workflow_missing");
  const { pullRequest: pull } = progress;
  // A question comes first in the words, but work that rests can still go on.
  const resume = way === "resume" || (asked && state === "needs_you" && !openApprovals) ? resumeOf(row) : undefined;
  if (!resume && (way === "resume" || (asked && wait === "resume")))
    note =
      "More than one run may be stopped, so the board can't tell which one should go on. Let it go on in the terminal, where you can name the run.";
  const cancel = cancelOf(row, openApprovals, way === "workflow_missing");
  const again =
    (state === "failed" || state === "cancelled") &&
    isId(ticket.key) &&
    currentAttempts(board.items).has(status.itemId) &&
    !board.items.some((other) => other.ticket.key === ticket.key && !FREE.includes(other.status.status)) &&
    takesStarts(board);
  return {
    ...(sentence.action === "direction" && { direction: true as const }),
    ...(asked && state === "needs_you" && { asks: true as const }),
    ...(resume && { resume }),
    ...(cancel && { cancel }),
    ...(again && { start: { kind: "start", ticket: ticket.key } as const }),
    itemId: status.itemId,
    ticket: ticket.key,
    startedAt: row.startedAt,
    ...(ticket.title !== undefined && { title: ticket.title }),
    state,
    says,
    ...(retry && { retryBackoff: true as const }),
    ...(showNext && !betweenSteps && next && { next }),
    ...(note && { note }),
    ...(way && { way }),
    ...(at !== undefined && { at }),
    ...(pull.variant === "known" && {
      pullRequest: { label: `#${pull.number}`, ...(pull.url?.startsWith("https://") && { url: pull.url }) },
    }),
  };
}

/** The run of the agent that is at work. */
function runOf({ status: { status, tasks } }: Row): string | undefined {
  if (status !== "running" || tasks.variant !== "known") return undefined;
  return tasks.items.find(({ state }) => state === "running")?.run?.runId;
}

/** The card with the way of its ticket through its parts, and what its agent says. */
function withPath(
  card: CardFacts,
  row: Row,
  open: readonly OpenApproval[],
  board: Board,
  now: number,
  fresh: boolean,
): Card {
  const agentWork = agentWorkOf(row, card.says, board, now, fresh);
  if (agentWork?.state === "quiet" && card.state === "working") {
    const { next: _, ...rest } = card;
    card = {
      ...rest,
      state: "waiting",
      says: agentWork.agents.length === 1 ? "The agent has gone quiet." : "All agents have gone quiet.",
    };
  }
  const run = runOf(row);
  const saying =
    card.state === "working" && agentWork?.state === "working" && agentWork.agents.some(({ runId }) => runId === run)
      ? sayingOf(board, run)
      : undefined;
  const facts = {
    ...card,
    ...(saying !== undefined && { saying }),
    ...(agentWork && { agentWork }),
  };
  const shown = { ...facts, presentation: present(facts, row, open) };
  const path = pathOf({ row, card: shown, open, inboxRead: board.approvals !== null && board.allApprovals, fresh });
  return { ...shown, ...(path && { path }) };
}

/** What nobody has called harmless comes first, and then what waits longest. */
const byNeed = (a: OpenApproval, b: OpenApproval) =>
  Number(a.critical.state === "not_critical") - Number(b.critical.state === "not_critical") ||
  a.createdAt.localeCompare(b.createdAt);

/** An answer older than this no longer says how it is now. */
const FRESH_MS = 60_000;
export const isFresh = ({ board, problem }: { readonly board: Board; readonly problem?: unknown }, now: number) =>
  problem === undefined && now - Date.parse(board.asOf) < FRESH_MS;

/** Whether this page can't tell the state of the work, also when a question or a request stands for it. */
export const untold = (row: Row, now: number): boolean => stateOf(row, now, 0, false) === "unknown";

/** Work that would still be stuck or stopped if its questions and requests were out of the way. */
export function stoppedReason(row: Row, board: Board, now: number): string | undefined {
  const card = cardOf(row, { ...board, questions: [], steps: [] }, now, 0, "list");
  return card.state === "stuck" || card.way === "resume" ? card.says : undefined;
}

export type Obstacle = "old" | "no_decision" | "unread" | "left_out" | "binary";
/** Why a request can't be decided on the page now. Undefined when all of its change stands there and it waits. */
export function obstacle(
  approval: OpenApproval,
  { decidable, change }: ApprovalDetail,
  fresh: boolean,
): Obstacle | undefined {
  if (!fresh) return "old";
  if (!approval.decidable || !decidable) return "no_decision";
  if (change.state !== "shown") return "unread";
  if (change.leftOut > 0) return "left_out";
  return change.binaryFiles > 0 ? "binary" : undefined;
}

export const ENDED = ["delivered", "taken_over", ...FREE];
export const OVER: readonly string[] = ["stopping", ...ENDED];
/** The approvals that still wait. One of an item that ends or has ended is only not cleared away yet. */
export function waiting({ items, approvals }: Board): readonly OpenApproval[] {
  const over = new Set<string>(items.flatMap(({ status }) => (OVER.includes(status.status) ? [status.itemId] : [])));
  return (approvals ?? []).filter(({ itemId }) => itemId === undefined || !over.has(itemId));
}

/** A partial inbox can prove that a request waits, but never that none waits. */
const approvalCount = ({ approvals, allApprovals }: Board, count: number) =>
  count || (approvals !== null && allApprovals ? 0 : null);

/** An old answer can only describe the item and its age at the time of the read. */
const boardTime = (board: Board, now: number, fresh: boolean) => (fresh ? now : Date.parse(board.asOf));

export interface ItemView {
  readonly now: number;
  /** Absent for an item that is not in the list. */
  readonly card?: Card;
  /** Another one each time the item goes a step on. As absent as the card. */
  readonly step?: string;
  readonly mergedAs?: string;
  /** The run of the agent that is at work now. */
  readonly run?: string;
  /** Whether the item went on from a review. */
  readonly reviewed: boolean;
  readonly open: readonly OpenApproval[];
  readonly question?: OpenQuestion;
}
/** One item and what waits for the owner on it. */
export function itemOf(board: Board, itemId: string, clock: number, fresh = true): ItemView {
  const now = boardTime(board, clock, fresh);
  const row = board.items.find(({ status }) => status.itemId === itemId);
  const open = waiting(board).filter((approval) => approval.itemId === itemId);
  if (!row) return { now, open, reviewed: false };
  const count = approvalCount(board, open.length);
  const card = withPath(cardOf(row, board, now, count, fresh ? "item" : "old"), row, open, board, now, fresh);
  const question = card.state !== "taken_over" && board.questions?.find((each) => each.itemId === itemId);
  const { pullRequest: pull } = row.progress;
  const { stage, workTypeId } = row.status;
  const run = runOf(row);
  return {
    now,
    ...(question && { question }),
    ...(run !== undefined && { run }),
    reviewed: workTypeId === "ticket_with_review" && stage?.stageId === "ship",
    step: `${row.status.revision} ${row.status.status}`,
    card,
    ...(pull.variant === "known" && pull.mergeRevision !== undefined && { mergedAs: pull.mergeRevision }),
    open,
  };
}

/** What the tracker still wants done, and when it said so. */
export interface ToDo {
  readonly at: string;
  readonly tickets: ReadonlySet<string>;
}

export const byNewestStart = (a: { startedAt: string }, b: { startedAt: string }): number =>
  Date.parse(b.startedAt) - Date.parse(a.startedAt);

/** Whether a complete, current tracker answer after the failure says the ticket is done. */
export function failureSettled(card: Card, toDo: ToDo | undefined): boolean {
  return (
    !!toDo && card.at !== undefined && Date.parse(toDo.at) >= Date.parse(card.at) && !toDo.tickets.has(card.ticket)
  );
}

/** A takeover covers the whole ticket. Otherwise the latest start counts. */
export function currentAttempts(items: Board["items"]): ReadonlySet<string> {
  const last = new Map<string, Row>();
  const taken = (row: Row) => row.status.status === "taken_over";
  for (const row of items) {
    const known = last.get(row.ticket.key);
    if (!known || (taken(row) !== taken(known) ? taken(row) : byNewestStart(row, known) < 0))
      last.set(row.ticket.key, row);
  }
  return new Set([...last.values()].map(({ status }) => status.itemId));
}

/**
 * The item that an address names: the one with this ID, else the attempt that counts of the ticket with this key. A name
 * that is neither stays as it was.
 */
export function itemNamed({ items }: Board, name: string | undefined): string | undefined {
  if (name === undefined || items.some(({ status }) => status.itemId === name)) return name;
  const [id] = currentAttempts(items.filter(({ ticket }) => ticket.key === name));
  return id ?? name;
}

/**
 * Sorts what the factory said. An item whose approval is open stands on top and not a second time below. `toDo` is
 * undefined while it isn't known. What it said before an attempt ended says nothing about that attempt.
 */
export function viewOf(board: Board, clock: number, fresh = true, toDo?: ToDo): View {
  const now = boardTime(board, clock, fresh);
  const pending = waiting(board);
  const byItem = Map.groupBy(pending, ({ itemId }) => itemId);
  const cards = board.items.map((row) => {
    const own = byItem.get(row.status.itemId) ?? [];
    const count = approvalCount(board, own.length);
    const card = withPath(cardOf(row, board, now, count, fresh ? "list" : "old"), row, own, board, now, fresh);
    // The item page already warns about the incomplete inbox beside its requests.
    if (
      count === null &&
      card.state === "unknown" &&
      row.status.status === "running" &&
      row.status.stage?.stageId === "ship"
    )
      return { ...card, note: "The change may wait for your approval. The inbox can't be read in full." };
    return card;
  });
  const open = pending
    .map((approval): ApprovalCard => {
      const card = cards.find(({ itemId }) => itemId === approval.itemId);
      return { ...approval, ...(card && { card }) };
    })
    .toSorted(byNeed);
  const rest = cards.filter(({ itemId }) => !byItem.has(itemId));
  const of = (...states: State[]) => rest.filter(({ state }) => states.includes(state));
  const last = currentAttempts(board.items);
  const failedToday = (card: Card) =>
    card.state === "failed" &&
    card.at !== undefined &&
    sameDay(card.at, now) &&
    last.has(card.itemId) &&
    !failureSettled(card, toDo);
  return {
    now,
    currentAttempts: last,
    approvals: open,
    look: of("stuck", "needs_you").filter((card) => !card.retryBackoff),
    failed: rest.filter(failedToday),
    underWay: of("working", "waiting", "taken_over", "stuck").filter(
      (card) => card.state !== "stuck" || card.retryBackoff,
    ),
    unknown: of("unknown"),
    // The one that ended last comes first. One without a time is last.
    ended: of("delivered", "failed", "cancelled")
      .filter((card) => !failedToday(card))
      .toSorted((a, b) => (b.at ?? "").localeCompare(a.at ?? "")),
  };
}

export function clock(instant: string): string {
  const [at, today] = [new Date(instant), new Date()];
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === today.toDateString()
    ? time
    : `${at.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(at.getFullYear() !== today.getFullYear() && { year: "numeric" }) })}, ${time}`;
}

/** How long ago it was. A moment that is still to come counts as now: the clocks of two programs can differ. */
export function age(instant: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(instant)) / 60_000);
  const hours = Math.floor(minutes / 60);
  if (minutes < 1) return "just now";
  if (hours < 1) return `${minutes} min ago`;
  if (hours < 24) return `${hours} h ${minutes % 60} min ago`;
  return hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`;
}

/** Whether both are on the same day, where the browser is. */
export const sameDay = (instant: string, now: number) =>
  new Date(instant).toDateString() === new Date(now).toDateString();

export { type Blocker, evaluateQueue, type QueueState, queueOf } from "./queue-rules.ts";
