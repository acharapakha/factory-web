// The page's one cache in memory, TanStack Query. Each answer is kept under the project it was asked for, so nothing of
// one project is given to another, and an answer that comes after a switch lands with its own project.
import { type Query, QueryClient } from "@tanstack/react-query";
import type { CommandSeen } from "./next/ticket/output.ts";
import { lostParts } from "./silence.ts";
import { type FactorySource, isRefusal, type ReadQuery, type ReadResult, type Refusal } from "./source.ts";

/** Only a press's receipt bypasses the cache. */
type Cached = Exclude<ReadQuery["kind"], "receipt">;
type Kept<K extends ReadQuery["kind"]> = Extract<ReadResult<K>, { ok: true }>;

/**
 * How long an answer of each kind counts as fresh. Until then a read gets it from memory without asking. What polls at
 * its own pace, carries or gates a press, or is asked only once something has changed is asked anew, and memory shows
 * the last answer at once while the new one is read.
 */
export const FRESH_MS: Readonly<Record<Cached, number>> = {
  projects: 0,
  board: 0,
  approval: 0,
  usage: 0,
  chat: 0,
  checkpoints: 0,
  "run-actions": 0,
  review: 0,
  "run-history": 30_000,
  talk: 0,
  step: 0,
  manual: 0,
  takeover: 15_000,
  research: 0,
  activity: 0,
  "run-command": 0,
  queue: 0,
  environment: 0,
  own: 0,
  numbers: 10_000,
};
/** How long an answer that nobody reads stays for a return to its project. */
export const KEEP_MS = 30 * 60_000;
/** The longest time any reader waits. A question that everybody left ends then, too. */
const ASK_WITHIN_MS = 35_000;

/** Details that the page shows as they were last read until the new answer comes. */
const SHOWN_AGAIN: ReadonlySet<ReadQuery["kind"]> = new Set([
  "usage",
  "checkpoints",
  "review",
  "research",
  "run-actions",
  "activity",
]);

/** An answer, how many presses had ended when it was asked for, and any observed command change. */
interface Entry {
  readonly answer: ReadResult<ReadQuery["kind"]>;
  readonly presses: number;
  readonly seen?: CommandSeen | undefined;
}

/** A failure, or a board that lacks what the last one had: given to whoever asked, never kept. */
class Passed {
  readonly result: ReadResult<ReadQuery["kind"]>;
  constructor(result: ReadResult<ReadQuery["kind"]>) {
    this.result = result;
  }
}

function keyOf(project: string, query: ReadQuery) {
  if (query.kind === "approval") return [project, query.kind, query.approvalId, query.whole === true];
  const id = "itemId" in query ? query.itemId : "runId" in query ? query.runId : "id" in query ? query.id : undefined;
  return id === undefined ? [project, query.kind] : [project, query.kind, id];
}

export interface CachedSource extends FactorySource {
  open(named: string | null): void;
  cached: NonNullable<FactorySource["cached"]>;
}

/**
 * Puts the cache in front of a source. Sign-out, a new sign-in or any refusal empties it. `refused` hears of a refusal
 * that nobody waits for since a switch. It counts for the project on the page, too.
 */
export function cachedSource(
  inner: FactorySource,
  named: string | null,
  refused?: (problem: Refusal) => void,
): CachedSource {
  // The board's server can be on this machine, so it is asked also while the browser says that it is offline. A question
  // that waited for the network would also leave late, for the project that is open by then.
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: KEEP_MS, retry: false, networkMode: "always" } },
  });
  /** What was asked for before the last press ended can be from before it. */
  let presses = 0;
  /** How many readers wait for the question under way. */
  const waiting = new WeakMap<Query, number>();
  /** The project of a page without a name, once its board said which. */
  let home: string | undefined;
  const projectOf = (query: ReadQuery) =>
    query.kind === "projects" || query.kind === "own" ? "" : ("projectId" in query && query.projectId) || named || home;
  /** Goes up whenever the cache is emptied. What was asked before belongs to a session that may have ended. */
  let session = 0;
  function empty() {
    session++;
    client.clear();
  }
  const entryOf = (queryKey: readonly unknown[]) => client.getQueryData<Entry>(queryKey);
  function cached<Q extends ReadQuery>(query: Q) {
    const project = projectOf(query);
    const state = project !== undefined && client.getQueryState<Entry>(keyOf(project, query));
    if (!state || state.data === undefined) return undefined;
    const { answer, seen } = state.data;
    return { ...(answer as Kept<Q["kind"]>), failed: state.status === "error", ...(seen && { seen }) };
  }

  async function read<Q extends ReadQuery>(query: Q, signal: AbortSignal): Promise<ReadResult<Q["kind"]>> {
    if (query.kind === "receipt") return inner.read(query, signal);
    const project = projectOf(query);
    const askPresses = presses;
    const askSession = session;
    if (project === undefined) {
      const answer = await inner.read(query, signal);
      // The first board of a page without a name says which project that is, for as long as the page lives.
      if (answer.ok && askSession === session && (query.kind === "board" || query.kind === "queue")) {
        const value = (answer as Kept<"board">).value;
        if (query.kind === "board") home ??= value.projectId;
        if (home && value.projectId !== home) return { ok: false, problem: "no_answer" };
        if (query.kind !== "board" || !lostParts(undefined, value))
          client.setQueryData<Entry>(keyOf(value.projectId, query), { answer, presses: askPresses });
      }
      return answer;
    }
    const queryKey = keyOf(project, query);
    const queries = client.getQueryCache();
    // A reader that gave up on a question and asks again wants a new answer, not the one it gave up on.
    const left = queries.find({ queryKey, exact: true });
    if (left && !waiting.get(left)) void left.cancel({ silent: true });
    const forced = (query.kind === "board" && query.retry) || (query.kind === "queue" && query.askNow);
    const answer = client.query({
      queryKey,
      queryFn: async ({ signal: given }): Promise<Entry> => {
        const answer = await inner.read(query, AbortSignal.any([given, AbortSignal.timeout(ASK_WITHIN_MS)]));
        if (!answer.ok) {
          if (isRefusal(answer.problem) && askSession === session && !(asked && waiting.get(asked)))
            refused?.(answer.problem);
          throw new Passed(answer);
        }
        if ((query.kind === "board" || query.kind === "queue") && (answer as Kept<"board">).value.projectId !== project)
          throw new Passed({ ok: false, problem: "no_answer" });
        if (
          query.kind === "board" &&
          lostParts((entryOf(queryKey)?.answer as Kept<"board"> | undefined)?.value, (answer as Kept<"board">).value)
        )
          throw new Passed(answer);
        if (query.kind === "own" && (answer as Kept<"own">).value.variant === "refused") throw new Passed(answer);
        if (query.kind === "run-command" && query.observe) {
          const value = (answer as Kept<"run-command">).value;
          const seen = "unsupported" in value ? undefined : query.observe(entryOf(queryKey)?.seen, value, answer.at);
          return { answer, presses: askPresses, ...(seen && { seen }) };
        }
        return { answer, presses: askPresses };
      },
      staleTime: !forced && entryOf(queryKey)?.presses === presses ? FRESH_MS[query.kind] : 0,
    });
    const asked = queries.find({ queryKey, exact: true });
    if (asked) waiting.set(asked, (waiting.get(asked) ?? 0) + 1);
    let waits = true;
    const leave = () => {
      if (waits && asked) waiting.set(asked, (waiting.get(asked) ?? 1) - 1);
      waits = false;
    };
    // Whoever stops waiting leaves the answer to the cache, under the project that it was asked for.
    const { promise: stopped, reject } = Promise.withResolvers<never>();
    const stop = () => {
      leave();
      reject(signal.reason);
    };
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    try {
      return (await Promise.race([answer, stopped])).answer as ReadResult<Q["kind"]>;
    } catch (error) {
      if (error instanceof Passed) return error.result as ReadResult<Q["kind"]>;
      throw error;
    } finally {
      signal.removeEventListener("abort", stop);
      leave();
    }
  }

  return {
    ...inner,
    read,
    open(next) {
      named = next;
      // The page keeps to the project it has shown for an address without a name.
      inner.open?.(next, next ?? home ?? null);
    },
    cached,
    /** A ticket's details that were read in this page stand before those saved for offline use. */
    kept: (query) => (SHOWN_AGAIN.has(query.kind) ? cached(query) : undefined) ?? inner.kept?.(query),
    forget() {
      empty();
      inner.forget?.();
    },
    async act(press, signal) {
      try {
        return await inner.act(press, signal);
      } finally {
        presses++;
      }
    },
    async signIn(code, signal) {
      const result = await inner.signIn(code, signal);
      if (result.ok) empty();
      return result;
    },
    async endSession(signal) {
      const ended = await inner.endSession(signal);
      if (ended) empty();
      return ended;
    },
    changes(onHint) {
      return inner.changes((hint) => {
        if (hint === "signed_out") empty();
        else presses++;
        onHint(hint);
      });
    },
  };
}
