// External store and polling controller for the web board. Runs without React or a browser DOM.

import type { TicketAction as Action, Press as AnyPress, OpenFolder, Outcome, OwnAction } from "../actions.ts";
import type { ProjectList, ProjectRow } from "../projects.ts";
import type { TicketQueue } from "../queue-read.ts";
import type { Activity, ApprovalDetail, Board, ItemUsage, Numbers, Review, Talk } from "../reads.ts";
import { type CheckpointsRead, checkpointReads } from "./checkpoint-reads.ts";
import { isId, newId } from "./ids.ts";
import {
  actionKey,
  answered,
  begun,
  boardRead,
  isOpen,
  isStarted,
  markRead,
  type Presses,
  repeated,
  type Sent,
  shown,
  startsToRead,
  unsettled,
  without,
  withoutRead,
} from "./presses.ts";
import { closedText, namesProject } from "./project-words.ts";
import { askAgainMs, isLate, lostParts, type Restart } from "./silence.ts";
import {
  type ChangeHint,
  type FactorySource,
  isRefusal,
  type Problem,
  type ReadQuery,
  type ReadResult,
  type ReadValues,
  type Refusal,
  refusalIn,
  type SignInResult,
} from "./source.ts";
import { itemNamed, itemOf } from "./view.ts";

type Press = AnyPress<Action>;

export type Connection =
  | { readonly state: "loading" }
  | { readonly state: "signed_out"; readonly ended?: true }
  | { readonly state: "failed"; readonly problem: Problem }
  /** With a problem, the board is the last one that arrived. */
  | { readonly state: "shown"; readonly board: Board; readonly problem?: Problem; readonly restored?: true };

/** What an approval asks. While it is not `read`, the controller asks again by itself. */
export type Asked =
  { readonly state: "loading" | "unreadable" } | { readonly state: "read"; readonly detail: ApprovalDetail };

/** What an item used, and when that was read. An agent at work uses more in the meantime. */
export type Used =
  | { readonly state: "loading" | "unreadable" }
  | { readonly state: "read"; readonly usage: ItemUsage; readonly at: string };

/** What the owner told the agent of the item on the page. */
export type Told = { readonly state: "loading" | "unreadable" } | { readonly state: "read"; readonly talk: Talk };

/** Works in every browser that shows the page, also in one that calls its address not secure. */
function newCommandId(): string {
  const signs = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0"));
  return `board-${signs.join("")}`;
}
/** What the agent that is at work does. The last answer stays when no new one comes, and is then `old`. */
export type Live =
  | { readonly state: "none" | "loading" | "unreadable" }
  | { readonly state: "read"; readonly activity: Activity; readonly old: boolean };

/** The numbers of the project. The last answer stays when no new one comes, and `failed` says so. */
export type Counted =
  | { readonly state: "closed" | "loading" | "unreadable" }
  | { readonly state: "read"; readonly numbers: Numbers; readonly failed: boolean };

export const numbersAreOld = (answer: Counted, now: number) =>
  answer.state === "read" && (answer.failed || now - Date.parse(answer.numbers.asOf) > 60_000);

export interface QueueState {
  /** The last one that arrived. */
  readonly queue?: TicketQueue;
  /** When the factory was asked, independently of the tracker timestamp. */
  readonly readAt?: number;
  /** When the saved tracker status was read, before this page gets a live answer. */
  readonly savedAt?: string;
  /** From when on the tracker can be asked again, after a question that came too early. */
  readonly refreshFrom?: string | undefined;
  /** The board's own server, or the factory behind it, gave no answer to the last question. */
  readonly failed: boolean;
  /** Somebody pressed the button, and its answer is on its way. */
  readonly refreshing: boolean;
}

export interface BoardSnapshot {
  readonly connection: Connection;
  /** Since when the board is asked for without an answer. */
  readonly silentSince: number | undefined;
  /** The factory said that it updates itself, and hasn't been away for longer than that takes. */
  readonly restarting: boolean;
  readonly project: ProjectRow | undefined;
  readonly now: number;
  readonly itemId: string | undefined;
  readonly approvals: Readonly<Record<string, Asked>>;
  readonly usage: Used;
  readonly told: Told;
  readonly sent: Readonly<Record<string, Sent>>;
  /** What the last review of the open item said. Absent until it is read. */
  readonly review: Review | undefined;
  /** The steps that the agents of the open item told. */
  readonly checkpoints: CheckpointsRead;
  readonly runHistory: RunHistoryRead | undefined;
  readonly live: Live;
  /** `closed` while another page is open. */
  readonly numbers: Counted;
  readonly queue: QueueState;
}

export type TimerHandle = ReturnType<typeof setTimeout>;
export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

export interface BoardController {
  actImmediate(action: OwnAction | OpenFolder): Promise<Outcome>;
  subscribe(listener: () => void): () => void;
  getSnapshot(): BoardSnapshot;
  start(): void;
  stop(): void;
  signIn(code: string): Promise<SignInResult>;
  signOut(): Promise<boolean>;
  refreshQueue(): void;
  /** Sends one press. While the last one with its key is not settled, it does nothing. */
  act(action: Action, about: string): void;
  /** Sends a press whose answer got lost once more, as it was. A decision only while it could be made anew. */
  sendAgain(key: string): void;
  /** Leaves a press alone that nobody can tell about. Its button then makes a new one. */
  stopWaiting(key: string): void;
  /** The page of their item or ticket shows how these presses ended. They go when the owner moves on. */
  outcomesShown(commandIds: readonly string[]): void;
  dropReadOutcomes(): void;
  /** Reads a change to its end that was too long to show at once. */
  showWhole(approvalId: string, scopeDigest: string): void;
  setItemId(itemId: string | undefined): void;
  /** Each view that shows them says true once and false when it closes. They stay for the others. */
  setNumbersOpen(open: boolean): void;
  setQueueOpen(open: boolean): void;
  /** A list shares the ticket's transport, deadline and handling of a refused login. */
  readDetail<K extends "step" | "manual" | "research" | "run-actions" | "run-command" | "chat" | "takeover">(
    query: { kind: K; id: string },
    receive: (result: ReadResult<K, Problem>) => void,
  ): Cancel;
  readDetail<K extends "environment" | "own">(
    query: { kind: K },
    receive: (result: ReadResult<K, Problem>) => void,
  ): Cancel;
  /** What a ticket's detail said when it was last read in this page. */
  cachedDetail?<Q extends ReadQuery>(query: Q): ReadValues[Q["kind"]] | undefined;
  keptActivity?(runId: string): ReadValues["activity"] | undefined;
  keptResearch?(itemId: string): ReadValues["research"] | undefined;
  keptRunActions?(runId: string): { readonly value: ReadValues["run-actions"]; readonly at: string } | undefined;
  readProject(projectId: string, receive: (result: ReadResult<"board", Problem>) => void, retry?: boolean): Cancel;
  readProjectQueue?(projectId: string, receive: (result: ReadResult<"queue", Problem>) => void): Cancel;
  readActivity(runId: string, receive: (result: ReadResult<"activity", Problem>) => void): Cancel;
  setProjects(list: ProjectList | undefined): void;
  setRestart(restart: Restart | undefined): void;
  setVisible(visible: boolean): void;
  refreshClock(): void;
  /** Reads the board anew, because something else has changed what it says. */
  refresh(): void;
  retryBoard(): void;
  /** A read or a press beside the board was refused. Everything kept goes, here and with whoever asked to be told. */
  refused(problem: Refusal): void;
  onRefusal(throwAway: (problem: Refusal) => void): void;
}

export const BOARD_EVERY_MS = 5_000;
const APPROVAL_EVERY_MS = 5_000;
export const LIVE_EVERY_MS = 1_000;
/** The factory itself holds an agent for silent after this time. */
export const LIVE_OLD_MS = 6_000;
/** In these a run does nothing. The board says when a stopped one goes on. */
export const RUN_OVER = ["stopped", "completed", "failed", "cancelled", "superseded"];
const NUMBERS_EVERY_MS = 30_000;
const QUEUE_EVERY_MS = 10_000;
const QUEUE_SOON_MS = 2_000;
const TICK_MS = 5_000;
const READ_WITHIN_MS = 15_000;
const QUEUE_WITHIN_MS = 30_000;
/** Longer than the board's server gives the factory. */
const ACT_WITHIN_MS = 120_000;

export const approvalKey = (approvalId: string, scopeDigest: string) => `${approvalId} ${scopeDigest}`;

export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};

interface ApprovalTask {
  readonly approvalId: string;
  readonly scopeDigest: string;
  decidable: boolean;
  state: Asked;
  cancel?: Cancel | undefined;
  timer?: TimerHandle | undefined;
  complete: boolean;
  whole: boolean;
}

type Cancel = () => void;
type RunHistoryRead = ReadResult<"run-history"> & { readonly old?: true };
const OFFLINE = { ok: false, problem: "offline" } as const;
const EMPTY_QUEUE: QueueState = { failed: false, refreshing: false };

const BOARD: ReadQuery = { kind: "board" };

/** Creates the board's external store for a single window against any `FactorySource`. */
export function createBoardController(source: FactorySource, clock: Clock = realClock): BoardController {
  let started = false;
  let visible = true;
  let cancelSession: Cancel | undefined;

  let connection: Connection = { state: "loading" };
  let silentSince: number | undefined;
  let restart: Restart | undefined;
  let now = clock.now();
  let itemId: string | undefined;
  let approvalsMap: Readonly<Record<string, Asked>> = {};
  let usageState: Used = { state: "loading" };
  let queueState: QueueState = EMPTY_QUEUE;

  let boardPending = false;
  let cancelBoard: Cancel | undefined;
  let boardTimer: TimerHandle | undefined;

  let tickTimer: TimerHandle | undefined;
  let unsubscribeChanges: (() => void) | undefined;

  let usageItem: string | undefined;
  let usageStep: string | undefined;
  let askedUsageStep: string | undefined;
  let cancelUsage: Cancel | undefined;
  let reviewState: Review | undefined;
  let restoredTicket = false;
  let cancelReview: Cancel | undefined;
  let runHistory: RunHistoryRead | undefined;
  let cancelRunHistory: Cancel | undefined;
  let retryRunHistory = 0;

  const checkpoints = checkpointReads({
    clock,
    read: (itemId, receive) => read({ kind: "checkpoints", itemId }, receive),
    kept: (itemId) => source.kept?.({ kind: "checkpoints", itemId }),
    changed: () => notify(),
  });

  let liveState: Live = { state: "none" };
  const listReads = new Set<Cancel>();
  let liveRun: string | undefined;
  let liveOver = false;
  let cancelLive: Cancel | undefined;
  let liveTimer: TimerHandle | undefined;
  let oldTimer: TimerHandle | undefined;

  let told: Told = { state: "loading" };
  let cancelTalk: Cancel | undefined;
  let session = new AbortController();
  let presses: Presses = {};
  let pressesOf: string | undefined;
  const receipts = new Map<string, Cancel>();

  let countedState: Counted = { state: "closed" };
  let cancelNumbers: Cancel | undefined;
  let numbersTimer: TimerHandle | undefined;
  let numbersViews = 0;
  /** The last answers of pages that were left. Whoever comes back while the factory is away finds them again. */
  let left: { readonly queue?: QueueState; readonly numbers?: Numbers } = {};
  const runActions = new Map<string, { readonly value: ReadValues["run-actions"]; readonly at: string }>();
  let projects: ProjectList | undefined;

  let queueOpen = false;
  let queueActive = false;
  let queuePending = false;
  let cancelQueue: Cancel | undefined;
  let queueTimer: TimerHandle | undefined;

  const approvalTasks = new Map<string, ApprovalTask>();
  const listeners = new Set<() => void>();

  let snapshot: BoardSnapshot = {
    connection,
    silentSince,
    restarting: false,
    project: undefined,
    now,
    itemId,
    approvals: approvalsMap,
    usage: usageState,
    told,
    sent: {},
    review: reviewState,
    checkpoints: checkpoints.state(),
    runHistory,
    live: liveState,
    numbers: countedState,
    queue: queueState,
  };

  /** What the page keeps beside this controller. */
  let throwAwayRest: (problem: Refusal) => void = () => {};
  /** Other projects that the factory refused, and until when that answer is given again without asking. */
  const refusedOthers = new Map<string, { readonly problem: "login_refused" | "no_project"; readonly until: number }>();

  // A refused item may no longer exist. Check the project even after navigating away.
  // The board comes back only once this read succeeds.
  let refused: ReadQuery | undefined;

  function current() {
    if (connection.state !== "shown" || projects?.state !== "listed") return { connection };
    const { board } = connection;
    const project = projects.rows.find((row) => row.projectId === board.projectId);
    const closed = closedText(project);
    return { project, connection: closed === undefined ? connection : { ...connection, board: { ...board, closed } } };
  }

  function notify() {
    const view = current();
    snapshot = {
      connection: view.connection,
      silentSince,
      restarting: restart?.begun === true && !isLate(restart.toldAt, now),
      project: view.project,
      now,
      itemId: refused ? undefined : itemId,
      approvals: approvalsMap,
      usage: usageState,
      told,
      sent: sentNow(view.connection),
      review: reviewState,
      checkpoints: checkpoints.state(),
      runHistory,
      live: liveState,
      numbers: countedState,
      queue: queueState,
    };
    for (const listener of listeners) listener();
  }

  function rebuildApprovals() {
    const next: Record<string, Asked> = {};
    for (const [key, task] of approvalTasks) next[key] = task.state;
    approvalsMap = next;
  }

  // Settle even if the source ignores abort. Only the first answer or failure wins.
  function request<T>(send: (signal: AbortSignal) => Promise<T>, withinMs: number) {
    const attempt = new AbortController();
    const { promise, resolve } = Promise.withResolvers<T | typeof OFFLINE>();
    const fail = () => resolve(OFFLINE);
    const cancel = () => {
      clock.clearTimeout(timer);
      fail();
      attempt.abort();
    };
    const timer = clock.setTimeout(cancel, withinMs);
    try {
      send(attempt.signal).then(resolve, fail);
    } catch {
      fail();
    }
    return { cancel, result: promise.finally(() => clock.clearTimeout(timer)) };
  }

  function read<Q extends ReadQuery>(query: Q, receive: (answer: ReadResult<Q["kind"], Problem>) => void): Cancel {
    // A stopped controller belongs to a project that the page has left, and asks nothing more.
    if (!started) return () => {};
    const within = query.kind === "queue" ? QUEUE_WITHIN_MS : READ_WITHIN_MS;
    const pending = request((signal) => source.read(query, signal), within);
    let cancelled = false;
    void pending.result.then((answer) => {
      if (cancelled) return;
      if (answer.ok) {
        if (query.kind === "run-actions") {
          const { canOpen, attachCommand, attachHidden } = answer.value as ReadValues["run-actions"];
          runActions.set(query.id, {
            value: {
              canOpen,
              ...(attachCommand?.trim() && { attachCommand: " " }),
              ...(attachHidden && { attachHidden }),
            },
            at: answer.at,
          });
        }
        return receive(answer);
      }
      const { problem } = answer;
      const other = query.kind === "board" || query.kind === "queue" ? query.projectId : undefined;
      if (isRefusal(problem)) {
        if (other !== undefined && problem !== "signed_out")
          refusedOthers.set(other, { problem, until: clock.now() + askAgainMs(restart, clock.now()) });
        // Whoever asked hears nothing more. The next list asks for the project again and gets what was noted here.
        return throwAway(problem, other === undefined ? query : undefined);
      }
      if (other === undefined && refused) return throwAway("login_refused", query);
      receive({ ok: false, problem });
    });
    return () => {
      cancelled = true;
      pending.cancel();
    };
  }

  // Other projects may still answer even when the selected board is unavailable.
  const canList = () =>
    (connection.state === "shown" && itemId === undefined) || (connection.state === "failed" && !refused);

  function listRead<Q extends Extract<ReadQuery, { kind: "board" | "queue" | "activity" }>>(
    query: Q,
    receive: (result: ReadResult<Q["kind"], Problem>) => void,
  ): Cancel {
    if (!started || !visible || !canList() || (query.kind === "activity" && connection.state !== "shown"))
      return () => {};
    const stop = read(query, (answer) => {
      listReads.delete(cancel);
      receive(answer);
    });
    const cancel = () => {
      listReads.delete(cancel);
      stop();
    };
    listReads.add(cancel);
    return cancel;
  }

  function otherProject<Q extends Extract<ReadQuery, { kind: "board" | "queue" }>>(
    projectId: string,
    retry: boolean,
    receive: (result: ReadResult<Q["kind"], Problem>) => void,
    query: Q,
  ): Cancel {
    const known = refusedOthers.get(projectId);
    if (known && !retry && clock.now() < known.until && canList()) {
      const { problem } = known;
      const timer = clock.setTimeout(() => receive({ ok: false, problem }), 0);
      return () => clock.clearTimeout(timer);
    }
    return listRead(query, receive);
  }

  /**
   * The one place that throws away everything kept, of all projects, once the factory refuses anything. Without a query
   * the refusal wasn't about the page's own project. Its board is then read afresh and tells whether the login is good.
   */
  function throwAway(problem: Refusal, query?: ReadQuery) {
    source.forget?.();
    if (problem === "signed_out") return reset("signed_out");
    left = {};
    runActions.clear();
    // What was asked for before the refusal is thrown away, too.
    for (const cancel of listReads) cancel();
    if (query) {
      clearBoardPoll();
      stopReceipts();
      refused =
        problem === "no_project" ? undefined : query.kind === "queue" ? { kind: "queue", askNow: false } : BOARD;
      if (problem === "no_project") silentSince ??= clock.now();
      connection = { state: "failed", problem };
      // The other projects can be on the page then, and each refusal takes them away.
      const pause = problem === "no_project" ? askAgainMs(restart, clock.now()) : BOARD_EVERY_MS;
      boardTimer = clock.setTimeout(pollBoard, pause);
    } else if (connection.state !== "failed") {
      clearBoardPoll();
      stopReceipts();
      connection = { state: "loading" };
    }
    syncEffects(false);
    throwAwayRest(problem);
    notify();
    if (connection.state === "loading") pollBoard();
  }

  function stopRunHistory() {
    cancelRunHistory?.();
    cancelRunHistory = undefined;
    retryRunHistory = 0;
  }

  function clearBoardPoll() {
    if (boardTimer !== undefined) {
      clock.clearTimeout(boardTimer);
      boardTimer = undefined;
    }
    cancelBoard?.();
    cancelBoard = undefined;
    boardPending = false;
  }

  /** The presses stay open, so the next board asks for them anew. */
  function stopReceipts() {
    for (const cancel of receipts.values()) cancel();
    receipts.clear();
  }

  function clearQueuePoll() {
    if (queueTimer !== undefined) {
      clock.clearTimeout(queueTimer);
      queueTimer = undefined;
    }
    cancelQueue?.();
    cancelQueue = undefined;
    queuePending = false;
  }

  function stopApprovalTask(task: ApprovalTask) {
    if (task.timer !== undefined) clock.clearTimeout(task.timer);
    task.timer = undefined;
    task.cancel?.();
    task.cancel = undefined;
  }

  // Drop both published data and pending work before another session or project can be shown.
  function clearData() {
    session.abort();
    session = new AbortController();
    // A command may have arrived even though this session won't hear its answer.
    for (const { commandId, outcome } of Object.values(presses))
      if (outcome === "sending") presses = answered(presses, commandId, { state: "unknown" }, clock.now());
    cancelSession?.();
    cancelSession = undefined;
    clearBoardPoll();
    connection = { state: "loading" };
    silentSince = undefined;
    left = {};
    runActions.clear();
    refusedOthers.clear();
    stopReceipts();
    presses = withoutRead(presses);
    syncEffects(false);
  }

  function reset(state: "loading" | "signed_out") {
    const ended = state === "signed_out" && (connection.state === "shown" || refused !== undefined);
    if (state === "signed_out") refused = undefined;
    clearData();
    connection = ended ? { state: "signed_out", ended: true } : { state };
    if (state === "signed_out") throwAwayRest(state);
    now = clock.now();
    notify();
  }

  function pollApproval(task: ApprovalTask) {
    stopApprovalTask(task);
    task.complete = false;
    if (!started || !visible) return;
    task.cancel = read(
      { kind: "approval", approvalId: task.approvalId, ...(task.whole && { whole: true }) },
      (result) => {
        task.cancel = undefined;
        const detail = result.ok ? result.value : undefined;
        const same =
          detail?.approvalId === task.approvalId && detail.scopeDigest === task.scopeDigest && detail.pending;
        task.state = same ? { state: "read", detail } : { state: "unreadable" };
        // The digest covers the rest, so one full answer stays true.
        task.complete =
          same &&
          detail.decidable === task.decidable &&
          detail.change.state !== "unreadable" &&
          detail.critical.state !== "unknown" &&
          detail.returns !== undefined;
        if (!task.complete && visible) task.timer = clock.setTimeout(() => pollApproval(task), APPROVAL_EVERY_MS);
        rebuildApprovals();
        notify();
      },
    );
  }

  function stopLive() {
    if (liveTimer !== undefined) clock.clearTimeout(liveTimer);
    liveTimer = undefined;
    cancelLive?.();
    cancelLive = undefined;
  }

  function liveIsOld() {
    if (oldTimer !== undefined) clock.clearTimeout(oldTimer);
    oldTimer = undefined;
    if (liveState.state === "read") liveState = { ...liveState, old: true };
  }

  function pollLive() {
    stopLive();
    const runId = liveRun;
    if (!started || !visible || runId === undefined || liveOver) return;
    const askedAt = clock.now();
    cancelLive = read({ kind: "activity", runId }, (result) => {
      cancelLive = undefined;
      liveIsOld();
      if (result.ok) {
        // An answer that was long on its way can be as old as its question.
        const left = askedAt + LIVE_OLD_MS - clock.now();
        liveState = { state: "read", activity: result.value, old: left <= 0 };
        liveOver = RUN_OVER.includes(result.value.phase);
        if (liveOver) syncEffects();
        if (left > 0)
          oldTimer = clock.setTimeout(() => {
            liveIsOld();
            notify();
          }, left);
      } else if (liveState.state !== "read") liveState = { state: "unreadable" };
      if (!liveOver) liveTimer = clock.setTimeout(pollLive, LIVE_EVERY_MS);
      notify();
    });
  }

  function stopNumbers() {
    if (numbersTimer !== undefined) clock.clearTimeout(numbersTimer);
    numbersTimer = undefined;
    cancelNumbers?.();
    cancelNumbers = undefined;
  }

  function pollNumbers() {
    stopNumbers();
    if (!started || !visible || countedState.state === "closed") return;
    const next = clock.now() + NUMBERS_EVERY_MS;
    cancelNumbers = read({ kind: "numbers" }, (result) => {
      cancelNumbers = undefined;
      if (result.ok) left = { ...left, numbers: result.value };
      countedState = left.numbers
        ? { state: "read", numbers: left.numbers, failed: !result.ok }
        : { state: "unreadable" };
      numbersTimer = clock.setTimeout(pollNumbers, next - clock.now());
      notify();
    });
  }

  function pollQueue(askNow: boolean) {
    if (!started || !queueActive) return;
    if (!askNow && !visible) return;
    if (!askNow && cancelQueue !== undefined) return;
    if (queueTimer !== undefined) {
      clock.clearTimeout(queueTimer);
      queueTimer = undefined;
    }
    cancelQueue?.();
    const readAt = clock.now();
    cancelQueue = read({ kind: "queue", askNow }, (result) => {
      cancelQueue = undefined;
      const { savedAt: _, ...previousQueue } = queueState;
      queueState = result.ok
        ? {
            queue: result.value,
            readAt,
            refreshFrom: askNow ? result.value.refreshFrom : queueState.refreshFrom,
            failed: false,
            refreshing: false,
          }
        : {
            ...previousQueue,
            failed: true,
            refreshing: false,
          };
      if (result.ok || left.queue?.readAt === undefined) left = { ...left, queue: queueState };
      // The queue alone can fail. When the whole factory is away, the page has to know it at once.
      if (!result.ok && connection.state === "shown" && silentSince === undefined) pollBoardSoon();
      if (queuePending && visible) {
        queuePending = false;
        pollQueue(false);
      } else {
        const delay = result.ok && result.value.asking ? QUEUE_SOON_MS : QUEUE_EVERY_MS;
        queueTimer = clock.setTimeout(() => {
          queueTimer = undefined;
          if (visible) pollQueue(false);
        }, delay);
      }
      notify();
    });
    if (askNow) {
      queueState = { ...queueState, refreshing: true };
      notify();
    }
  }

  // A step can change faster than usage answers. Finish the read, then catch up to the latest step.
  function pollUsage() {
    if (!started || !visible || cancelUsage || !usageItem || !usageStep || usageStep === askedUsageStep) return;
    askedUsageStep = usageStep;
    cancelUsage = read({ kind: "usage", itemId: usageItem }, (result) => {
      cancelUsage = undefined;
      if (result.ok) usageState = { state: "read", usage: result.value, at: result.at };
      else if (connection.state !== "shown" || !connection.restored || usageState.state !== "read")
        usageState = { state: "unreadable" };
      pollUsage();
      notify();
    });
  }

  /** Reconciles item usage, open approval reads, and queue polling with the current screen and board. */
  function syncEffects(queueWhileLoading = true) {
    const board = connection.state === "shown" ? connection.board : undefined;

    if (!canList()) for (const cancel of listReads) cancel();
    // What a page showed before stands there again at once. Its own read then renews it.
    const failed = connection.state === "shown" && connection.problem !== undefined;

    const wantNumbers = board !== undefined && numbersViews > 0;
    if (wantNumbers !== (countedState.state !== "closed")) {
      if (!wantNumbers) countedState = { state: "closed" };
      else {
        const saved = left.numbers === undefined ? source.kept?.({ kind: "numbers" })?.value : undefined;
        if (saved) left = { ...left, numbers: saved };
        countedState = left.numbers
          ? { state: "read", numbers: left.numbers, failed: failed || !!saved }
          : { state: "loading" };
      }
      pollNumbers();
    }

    const wantQueue =
      started &&
      queueOpen &&
      (board !== undefined || (queueWhileLoading && connection.state === "loading" && source.hasSession?.() !== false));
    if (wantQueue && !queueActive) {
      queueActive = true;
      const saved = left.queue === undefined ? source.kept?.({ kind: "queue", askNow: false }) : undefined;
      if (saved)
        left = {
          ...left,
          queue: { queue: saved.value, savedAt: saved.at, failed: false, refreshing: false },
        };
      queueState = left.queue
        ? { ...left.queue, failed: (left.queue.readAt !== undefined && failed) || left.queue.failed }
        : EMPTY_QUEUE;
      pollQueue(false);
    } else if (!wantQueue && queueActive) {
      queueActive = false;
      clearQueuePoll();
      queueState = EMPTY_QUEUE;
    }

    // Item usage and approval details run only on a valid open item page.
    const validItem = board !== undefined && itemId !== undefined && isId(itemId) ? itemId : undefined;
    const itemView = validItem !== undefined && board !== undefined ? itemOf(board, validItem, now) : undefined;

    if (validItem !== usageItem) {
      cancelTalk?.();
      cancelTalk = undefined;
      told = { state: "loading" };
      cancelUsage?.();
      cancelUsage = undefined;
      askedUsageStep = undefined;
      const saved = validItem && source.kept?.({ kind: "usage", itemId: validItem });
      usageState = saved ? { state: "read", usage: saved.value, at: saved.at } : { state: "loading" };
    }

    const step = itemView?.step;
    const anotherItem = validItem !== usageItem;
    const another = anotherItem || step !== usageStep;
    const restored = connection.state === "shown" && connection.restored === true;
    const recovered = restoredTicket && !restored;
    restoredTicket = restored;
    if (another || recovered) {
      if (anotherItem) runHistory = undefined;
      stopRunHistory();
      // Each step can begin a new review, so what an earlier one said does not stay.
      cancelReview?.();
      cancelReview = undefined;
      if (another)
        reviewState =
          anotherItem && validItem ? source.kept?.({ kind: "review", itemId: validItem })?.value : undefined;
      usageItem = validItem;
      usageStep = visible ? step : undefined;
      if (started && visible && validItem !== undefined && itemView?.reviewed)
        cancelReview = read({ kind: "review", itemId: validItem }, (result) => {
          cancelReview = undefined;
          if (result.ok) reviewState = result.value;
          notify();
        });
    }
    if (
      started &&
      visible &&
      validItem !== undefined &&
      !failed &&
      !restored &&
      !cancelRunHistory &&
      now >= retryRunHistory
    ) {
      cancelRunHistory = read({ kind: "run-history", id: validItem }, (result) => {
        cancelRunHistory = undefined;
        retryRunHistory = clock.now() + 60_000;
        runHistory = !result.ok && runHistory?.ok ? { ...runHistory, old: true } : result;
        notify();
      });
    }
    pollUsage();

    if (itemView?.run !== liveRun) {
      liveRun = itemView?.run;
      liveOver = false;
      liveIsOld();
      liveState = { state: liveRun === undefined ? "none" : "loading" };
      pollLive();
    }

    checkpoints.follow({ itemId: validItem, step, run: liveRun, over: liveOver, restored });

    const open = itemView?.open ?? [];
    const wanted = new Set(open.map(({ approvalId, scopeDigest }) => approvalKey(approvalId, scopeDigest)));
    let approvalsDirty = false;
    for (const [key, task] of approvalTasks) {
      if (!wanted.has(key)) {
        stopApprovalTask(task);
        approvalTasks.delete(key);
        approvalsDirty = true;
      }
    }
    for (const approval of open) {
      const key = approvalKey(approval.approvalId, approval.scopeDigest);
      const existing = approvalTasks.get(key);
      if (!existing) {
        // The digest covers what was read, so the last answer about the same request stands until the new one comes.
        const { approvalId, scopeDigest, decidable } = approval;
        const last = [true, false]
          .map((whole) => ({ whole, detail: source.cached?.({ kind: "approval", approvalId, whole })?.value }))
          .find(
            ({ detail }) => detail?.pending && detail.scopeDigest === scopeDigest && detail.decidable === decidable,
          );
        const task: ApprovalTask = {
          approvalId,
          scopeDigest,
          decidable,
          state: last?.detail ? { state: "read", detail: last.detail } : { state: "loading" },
          complete: false,
          whole: last?.whole === true,
        };
        approvalTasks.set(key, task);
        approvalsDirty = true;
        pollApproval(task);
      } else if (existing.decidable !== approval.decidable) {
        existing.decidable = approval.decidable;
        pollApproval(existing);
      }
    }
    if (approvalsDirty) rebuildApprovals();
  }

  /** Asked with every new board, for as long as an agent can be told something. */
  function pollTalk() {
    if (!started || !visible || cancelTalk || connection.state !== "shown" || usageItem === undefined) return;
    const id = usageItem;
    const status = connection.board.items.find((row) => row.status.itemId === id)?.status.status;
    if (status !== "running" && status !== "paused") {
      told = { state: "loading" };
      return;
    }
    cancelTalk = read({ kind: "talk", itemId: id }, (result) => {
      cancelTalk = undefined;
      told = result.ok ? { state: "read", talk: result.value } : { state: "unreadable" };
      notify();
    });
  }

  const sentNow = (view: Connection): Readonly<Record<string, Sent>> =>
    view.state !== "shown"
      ? {}
      : shown(presses, view, now, ({ approvalId, scopeDigest }) => {
          const asked = approvalTasks.get(approvalKey(approvalId, scopeDigest))?.state;
          return asked?.state === "read" ? asked.detail : undefined;
        });

  /** It goes on when the page shows something else, because the factory may have it already. */
  function send({ commandId, action }: Press) {
    const { signal } = session;
    notify();
    const pending = request(
      (attempt) => source.act({ commandId, action }, AbortSignal.any([signal, attempt])),
      action.kind === "take_over" ? 240_000 : ACT_WITHIN_MS,
    );
    signal.addEventListener("abort", pending.cancel, { once: true });
    void pending.result.then((answer) => {
      signal.removeEventListener("abort", pending.cancel);
      if (signal.aborted || !Object.values(presses).some((each) => each.commandId === commandId)) return;
      presses = answered(presses, commandId, "ok" in answer ? { state: "unknown" } : answer, clock.now());
      const problem = "ok" in answer ? undefined : refusalIn(answer);
      if (problem) return throwAway(problem);
      notify();
      pollBoardSoon();
      if (action.kind === "start" && queueActive) pollQueue(false);
    });
  }

  /** With each new board: what became of the presses that nobody can tell yet. */
  function readReceipts() {
    for (const commandId of unsettled(presses)) {
      if (receipts.has(commandId)) continue;
      const cancel = read({ kind: "receipt", commandId }, (result) => {
        receipts.delete(commandId);
        // Without a receipt it stays as it is. It can still be on its way.
        if (!result.ok || result.value.state === "unknown") return;
        presses = answered(presses, commandId, result.value, clock.now());
        notify();
      });
      receipts.set(commandId, cancel);
    }
  }

  /** The answer under way can be from before a change. */
  function pollBoardSoon() {
    if (cancelBoard) boardPending = true;
    else pollBoard();
  }

  function pollBoard(retry = false) {
    if (!started || !visible || connection.state === "signed_out") return;
    if (cancelBoard) return;
    if (boardTimer !== undefined) clock.clearTimeout(boardTimer);
    boardTimer = undefined;
    if (refused && refused.kind !== "board") {
      // Check access even if the owner has since opened another page. Read that page afresh afterwards.
      cancelBoard = read(refused, () => {
        cancelBoard = undefined;
        refused = BOARD;
        pollBoard();
      });
      return;
    }
    const before = startsToRead(presses);
    cancelBoard = read({ kind: "board", ...(retry && { retry }) }, (answer) => {
      cancelBoard = undefined;
      const last = connection.state === "shown" ? connection.board : undefined;
      const lost = answer.ok && lostParts(last, answer.value) && !isLate(silentSince ?? clock.now(), clock.now());
      const result = lost ? ({ ok: false, problem: "no_answer" } as const) : answer;
      const returns = result.ok && silentSince !== undefined;
      silentSince = result.ok ? undefined : (silentSince ?? clock.now());
      if (result.ok) {
        refused = undefined;
        if (connection.state === "shown" && connection.board.projectId !== result.value.projectId) {
          clearData();
        }
        // A press that nobody can tell about outlives an ended session, but not its project.
        if (pressesOf !== result.value.projectId) presses = {};
        pressesOf = result.value.projectId;
        presses = boardRead(presses, before, result.value);
        if (connection.state === "shown" && connection.restored && !cancelUsage) askedUsageStep = undefined;
        connection = { state: "shown", board: result.value };
        itemId = itemNamed(result.value, itemId);
        readReceipts();
        // Otherwise they would stay old until their next turn.
        if (returns && queueState.failed) pollQueue(false);
        if (returns && (countedState.state === "unreadable" || (countedState.state === "read" && countedState.failed)))
          pollNumbers();
      } else {
        connection =
          connection.state === "shown"
            ? { ...connection, problem: result.problem }
            : { state: "failed", problem: result.problem };
      }
      now = clock.now();
      syncEffects();
      pollTalk();
      if (boardPending && visible) {
        boardPending = false;
        pollBoard();
      } else {
        boardTimer = clock.setTimeout(pollBoard, BOARD_EVERY_MS);
      }
      notify();
    });
  }

  function scheduleTick() {
    if (!started) return;
    tickTimer = clock.setTimeout(() => {
      tickTimer = undefined;
      if (!started) return;
      now = clock.now();
      notify();
      scheduleTick();
    }, TICK_MS);
  }

  function onHint(hint: ChangeHint) {
    if (!started) return;
    if (hint === "signed_out") return reset("signed_out");
    if (!visible) return;
    if ((hint !== "queue" || refused?.kind === "queue") && connection.state !== "signed_out") {
      if (cancelBoard) boardPending = true;
      else pollBoard();
    }
    if ((hint === "queue" || hint === "all") && queueActive) {
      if (cancelQueue !== undefined) queuePending = true;
      else pollQueue(false);
    }
  }

  return {
    async actImmediate(action) {
      if (action.kind === "open_folder" && connection.state === "shown" && connection.restored)
        return { state: "refused", code: "stale_revision" };
      const { signal } = session;
      const outcome = await source
        .act({ commandId: newId(), action }, AbortSignal.any([signal, AbortSignal.timeout(ACT_WITHIN_MS)]))
        .catch((): Outcome => ({ state: "unknown" }));
      const problem = refusalIn(outcome);
      if (!signal.aborted && problem) throwAway(problem);
      return outcome;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    start() {
      if (started) return;
      started = true;
      now = clock.now();
      if (refused) connection = { state: "failed", problem: "login_refused" };
      unsubscribeChanges = source.changes(onHint);
      // Back on a project, its last answer in memory stands there at once. An answer saved for offline use is old.
      const cached = source.cached?.({ kind: "board" });
      const saved = cached ? undefined : source.kept?.({ kind: "board" });
      if (cached && connection.state === "loading") {
        connection = { state: "shown", board: cached.value, ...(cached.failed && { problem: "no_answer" }) };
        if (cached.failed) silentSince = now;
      }
      if (saved && connection.state === "loading") {
        connection = { state: "shown", board: saved.value, problem: "offline", restored: true };
        silentSince = now;
      }
      scheduleTick();
      pollBoard();
      syncEffects();
      notify();
    },
    stop() {
      if (!started) return;
      started = false;
      unsubscribeChanges?.();
      unsubscribeChanges = undefined;
      if (tickTimer !== undefined) {
        clock.clearTimeout(tickTimer);
        tickTimer = undefined;
      }
      reset("loading");
    },
    async signIn(code) {
      cancelSession?.();
      const pending = request((signal) => source.signIn(code, signal), READ_WITHIN_MS);
      cancelSession = pending.cancel;
      const result = await pending.result;
      if (cancelSession !== pending.cancel) return OFFLINE;
      cancelSession = undefined;
      if (result.ok) {
        reset("loading");
        pollBoard();
        syncEffects();
        notify();
      }
      return result;
    },
    async signOut() {
      if ((connection.state !== "shown" && connection.state !== "failed") || cancelSession) return false;
      const pending = request((signal) => source.endSession(signal), READ_WITHIN_MS);
      cancelSession = pending.cancel;
      const result = await pending.result;
      if (cancelSession !== pending.cancel) return false;
      cancelSession = undefined;
      if (result !== true) return false;
      presses = {};
      reset("signed_out");
      return true;
    },
    refreshQueue() {
      if (started && queueActive) pollQueue(true);
    },
    act(action, about) {
      if (connection.state !== "shown" || connection.restored) return;
      const before = presses[actionKey(action)];
      if (before && (isOpen(before) || isStarted(before))) return;
      const press = { commandId: newCommandId(), action };
      presses = begun(presses, press, about);
      send(press);
    },
    sendAgain(key) {
      now = clock.now();
      const press = sentNow(current().connection)[key];
      if (!press?.again) return notify();
      presses = repeated(presses, key);
      send(press);
    },
    stopWaiting(key) {
      presses = without(presses, key);
      notify();
    },
    outcomesShown(commandIds) {
      presses = markRead(presses, commandIds);
    },
    dropReadOutcomes() {
      presses = withoutRead(presses);
      notify();
    },
    showWhole(approvalId, scopeDigest) {
      const task = approvalTasks.get(approvalKey(approvalId, scopeDigest));
      if (!task || task.whole) return;
      task.whole = true;
      pollApproval(task);
    },
    setItemId(name) {
      const nextItemId = connection.state === "shown" ? itemNamed(connection.board, name) : name;
      if (nextItemId === itemId) return;
      itemId = nextItemId;
      presses = withoutRead(presses);
      syncEffects();
      pollTalk();
      notify();
    },
    readDetail: read,
    cachedDetail: (query) => source.cached?.(query)?.value,
    keptActivity: (runId) => source.kept?.({ kind: "activity", runId })?.value,
    keptResearch: (id) => source.kept?.({ kind: "research", id })?.value,
    keptRunActions: (id) => {
      const kept = runActions.get(id) ?? source.kept?.({ kind: "run-actions", id });
      return kept && { value: kept.value, at: kept.at };
    },
    readActivity(runId, receive) {
      return listRead({ kind: "activity", runId }, receive);
    },
    readProject: (projectId, receive, retry = false) =>
      otherProject(projectId, retry, receive, { kind: "board", projectId, ...(retry && { retry }) }),
    readProjectQueue: (projectId, receive) =>
      otherProject(projectId, false, receive, { kind: "queue", askNow: false, projectId }),
    setNumbersOpen(open) {
      numbersViews += open ? 1 : -1;
      syncEffects();
      notify();
    },
    setQueueOpen(open) {
      if (queueOpen === open) return;
      queueOpen = open;
      if (!open) presses = withoutRead(presses);
      syncEffects();
      notify();
    },
    setProjects(list) {
      const first = projects?.state === "listed" && !namesProject(projects) && namesProject(list);
      projects = list;
      notify();
      if (first && connection.state === "failed" && connection.problem === "no_project") pollBoardSoon();
    },
    setRestart(next) {
      if (next?.toldAt === restart?.toldAt && next?.begun === restart?.begun) return;
      restart = next;
      notify();
    },
    setVisible(nextVisible) {
      visible = nextVisible;
      now = clock.now();
      // Out of sight nobody asked, so a silence begins with the next question.
      silentSince = undefined;
      checkpoints.setVisible(visible);
      if (!visible) {
        stopRunHistory();
        for (const cancel of listReads) cancel();
        stopLive();
        stopNumbers();
        liveIsOld();
      }
      if (started && visible) syncEffects();
      notify();
      if (started && visible) {
        if (connection.state !== "signed_out") pollBoard();
        if (queueActive && cancelQueue === undefined) pollQueue(false);
        if (cancelLive === undefined) pollLive();
        if (cancelNumbers === undefined) pollNumbers();
        for (const task of approvalTasks.values()) {
          if (!task.complete && !task.cancel) pollApproval(task);
        }
      }
    },
    refreshClock() {
      now = clock.now();
      notify();
    },
    refresh: pollBoardSoon,
    retryBoard: () => pollBoard(true),
    refused(problem) {
      if (started && connection.state !== "signed_out") throwAway(problem);
    },
    onRefusal(next) {
      throwAwayRest = next;
    },
  };
}
