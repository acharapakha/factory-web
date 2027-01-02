import { createHash } from "node:crypto";
import { ApiError, createClient } from "@acharapakha/factory-client/sdk";
import { changeText, type TakeoverActor } from "@acharapakha/factory-client/words";
import { canTakeOver, type Outcome, outcomeOf } from "./actions.ts";
import { chatClient } from "./chat.ts";
import { lastSignalAt } from "./page/run-state.ts";
import { UNSEEN } from "./page/visible-text.ts";
import { queueLinks, queueRead } from "./queue-read.ts";
import { type RunActions, runClient } from "./run-actions.ts";

type Client = ReturnType<typeof createClient>;
type Inline = Extract<
  Awaited<ReturnType<Client["getInbox"]>>["entries"][number]["body"]["value"],
  { variant: "inline" }
>;
type ApprovalView = Extract<Inline["data"], { variant: "approval" }>["view"];

type Mark = NonNullable<Awaited<ReturnType<Client["getApprovalMark"]>>["mark"]>;
type Hit = Mark["hits"][number];
type Returns = Awaited<ReturnType<Client["getApprovalReturns"]>>;

/** Whether a rule of the factory found something in the change that always waits for the owner. */
export type Critical =
  | { readonly state: "critical"; readonly hits: readonly Hit[] }
  | { readonly state: "not_critical" }
  | { readonly state: "unknown" };
export interface OpenApproval {
  readonly approvalId: string;
  readonly itemId?: string;
  readonly title: string;
  readonly createdAt: string;
  readonly critical: Critical;
  /** What a decision is about. Another digest is another request, even under the same ID. */
  readonly scopeDigest: string;
  /** Whether the factory takes a decision on it now. */
  readonly decidable: boolean;
}
/** The exact change, or why there is none to show. */
export type Change =
  | {
      readonly state: "shown";
      readonly commit: string;
      readonly digest: string;
      readonly byteCount: number;
      /** Files in the whole change. Git names one twice when its kind changes. */
      readonly fileCount: number;
      readonly lines: readonly string[];
      /** Lines at the end that are not in `lines`. */
      readonly leftOut: number;
      /** Lines with signs that are written out, and files whose content is not shown, in the whole change. */
      readonly writtenOut: number;
      readonly binaryFiles: number;
    }
  | { readonly state: "none" | "unreadable" | "differs" };
/** All that belongs to one digest. Whether it still waits is what the board says. */
export interface ApprovalDetail {
  readonly approvalId: string;
  readonly scopeDigest: string;
  readonly pending: boolean;
  readonly title: string;
  /** Whether this answer says so, too. That of the board can be older or newer. */
  readonly decidable: boolean;
  /** One fact per line. */
  readonly would: readonly string[];
  readonly untrusted: boolean;
  readonly critical: Critical;
  /** The review named by this approval, including one carried over a verified join. */
  readonly review?: { readonly runId: string; readonly joined: boolean };
  readonly steps: readonly {
    readonly id: string;
    readonly action: string;
    readonly target: string;
    readonly revision?: string;
    readonly commit?: string;
    readonly conditions: string;
  }[];
  readonly evidence: readonly { readonly name: string; readonly digest: string }[];
  readonly change: Change;
  /** Whether the change can go back to the agent and how many times it has already been sent back. */
  readonly returns?: { readonly state: Returns["state"]; readonly used: number };
}
/** A question of an agent that still waits for an answer. */
export interface OpenQuestion {
  readonly itemId: string;
  readonly id: string;
  readonly pipelineId: string;
  readonly runId: string;
  /** Of the question. The one for an instruction is that of `Talk`. */
  readonly revision: string;
  /** The place in the conversation of its item. */
  readonly sequence: number;
  readonly openedAt: string;
  readonly text: string;
  readonly options: readonly string[];
  readonly waitUntil: string;
}
/** A step that only a person can do. */
export interface OpenStep {
  readonly stepId: string;
  readonly goal: string;
  readonly createdAt: string;
  readonly waitingCount: number;
  /** The items at work that are known to wait for it. */
  readonly itemIds?: readonly string[];
}
export interface Chat {
  readonly state: "idle" | "answering" | "failed";
  readonly turns: readonly {
    readonly id: string;
    readonly question: Lines;
    readonly answer: Lines | null;
    readonly failure: string | null;
    readonly sources: readonly string[];
  }[];
}

/** What was said to the agent of one item, and which one is there to hear more. */
export interface Talk {
  /** Absent while no agent writes. An instruction names both, so that it reaches this one or nobody. */
  readonly writer?: { readonly runId: string; readonly revision: string };
  readonly remarks: readonly {
    readonly id: string;
    readonly text: string;
    readonly state: "pending" | "received" | "cancelled";
  }[];
}
/** Each visit of an item to a stage, with the steps that its agents told. Those texts are the agents' own. */
export type Visits = Awaited<ReturnType<Client["getWorkPath"]>>["passes"];
/** Whether tickets start by themselves, and how many may be open at once. The IDs are those of all that are open. */
export type Admission = Pick<
  Awaited<ReturnType<Client["getAdmission"]>>,
  "mode" | "maxOpen" | "draining" | "activeItemIds"
>;
type StepDetails = Awaited<ReturnType<Client["getHumanStepDetails"]>>;
export type Step = Pick<StepDetails["view"], "stepId" | "state" | "instructions"> & Pick<StepDetails, "revision">;
type ResearchResult = Awaited<ReturnType<Client["getResearchResult"]>>["result"];
type Report = Extract<ResearchResult, { variant: "report" }>["report"]["body"];
/** What an agent wrote, line by line. */
export type Lines = readonly string[];
export type Research =
  | { readonly variant: "none" }
  | { readonly variant: "unavailable" }
  | {
      readonly variant: "brief";
      readonly resultDigest: string;
      readonly traversalId: string;
      /** Only while the factory waits for a direction. */
      readonly expectedRevision?: string;
      readonly summary: Lines;
      readonly questions: readonly Lines[];
      readonly directions: readonly Lines[];
    }
  | ({ readonly variant: "report"; readonly references: Report["references"] } & Readonly<
      Record<Exclude<keyof Report, "references">, Lines>
    >);
export interface Board {
  readonly takeoverActors?: Readonly<Record<string, TakeoverActor>>;
  /** The installed client can ask which controls a run offers. */
  readonly runTools?: true;
  /** The operations offered to this caller in this project. Missing if the check failed. */
  readonly operations?: readonly string[];
  /** Only the first profile in the lead binding, as reported by the recorded setup. */
  readonly leadAgent?: { readonly model: string; readonly effort: string; readonly origin?: string };
  readonly projectId: string;
  /** When the factory was asked. */
  readonly asOf: string;
  readonly items: Awaited<ReturnType<Client["listWork"]>>["items"];
  /** Whether the factory has other items, which are not here. */
  readonly older: boolean;
  /** Null when the inbox can't be read. */
  readonly approvals: readonly OpenApproval[] | null;
  /** Whether the inbox was read to its end. */
  readonly allApprovals: boolean;
  /** Why the project takes no tickets. The page adds it from the list of all projects, and the server never sends it. */
  readonly closed?: string;
  /** What each agent at work said last. Those whose words can't be read are missing. */
  readonly checkpoints?: readonly { readonly runId: string; readonly now: string }[];
  readonly agentSignals?: readonly AgentSignal[];
  /** Absent when it can't be read. */
  readonly admission?: Admission;
  /** Absent when they can't be read. */
  readonly questions?: readonly OpenQuestion[];
  /** Instead of `questions` when only some conversations could be read. There may be more. */
  readonly partialQuestions?: readonly OpenQuestion[];
  /** Steps that only a person can do. Absent when they can't all be read. */
  readonly steps?: readonly OpenStep[];
  /** Instead of `steps` when the factory's list goes on. There may be more. */
  readonly partialSteps?: readonly OpenStep[];
}
export interface AgentSignal {
  readonly runId: string;
  readonly lastActiveAt?: string;
  readonly silent?: true;
  readonly report?: {
    readonly activity: string;
    readonly percent: number;
    readonly minutes: number;
    readonly at: string;
  };
}
/** What the agents of one item used. A unit that is absent is not known. */
export interface ItemUsage {
  readonly quantitiesByUnit: readonly { readonly unit: string; readonly quantity: number }[];
}
/** What the agent of one run does in its present turn. The factory gives no text, file name or command with it. */
export type Activity = Omit<Awaited<ReturnType<Client["getRunActivity"]>>, "projectId" | "attemptId"> & {
  /** What the agent said in this turn. Null when it can't be read, absent outside a turn and with an older factory. */
  readonly said?: Said | null;
  /** Timestamp of the latest live message when private text was dropped in memory. */
  readonly lastMessageAt?: string;
};
export type LatestCommand =
  { readonly unsupported: true } | Pick<Awaited<ReturnType<Client["getRunCommand"]>>, "turn" | "snapshot">;
type RunOutput = Awaited<ReturnType<Client["getRunOutput"]>>;
/** The agent's own words, which prove nothing. */
export interface Said extends Pick<RunOutput, "state" | "omitted"> {
  /** The output read was behind the activity. Its words are never sent. */
  readonly earlierTurn?: number;
  readonly messages: readonly (Pick<RunOutput["messages"][number], "sequence" | "at" | "cut"> & {
    readonly lines: readonly string[];
  })[];
}
/** What a second agent said about the finished change. Every text in it is that agent's own. */
export type Review = Awaited<ReturnType<Client["getWorkReview"]>>["review"];
type ItemRun = Awaited<ReturnType<Client["getItemRunSpend"]>>["runs"][number];
export interface RunHistory {
  readonly runs: readonly Pick<
    ItemRun,
    | "runId"
    | "tryNumber"
    | "part"
    | "purpose"
    | "result"
    | "program"
    | "model"
    | "startedAt"
    | "endedAt"
    | "pricedUsd"
    | "atMost"
    | "countsComplete"
    | "unpriced"
  >[];
  readonly reviews: readonly Extract<Review, { variant: "answered" }>[];
}
/** An estimate at list prices. */
export interface Cost {
  /** Null when no run of it has a price. */
  readonly usd: string | null;
  /** A higher rate than the real one may have been counted. */
  readonly atMost: boolean;
  /** Runs that used something that isn't in `usd`. */
  readonly unpriced: number;
}
/** One start of a ticket. A ticket that is started again has one more. */
export interface Attempt {
  readonly itemId: string;
  readonly ticket: string;
  readonly title?: string;
  readonly startedAt: string;
  readonly status: string;
  readonly kind?: string;
  /** When the item last went a step on. Of one that has ended this is its end. */
  readonly movedAt?: string;
  /** How many stages it entered, those that it entered again included. */
  readonly entries?: number;
  readonly endReason?: string;
}
interface StartSpend {
  readonly itemId: string;
  readonly cost: Cost;
  readonly tokens?: string | null;
  readonly gaps?: number;
}
export interface Numbers {
  readonly asOf: string;
  /** The newest start first. */
  readonly attempts: readonly Attempt[];
  /** Whether the factory has others, which are not here. */
  readonly older: boolean;
  /** Null when it can't be read. */
  readonly spend: {
    readonly priceListDate: string;
    readonly omitted?: number;
    readonly unlinked?: readonly StartSpend[];
    readonly tickets: readonly {
      readonly ticket: string;
      readonly total: Cost;
      readonly tries: readonly StartSpend[];
    }[];
  } | null;
}
export type ReadProblem = "login_refused" | "no_answer";
export class ReadFailed extends Error {
  readonly problem: ReadProblem;
  constructor(problem: ReadProblem) {
    super(problem);
    this.problem = problem;
  }
}

const TITLE_LIMIT = 300;
const WITHIN_MS = 10_000;
/** An answer waits no longer than this for what is only an addition to it. */
const ADDITION_WITHIN_MS = 2_000;
/** A page asks for the board every five seconds, and for the steps of its ticket as often. */
const PATHS_KEPT_MS = 6_000;
const ACTIVITY_KEPT_MS = 1_000;
/** A factory that doesn't pass on the words is asked again after this time. It may have been updated. */
const UNSAID_KEPT_MS = 60_000;
const NUMBERS_KEPT_MS = 20_000;
/** The factory's own list of what tickets cost ends here, too. */
const ATTEMPTS_LIMIT = 500;
const digestOf = (bytes: string | Uint8Array) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
/** What the evidence of an approval names when no rule found anything. */
const EMPTY_MARK = digestOf('{"hits":[]}');
/** More than this makes a browser slow. The terminal shows a longer change whole. */
const LINES_LIMIT = 5_000;
const SIGNS_LIMIT = 1_000_000;

function shownChange(commit: string, digest: string, bytes: Uint8Array, whole: boolean): Change {
  const { lines: all, writtenOut, binaryFiles } = changeText(bytes);
  const fileCount = new Set(all.filter((line) => /^!?diff --git /.test(line))).size;
  let signs = 0;
  // Only whole lines: a line that is cut could read as something else.
  const over = all.findIndex((line, index) => {
    signs += line.length;
    if (whole) return false;
    return index >= LINES_LIMIT || signs > SIGNS_LIMIT;
  });
  const lines = over < 0 ? all : all.slice(0, over);
  const leftOut = all.length - lines.length;
  return {
    state: "shown",
    commit,
    digest,
    byteCount: bytes.length,
    fileCount,
    lines,
    leftOut,
    writtenOut,
    binaryFiles,
  };
}

const decidable = ({ actions }: ApprovalView) =>
  actions.some(({ operationId }) => operationId === "SubmitApprovalDecision");

type Subtotal = Awaited<ReturnType<Client["getProjectSpend"]>>["total"];
const startSpend = ({ itemId, total }: { itemId: string; total: Subtotal }): StartSpend => ({
  itemId,
  cost: costOf(total),
  tokens: total.tokens,
  gaps: total.pendingAttempts + total.missingAttempts + total.legacyTurnsWithoutReports,
});
const costOf = (total: Subtotal): Cost => ({
  usd: total.pricedUsd,
  atMost: total.atMost,
  unpriced: total.unpricedAttempts + total.pendingAttempts + total.missingAttempts + total.legacyTurnsWithoutReports,
});

const linesOf = (text: string): Lines => text.replaceAll("\t", "  ").split(/\r\n|\n|\r/);

/** The answers for the actions and the words can be of two turns. Words of another one don't belong here. */
function saidIn({ turn, state, omitted, messages }: RunOutput, present: number): Said {
  if (turn !== present) {
    const earlier = turn !== null && turn < present;
    return {
      state: earlier && state === "withheld" ? state : "none",
      omitted: false,
      messages: [],
      ...(earlier && { earlierTurn: turn }),
    };
  }
  return {
    state,
    omitted,
    messages: messages.map(({ sequence, at, text, cut }) => ({
      sequence,
      at,
      cut,
      // Every other sign that a browser hides is written out. These two are common and turn nothing around.
      lines: text
        .replaceAll("\t", "  ")
        .replaceAll("\u{fe0f}", "")
        .split(/\r\n|\n|\r/),
    })),
  };
}

/** The installed SDK exposes the live messages. Keep only complete progress lines from the current turn. */
export function agentSignal(
  activity: Activity,
  output?: Pick<RunOutput, "runId" | "turn" | "state" | "messages">,
): AgentSignal | undefined {
  const { runId, turn, phase, freshness } = activity;
  if (phase !== "in_turn" || turn === null || freshness === "finished") return;
  const messages = output?.runId === runId && output.turn === turn && output.state === "text" ? output.messages : [];
  const active = lastSignalAt(activity, messages);
  const report = messages.reduceRight<AgentSignal["report"]>((found, { at, text, cut }) => {
    if (found) return found;
    const lines = text.split(/\r?\n/);
    if (cut) lines.pop();
    for (const line of lines.reverse()) {
      const match = /^Progress: ([A-Za-z]+(?:[ -][A-Za-z]+)*) \| (100|[1-9]?\d)% \| (0|[1-9]\d{0,3}) min$/.exec(line);
      if (match?.[1] && match[1].length <= 60 && Number(match[3]) <= 1440)
        return { activity: match[1], percent: Number(match[2]), minutes: Number(match[3]), at };
    }
    return undefined;
  }, undefined);
  return {
    runId,
    ...(active !== undefined && { lastActiveAt: new Date(active).toISOString() }),
    ...(freshness === "stale" && { silent: true }),
    ...(report && { report }),
  };
}

function shorten(text: string): string {
  const signs = [...text];
  return signs.length > TITLE_LIMIT ? `${signs.slice(0, TITLE_LIMIT).join("")}…` : text;
}

type Entry = Awaited<ReturnType<Client["getWriterConversation"]>>["entries"][number];

function openQuestion(
  itemId: string,
  pipelineId: string,
  { id, runId, revision, sequence, openedAt, text, options, waitUntil }: Extract<Entry, { variant: "question" }>,
): OpenQuestion {
  return { itemId, id, pipelineId, runId, revision, sequence, openedAt, text, options, waitUntil };
}

function openStep({
  stepId,
  goal,
  createdAt,
  waitingCount,
}: Awaited<ReturnType<Client["listHumanSteps"]>>["items"][number]): OpenStep {
  return { stepId, goal: shorten(goal), createdAt, waitingCount };
}

// Missing details can leave the rest of the answer useful. A refused login invalidates all of it.
function optional(error: unknown) {
  if (error instanceof ReadFailed) throw error;
  return undefined;
}

/** Asks the factory for what the board shows, and for nothing else. Every tab gets the same answer for a short while. */
export function boardReads(
  { baseUrl, token, projectId }: { readonly baseUrl: string; readonly token: string; readonly projectId: string },
  keepMs: number,
) {
  const client = createClient({ baseUrl, token, projectId });
  const runs = runClient(client);
  const chatApi = chatClient(client);
  let withLinks = queueLinks(projectId);
  let active = new AbortController();
  const deadline = () => AbortSignal.any([active.signal, AbortSignal.timeout(WITHIN_MS)]);
  /** The mark of an approval belongs to its exact content, so an answer stays true. */
  let marks = new Map<string, Critical>();
  type Path = Awaited<ReturnType<Client["getWorkPath"]>>;
  /** What the last board read of the items whose agents work, so that the page of one need not ask for it again. */
  let paths: { readonly of: ReadonlyMap<string, Promise<Path | undefined>>; readonly at: number } | undefined;
  type Check = (signal: AbortSignal) => Promise<unknown>;
  const checkProject = (signal: AbortSignal) => client.listWork({ limit: 1 }, { signal });
  let retry: Check | undefined;
  let offersRunCommand: boolean | undefined;
  let last: { readonly answer: Promise<Board>; readonly at: number; over: boolean } | undefined;

  /** Nothing that was read before a refusal is given out after it, also if another project was refused. */
  function refused() {
    last = undefined;
    counted = undefined;
    marks.clear();
    watched.clear();
    offersRunCommand = undefined;
    withLinks = queueLinks(projectId);
    paths = undefined;
  }

  // All tabs use one factory login. Even a reload must first prove access to the project.
  async function read<T>(
    signal: AbortSignal,
    send: (signal: AbortSignal) => Promise<T>,
    check: Check | "item" = send,
  ): Promise<T> {
    if (retry) {
      try {
        await retry(signal);
        signal.throwIfAborted();
        retry = undefined;
      } catch {
        throw new ReadFailed("login_refused");
      }
    }
    try {
      return await send(signal);
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof ApiError && ["unauthenticated", "access_denied"].includes(error.problem.code)))
        throw error;
      // Missing items and owner-only details give the same refusal as a missing project.
      if (check === "item" && error.problem.code === "access_denied") {
        await read(signal, checkProject);
        throw error;
      }
      tell(error);
      retry = check === "item" ? checkProject : check;
      refused();
      const failure = new ReadFailed("login_refused");
      active.abort(failure);
      active = new AbortController();
      throw failure;
    }
  }

  /** Not critical is only what the approval's own evidence says, too. Any answer that doesn't fit is `unknown`. */
  async function criticalOf({ scope, bundle }: ApprovalView, signal: AbortSignal): Promise<Critical> {
    const known = marks.get(`${scope.approvalId} ${scope.scopeDigest}`);
    if (known) return known;
    const { approvalId } = scope;
    const answer = await read(signal, (signal) => client.getApprovalMark(approvalId, { signal }), "item").catch(
      optional,
    );
    const hits = answer?.scopeDigest === scope.scopeDigest ? answer.mark?.hits : undefined;
    if (answer?.state === "critical" && hits?.length) return { state: "critical", hits };
    const named = bundle.items.filter(({ ref }) => ref.kind === "critical_mark");
    return answer?.state === "not_critical" &&
      hits?.length === 0 &&
      named.length === 1 &&
      named[0]?.digest === EMPTY_MARK
      ? { state: "not_critical" }
      : { state: "unknown" };
  }

  /** The items are worth showing even if the inbox doesn't answer. */
  async function approvals(signal: AbortSignal): Promise<Pick<Board, "approvals" | "allApprovals">> {
    const inbox = await read(signal, (signal) => client.getInbox({ state: "open", limit: 100 }, { signal })).catch(
      optional,
    );
    if (!inbox) return { approvals: null, allApprovals: false };
    const seen = new Map<string, Critical>();
    const open: OpenApproval[] = [];
    for (const { thread, createdAt, body } of inbox.entries) {
      const { value } = body;
      if (value.variant !== "inline" || value.data.variant !== "approval") continue;
      const { view } = value.data;
      if (view.state !== "pending") continue;
      const critical = await criticalOf(view, signal);
      if (critical.state !== "unknown") seen.set(`${view.scope.approvalId} ${view.scope.scopeDigest}`, critical);
      open.push({
        approvalId: view.scope.approvalId,
        ...(thread?.itemId !== undefined && { itemId: thread.itemId }),
        title: shorten(view.title),
        createdAt,
        critical,
        scopeDigest: view.scope.scopeDigest,
        decidable: decidable(view),
      });
    }
    if (!signal.aborted) marks = seen;
    return { approvals: open, allApprovals: inbox.next === undefined };
  }

  async function lastCheckpoints(items: Board["items"], within: AbortSignal) {
    const signal = AbortSignal.any([within, AbortSignal.timeout(ADDITION_WITHIN_MS)]);
    const working = items.filter(
      ({ status: { status, tasks } }) =>
        status === "running" && tasks.variant === "known" && tasks.items.some(({ state }) => state === "running"),
    );
    const asked = working.map(
      ({ status: { itemId } }) =>
        [itemId, read(signal, (signal) => client.getWorkPath(itemId, { signal }), "item").catch(optional)] as const,
    );
    // They were asked after the list, so none is older than the step of its item on that board.
    paths = { of: new Map(asked), at: performance.now() };
    return (await Promise.all(asked.map(([, path]) => path))).flatMap((path) => {
      const visit = path?.passes.at(-1);
      const last = visit?.checkpoints.at(-1);
      return last && visit?.endedAt === null ? [{ runId: last.runId, now: last.step.now }] : [];
    });
  }

  async function lastSignals(items: Board["items"], within: AbortSignal): Promise<AgentSignal[]> {
    const signal = AbortSignal.any([within, AbortSignal.timeout(ADDITION_WITHIN_MS)]);
    const runs = [
      ...new Set(
        items.flatMap(({ status: { status, tasks } }) =>
          status === "running" && tasks.variant === "known"
            ? tasks.items.flatMap(({ state, run }) =>
                state === "running" && run?.phase === "in_turn" ? [run.runId] : [],
              )
            : [],
        ),
      ),
    ];
    const signals: AgentSignal[] = [];
    for (let i = 0; i < runs.length && !signal.aborted; i += 6) {
      const batch = await Promise.all(
        runs.slice(i, i + 6).map(async (runId) => {
          const [activity, output] = await Promise.all([
            read(signal, (signal) => client.getRunActivity(runId, { signal }), "item").catch(optional),
            outputOf(runId, signal).catch(optional),
          ]);
          if (activity?.runId === runId && activity.projectId === projectId)
            return agentSignal(activity, output?.projectId === projectId ? output : undefined);
        }),
      );
      signals.push(...batch.flatMap((signal) => signal ?? []));
    }
    return signals;
  }

  async function admission(within: AbortSignal): Promise<Pick<Board, "admission">> {
    const signal = AbortSignal.any([within, AbortSignal.timeout(ADDITION_WITHIN_MS)]);
    const answer = await read(signal, (signal) => client.getAdmission({ signal }), "item").catch(optional);
    if (answer?.projectId !== projectId) return {};
    const { mode, maxOpen, draining, activeItemIds } = answer;
    return { admission: { mode, maxOpen, draining, activeItemIds } };
  }

  /** What the agents ask. An item that rests has no agent. */
  async function questions(
    items: Board["items"],
    signal: AbortSignal,
  ): Promise<Pick<Board, "questions" | "partialQuestions">> {
    const working = items.filter(({ status: { status } }) => status === "running" || status === "paused");
    const found = await Promise.all(
      working.map(async ({ status: { itemId } }) => {
        const talk = await read(signal, (signal) => client.getWriterConversation(itemId, { signal }), "item").catch(
          optional,
        );
        return talk?.entries.flatMap((entry) =>
          entry.variant === "question" && entry.state === "open" && entry.runId === talk.runId
            ? [openQuestion(itemId, talk.pipelineId, entry)]
            : [],
        );
      }),
    );
    const answered = found.filter((each) => each !== undefined);
    if (answered.length === found.length) return { questions: answered.flat() };
    return answered.length > 0 ? { partialQuestions: answered.flat() } : {};
  }

  async function steps(signal: AbortSignal, itemId?: string): Promise<Pick<Board, "steps" | "partialSteps">> {
    const list = await read(
      signal,
      (signal) =>
        client.listHumanSteps(
          { state: "open", ...(itemId && { itemId: itemId as Board["items"][number]["status"]["itemId"] }) },
          { signal },
        ),
      "item",
    ).catch(optional);
    if (!list || list.projectId !== projectId || list.items.some((step) => step.projectId !== projectId)) return {};
    // Before and after these a step waits for the factory.
    const waiting = list.items.filter(({ state }) => state === "with_human").map(openStep);
    return list.nextCursor === undefined ? { steps: waiting } : { partialSteps: waiting };
  }

  /** The project's list doesn't name the items that a step blocks, so each blocked item is asked for its own steps. */
  async function namedSteps(
    items: Board["items"],
    signal: AbortSignal,
  ): Promise<Pick<Board, "steps" | "partialSteps">> {
    const blocked = items.filter(
      ({ status: { status, tasks } }) =>
        status === "running" &&
        tasks.variant === "known" &&
        tasks.items.some(({ state }) => state === "waiting_human_step"),
    );
    const [all, ...own] = await Promise.all([
      steps(signal),
      ...blocked.map(async ({ status: { itemId } }) => ({ itemId, ...(await steps(signal, itemId)) })),
    ]);
    const found = new Map((all.steps ?? all.partialSteps)?.map((step) => [step.stepId, step]));
    for (const { itemId, steps, partialSteps } of own)
      for (const step of steps ?? partialSteps ?? [])
        found.set(step.stepId, { ...step, itemIds: [...(found.get(step.stepId)?.itemIds ?? []), itemId] });
    if (all.steps) return { steps: [...found.values()] };
    return all.partialSteps || found.size > 0 ? { partialSteps: [...found.values()] } : {};
  }

  async function capabilities(within: AbortSignal): Promise<Pick<Board, "operations" | "leadAgent">> {
    const signal = AbortSignal.any([within, AbortSignal.timeout(ADDITION_WITHIN_MS)]);
    const reply = await read(signal, (signal) => client.getProjectCapabilities({ signal }), "item").catch(optional);
    if (reply?.projectId !== projectId) return {};
    offersRunCommand = reply.operations.includes("GetRunCommand");
    const used = [
      ...(canTakeOver(client) ? ["TakeOverWork"] : []),
      "StopWork",
      "ListHumanSteps",
      "GetHumanStepDetails",
      "HumanReport",
      "GetResearchResult",
      "SubmitDirection",
      "AnswerAsk",
      "ChangeProject",
      "SetAdmission",
      ...(chatApi ? ["GetTicketChat", "AskTicket"] : []),
    ];
    const operations = reply.operations.filter((op) => used.includes(op));
    const leadAgent = reply.operations.includes("GetEffectiveSettings") ? await readLeadAgent(signal) : undefined;
    return { operations, ...(leadAgent && { leadAgent }) };
  }

  async function readLeadAgent(signal: AbortSignal): Promise<Board["leadAgent"]> {
    const answer = await read(signal, (signal) => client.getEffectiveSettings({}, { signal }), "item").catch(optional);
    if (answer?.projectId !== projectId) return undefined;
    const bindings = answer.settings.find(({ key }) => key === "project.bindings.{role}");
    const profiles = answer.settings.find(({ key }) => key === "user.model_profiles.{id}");
    const lead = (bindings?.value as { lead?: { chain?: unknown } } | undefined)?.lead?.chain;
    if (!Array.isArray(lead) || typeof lead[0] !== "string" || !profiles?.value || typeof profiles.value !== "object")
      return undefined;
    const profileId = lead[0];
    if (!Object.hasOwn(profiles.value, profileId)) return undefined;
    const profile = (profiles.value as Record<string, { model?: unknown; effort?: unknown } | null>)[profileId];
    const { model, effort } = profile ?? {};
    const identifier = /^[A-Za-z0-9][A-Za-z0-9._:~-]{0,127}$/;
    if (typeof model !== "string" || !identifier.test(model) || typeof effort !== "string" || !identifier.test(effort))
      return undefined;
    const origin = profiles.memberOrigins?.[profileId];
    return { model, effort, ...(origin && { origin }) };
  }

  async function runCommand(id: string): Promise<LatestCommand> {
    const signal = deadline();
    try {
      if (offersRunCommand === undefined) {
        const reply = await read(signal, (signal) => client.getProjectCapabilities({ signal }), "item");
        if (reply.projectId !== projectId) throw new ReadFailed("no_answer");
        offersRunCommand = reply.operations.includes("GetRunCommand");
      }
      if (!offersRunCommand) return { unsupported: true };
      const reply = await read(signal, (signal) => client.getRunCommand(id, { signal }), "item");
      if (reply.projectId !== projectId || reply.runId !== id) throw new ReadFailed("no_answer");
      return { turn: reply.turn, snapshot: reply.snapshot };
    } catch (error) {
      // A rejected command response can contain untrusted text. Keep it out of the server log.
      if (error instanceof ReadFailed) throw error;
      throw new ReadFailed("no_answer");
    }
  }

  async function runActions(id: string): Promise<RunActions> {
    if (!runs) throw new ReadFailed("no_answer");
    const reply = await read(deadline(), (signal) => runs.getRunActions(id, { signal }), "item").catch(failed);
    if (reply.projectId !== projectId || reply.runId !== id) throw new ReadFailed("no_answer");
    const { canOpen, attachCommand } = reply;
    if (attachCommand && attachCommand.search(UNSEEN) !== -1) return { canOpen, attachHidden: true };
    return { canOpen, ...(attachCommand && { attachCommand }) };
  }

  async function step(id: string): Promise<Step> {
    const { view, revision } = await read(
      deadline(),
      (signal) => client.getHumanStepDetails(id, { signal }),
      "item",
    ).catch(failed);
    const { stepId, state, instructions } = view;
    if (view.projectId !== projectId || stepId !== id) throw new ReadFailed("no_answer");
    return { stepId, state, revision, ...(instructions && { instructions }) };
  }

  async function research(id: string): Promise<Research> {
    const reply = await read(deadline(), (signal) => client.getResearchResult(id, { signal }), "item").catch(failed);
    const { result } = reply;
    const record = result.variant === "brief" ? result.brief : result.variant === "report" ? result.report : reply;
    if ([reply, record].some((r) => r.projectId !== projectId || r.itemId !== id)) throw new ReadFailed("no_answer");
    if (result.variant === "brief") {
      const { resultDigest, expectedRevision, brief } = result;
      const { summary, questions, directions } = brief.body;
      return {
        variant: "brief",
        resultDigest,
        traversalId: brief.traversalId,
        ...(expectedRevision !== undefined && { expectedRevision }),
        summary: linesOf(summary),
        questions: questions.map(linesOf),
        directions: directions.map(linesOf),
      };
    }
    if (result.variant === "report") {
      const { findings, recommendations, unverified, followUps, references } = result.report.body;
      return {
        variant: "report",
        findings: linesOf(findings),
        recommendations: linesOf(recommendations),
        unverified: linesOf(unverified),
        followUps: linesOf(followUps),
        references,
      };
    }
    return result;
  }

  async function ask(): Promise<Board> {
    const asOf = new Date().toISOString();
    const signal = deadline();
    try {
      // The items come first: an approval that is asked for in between then shows up, and none is hidden.
      let hidden = false;
      const onWorkListOpenCount = (shown: number, total: number) => {
        hidden = shown < total;
      };
      let actors: readonly (TakeoverActor | undefined)[] = [];
      const { items, next } = await read(signal, (signal) =>
        client.listWork(
          {},
          {
            signal,
            onWorkListOpenCount,
            onTakeoverActors: (found) => {
              actors = found;
            },
          },
        ),
      );
      const taken = items.flatMap(({ status }, index) => {
        const actor = actors[index];
        return status.status === "taken_over" && actor ? [[status.itemId, actor] as const] : [];
      });
      const [open, asked, own, starts, checkpoints, offered, agentSignals] = await Promise.all([
        approvals(signal),
        questions(items, signal),
        namedSteps(items, signal),
        admission(signal),
        lastCheckpoints(items, signal),
        capabilities(signal),
        lastSignals(items, signal),
      ]);
      return {
        projectId,
        asOf,
        items,
        older: next !== undefined || hidden,
        ...(taken.length > 0 && { takeoverActors: Object.fromEntries(taken) }),
        ...(runs && { runTools: true }),
        ...open,
        ...asked,
        ...own,
        ...starts,
        ...offered,
        checkpoints,
        ...(agentSignals.length > 0 && { agentSignals }),
      };
    } catch (error) {
      return failed(error);
    }
  }

  let told = "";
  /** Says a new reason once in the terminal. The page itself shows only what to do. */
  function tell(error: unknown) {
    const reason = error instanceof ApiError ? error.problem.code : error instanceof Error ? error.message : "unknown";
    if (reason !== told) console.error(`The factory gave no usable answer: ${reason}`);
    told = reason;
  }

  function failed(error: unknown): never {
    if (error instanceof ReadFailed) throw error;
    tell(error);
    throw new ReadFailed("no_answer");
  }

  /** The change is shown only when its bytes are the ones that the approval's evidence names. */
  async function changeOf({ scope, bundle }: ApprovalView, signal: AbortSignal, whole: boolean): Promise<Change> {
    const [diff, ...others] = bundle.items.filter(({ variant }) => variant === "diff");
    const [commit, ...further] = new Set(scope.steps.map(({ artifactRevision }) => artifactRevision));
    if (!diff || others.length > 0 || !commit || further.length > 0) return { state: "none" };
    const { approvalId } = scope;
    const { id } = diff.ref;
    const sent = await read(signal, (signal) => client.getEntryEvidence(approvalId, id, { signal }), "item").catch(
      optional,
    );
    if (!sent) return { state: "unreadable" };
    const bytes = Buffer.from(sent.bytes, "base64");
    return digestOf(bytes) === diff.digest && bytes.length === sent.byteCount
      ? shownChange(commit, diff.digest, bytes, whole)
      : { state: "differs" };
  }

  async function returnsOf(id: string, signal: AbortSignal): Promise<Pick<ApprovalDetail, "returns">> {
    const answer = await read(signal, (signal) => client.getApprovalReturns(id, { signal }), "item").catch(optional);
    if (!answer) return {};
    const { state, used } = answer;
    return { returns: { state, used } };
  }

  async function approval(id: string, whole: boolean): Promise<ApprovalDetail> {
    const signal = deadline();
    try {
      const view = await read(signal, (signal) => client.getApproval(id, { signal }), "item");
      const [critical, change, returns] = await Promise.all([
        criticalOf(view, signal),
        changeOf(view, signal, whole),
        returnsOf(id, signal),
      ]);
      const { scope, bundle } = view;
      const [review, ...others] = bundle.items.filter(({ ref }) => ref.kind === "agent_review");
      const joined =
        change.state === "shown" &&
        bundle.items.some(
          ({ ref }) =>
            ref.kind === "review_after_clean_join" && ref.id === change.commit && ref.provenanceRef === review?.ref.id,
        );
      return {
        approvalId: scope.approvalId,
        scopeDigest: scope.scopeDigest,
        pending: view.state === "pending",
        title: view.title,
        decidable: decidable(view),
        would: view.consequences.approve.split("\n"),
        untrusted: view.labels.untrusted || bundle.labels.untrusted,
        critical,
        ...(review && !others.length && { review: { runId: review.ref.id, joined } }),
        steps: scope.steps.map(({ stepId, action, targetRef, artifactRevision, conditions }) => ({
          id: stepId,
          action,
          target: `${targetRef.system} ${targetRef.object}`,
          ...(targetRef.revision !== undefined && { revision: targetRef.revision }),
          ...(artifactRevision !== undefined && { commit: artifactRevision }),
          conditions: JSON.stringify(conditions),
        })),
        evidence: bundle.items.map(({ variant, ref, digest }) => ({ name: `${variant}: ${ref.id}`, digest })),
        change,
        ...returns,
      };
    } catch (error) {
      return failed(error);
    }
  }

  async function usage(itemId: string): Promise<ItemUsage> {
    try {
      const { quantitiesByUnit } = await read(
        deadline(),
        (signal) => client.getSpend(itemId, "own", { signal }),
        "item",
      );
      return { quantitiesByUnit: quantitiesByUnit.map(({ unit, quantity }) => ({ unit, quantity })) };
    } catch (error) {
      return failed(error);
    }
  }

  async function chat(itemId: string): Promise<Chat> {
    if (!chatApi) throw new ReadFailed("no_answer");
    const reply = await read(deadline(), (signal) => chatApi.getTicketChat(itemId, { signal }), "item").catch(failed);
    if (reply.projectId !== projectId || reply.itemId !== itemId) throw new ReadFailed("no_answer");
    return {
      state: reply.state,
      turns: reply.turns.map(({ id, question, answer, failure, sources }) => ({
        id,
        question: linesOf(question),
        answer: answer === null ? null : linesOf(answer),
        failure,
        sources: [...new Set(sources.map((source) => source.label))],
      })),
    };
  }

  async function talk(itemId: string): Promise<Talk> {
    try {
      const { runId, revision, entries } = await read(
        deadline(),
        (signal) => client.getWriterTalk(itemId, { signal }),
        "item",
      );
      return {
        ...(runId !== undefined && { writer: { runId, revision } }),
        remarks: entries.map(({ id, text, state }) => ({ id, text, state })),
      };
    } catch (error) {
      return failed(error);
    }
  }

  /** What became of one press. `unknown` when the factory has none with this ID, or none of the board. */
  async function receipt(commandId: string): Promise<Outcome> {
    try {
      const stored = await read(deadline(), (signal) => client.getCommand(commandId, { signal }), "item").catch(
        (error: unknown) => {
          if (error instanceof ApiError && error.problem.code === "access_denied") return undefined;
          throw error;
        },
      );
      return stored ? outcomeOf(stored) : { state: "unknown" };
    } catch (error) {
      return failed(error);
    }
  }

  async function review(itemId: string): Promise<Review> {
    try {
      return (await read(deadline(), (signal) => client.getWorkReview(itemId, { signal }), "item")).review;
    } catch (error) {
      return failed(error);
    }
  }

  async function runHistory(itemId: string): Promise<RunHistory> {
    const session = active.signal;
    const signal = deadline();
    try {
      const answer = await read(signal, (signal) => client.getItemRunSpend(itemId, { signal }), "item");
      if (answer.itemId !== itemId || answer.projectId !== projectId) throw new ReadFailed("no_answer");
      if (answer.runs.length === 0) return { runs: [], reviews: [] };

      // The released client offers the last review per item. Match it to a run by ID in the page.
      const items = (await last?.answer.catch(optional))?.items ?? [];
      const ticket = items.find(({ status }) => status.itemId === itemId)?.ticket.key;
      const ids = new Set([itemId]);
      if (ticket)
        for (const row of items) {
          if (row.ticket.key === ticket) ids.add(row.status.itemId);
        }

      const reviewRuns = new Set(answer.runs.filter(({ part }) => part === "reviewed").map(({ runId }) => runId));
      const reviews =
        reviewRuns.size === 0
          ? []
          : await Promise.all(
              Array.from(ids, async (id) => {
                const entry = await read(signal, (signal) => client.getWorkReview(id, { signal }), "item").catch(
                  optional,
                );
                return entry?.projectId === projectId &&
                  entry.itemId === id &&
                  entry.review.variant === "answered" &&
                  reviewRuns.has(entry.review.runId)
                  ? entry.review
                  : undefined;
              }),
            );
      session.throwIfAborted();
      return {
        runs: answer.runs.map(
          ({
            runId,
            tryNumber,
            part,
            purpose,
            result,
            program,
            model,
            startedAt,
            endedAt,
            pricedUsd,
            atMost,
            countsComplete,
            unpriced,
          }) => ({
            runId,
            tryNumber,
            part,
            purpose,
            result,
            program,
            model,
            startedAt,
            endedAt,
            pricedUsd,
            atMost,
            countsComplete,
            unpriced,
          }),
        ),
        reviews: reviews.filter((entry) => entry !== undefined),
      };
    } catch (error) {
      return failed(error);
    }
  }

  async function checkpoints(itemId: string): Promise<Visits> {
    try {
      const shared =
        !retry && paths && performance.now() - paths.at <= PATHS_KEPT_MS ? paths.of.get(itemId) : undefined;
      const known = await shared;
      if (known) return known.passes;
      return (await read(deadline(), (signal) => client.getWorkPath(itemId, { signal }), "item")).passes;
    } catch (error) {
      return failed(error);
    }
  }

  async function askNumbers(): Promise<Numbers> {
    const asOf = new Date().toISOString();
    const signal = deadline();
    try {
      // Open items come first, and one that ends between two pages comes again. The later answer is the newer one.
      const found = new Map<string, Attempt>();
      let hidden = false;
      const onWorkListOpenCount = (shown: number, total: number) => {
        hidden ||= shown < total;
      };
      let cursor: string | undefined;
      do {
        const page = { limit: 100, ...(cursor !== undefined && { cursor }) };
        const { items, next } = await read(
          signal,
          (signal) => client.listWork(page, { signal, onWorkListOpenCount }),
          checkProject,
        );
        for (const { ticket, startedAt, status, reason } of items)
          found.set(status.itemId, {
            itemId: status.itemId,
            ticket: ticket.key,
            ...(ticket.title !== undefined && { title: shorten(ticket.title) }),
            startedAt,
            status: status.status,
            ...(status.workTypeId !== undefined && { kind: status.workTypeId }),
            ...(status.lastTransitionAt !== undefined && { movedAt: status.lastTransitionAt }),
            ...(status.stage && { entries: status.stage.traversalSeq }),
            ...(reason.endReason !== undefined && { endReason: reason.endReason }),
          });
        cursor = next;
      } while (cursor !== undefined && found.size < ATTEMPTS_LIMIT);
      const attempts = [...found.values()]
        .toSorted((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
        .slice(0, ATTEMPTS_LIMIT);
      const spend = await read(signal, (signal) => client.getProjectSpend({ signal }), "item").catch(optional);
      return {
        asOf,
        attempts,
        older: cursor !== undefined || hidden || found.size > ATTEMPTS_LIMIT,
        spend: spend
          ? {
              priceListDate: spend.priceListDate,
              omitted: spend.omitted ?? 0,
              unlinked: spend.unlinked.map(startSpend),
              tickets: spend.tickets.map(({ ticketIdentifier, total, starts }) => ({
                ticket: ticketIdentifier,
                total: costOf(total),
                tries: starts.map(startSpend),
              })),
            }
          : null,
      };
    } catch (error) {
      return failed(error);
    }
  }
  let counted: { readonly answer: Promise<Numbers>; readonly at: number; over: boolean } | undefined;
  function numbers(): Promise<Numbers> {
    if (counted && (!counted.over || (!retry && performance.now() - counted.at <= NUMBERS_KEPT_MS)))
      return counted.answer;
    const asked = { answer: askNumbers(), at: performance.now(), over: false };
    asked.answer.then(
      () => {
        asked.over = true;
      },
      () => {
        if (counted === asked) counted = undefined;
      },
    );
    counted = asked;
    return asked.answer;
  }

  const watched = new Map<string, { readonly answer: Promise<Activity>; readonly at: number; over: boolean }>();
  let unsaidAt: number | undefined;
  let passesOn = false;
  async function outputOf(runId: string, within: AbortSignal): Promise<RunOutput | undefined> {
    if (unsaidAt !== undefined && performance.now() - unsaidAt < UNSAID_KEPT_MS) return undefined;
    const signal = AbortSignal.any([within, AbortSignal.timeout(ADDITION_WITHIN_MS)]);
    if (!passesOn) {
      const { operations } = await read(signal, (signal) => client.getProjectCapabilities({ signal }), "item");
      passesOn = operations.includes("GetRunOutput");
      unsaidAt = passesOn ? undefined : performance.now();
      if (!passesOn) return undefined;
    }
    return read(signal, (signal) => client.getRunOutput(runId, { signal }), "item");
  }
  async function askActivity(runId: string): Promise<Activity> {
    const signal = deadline();
    try {
      const [{ projectId: _, attemptId: __, ...activity }, output] = await Promise.all([
        read(signal, (signal) => client.getRunActivity(runId, { signal }), "item"),
        outputOf(runId, signal).catch((error: unknown) => optional(error) ?? null),
      ]);
      if (activity.turn === null || output === undefined) return activity;
      return { ...activity, said: output && saidIn(output, activity.turn) };
    } catch (error) {
      return failed(error);
    }
  }
  /** Pages ask every second. All of them together ask the factory once in that time. */
  function activity(runId: string): Promise<Activity> {
    for (const [id, { at, over }] of watched)
      if (over && (retry || performance.now() - at > ACTIVITY_KEPT_MS)) watched.delete(id);
    const known = watched.get(runId);
    if (known) return known.answer;
    const asked = { answer: askActivity(runId), at: performance.now(), over: false };
    const end = () => {
      asked.over = true;
      // It can hold private words, so it goes also when nobody asks any more.
      setTimeout(() => {
        if (watched.get(runId) === asked) watched.delete(runId);
      }, ACTIVITY_KEPT_MS).unref();
    };
    asked.answer.then(end, end);
    watched.set(runId, asked);
    return asked.answer;
  }

  const board = (retryBoard = false): Promise<Board> => {
    // However long the factory takes, all tabs together ask it one question at a time.
    if (last && (!last.over || (!retryBoard && !retry && performance.now() - last.at <= keepMs))) return last.answer;
    const asked = { answer: ask(), at: performance.now(), over: false };
    const end = () => {
      asked.over = true;
    };
    asked.answer.then(end, end);
    last = asked;
    return asked.answer;
  };
  return {
    board,
    approval: (id: string) => approval(id, false),
    whole: (id: string) => approval(id, true),
    usage,
    step,
    manual: (itemId: string) => steps(deadline(), itemId),
    research,
    chat,
    talk,
    receipt,
    /** After a command the kept answer is no longer how it is now. */
    forget() {
      last = undefined;
    },
    refused,
    review,
    runHistory,
    checkpoints,
    activity,
    runActions,
    runCommand,
    numbers,
    queue: (askNow: boolean) =>
      read(
        active.signal,
        (signal) => queueRead(client, askNow, signal),
        (signal) => queueRead(client, false, signal),
      )
        .then(withLinks)
        .catch(failed),
  };
}
