// The page's one cache in memory, TanStack Query. Each answer is kept under the project it was asked for, so nothing of
// one project is given to another, and an answer that comes after a switch lands with its own project.
import { type Query, QueryClient } from "@tanstack/react-query";
import { lostParts } from "./silence.ts";
import { type ChangeHint, type FactorySource, isRefusal, type ReadQuery, type ReadResult } from "./source.ts";

/** Live output, the queue, numbers, settings and receipts keep their own way of reading. */
type Cached = Exclude<
  ReadQuery["kind"],
  "receipt" | "environment" | "own" | "activity" | "run-command" | "numbers" | "queue"
>;
type Kept<K extends ReadQuery["kind"]> = Extract<ReadResult<K>, { ok: true }>;

/**
 * How long an answer of each kind counts as fresh. Until then a read gets it from memory without asking. The list and
 * the board are asked anew with every poll, and memory only shows the last answer at once when the page comes back. The
 * same goes for what is asked only once something has changed: an answer from before that change would stay on the page.
 */
export const FRESH_MS: Readonly<Record<Cached, number>> = {
  projects: 0,
  board: 0,
  approval: 0,
  usage: 0,
  chat: 0,
  checkpoints: 0,
  review: 0,
  "run-history": 0,
  talk: 2_000,
  step: 2_000,
  manual: 2_000,
  takeover: 2_000,
  "run-actions": 2_000,
  research: 10_000,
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
]);

const isCached = (kind: ReadQuery["kind"]): kind is Cached => kind in FRESH_MS;

/** An answer, and how many presses had ended when it was asked for. */
interface Entry {
  readonly answer: ReadResult<ReadQuery["kind"]>;
  readonly presses: number;
}

/** A failure, or a board that lacks what the last one had: given to whoever asked, never kept. */
class Passed {
  readonly result: ReadResult<ReadQuery["kind"]>;
  constructor(result: ReadResult<ReadQuery["kind"]>) {
    this.result = result;
  }
}

function keyOf(project: string, query: ReadQuery) {
  switch (query.kind) {
    case "approval":
      return [project, query.kind, query.approvalId, query.whole === true];
    case "usage":
    case "talk":
    case "review":
    case "checkpoints":
      return [project, query.kind, query.itemId];
    case "step":
    case "manual":
    case "research":
    case "run-actions":
    case "chat":
    case "run-history":
    case "takeover":
      return [project, query.kind, query.id];
    default:
      return [project, query.kind];
  }
}

export interface CachedSource extends FactorySource {
  open(named: string | null): void;
  cached: NonNullable<FactorySource["cached"]>;
}

/** Puts the cache in front of a source. Sign-out, a new sign-in or any refusal empties it. */
export function cachedSource(inner: FactorySource, named: string | null): CachedSource {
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
    query.kind === "projects" ? "" : ("projectId" in query && query.projectId) || named || home;
  /** Goes up whenever the cache is emptied. What was asked before belongs to a session that may have ended. */
  let session = 0;
  let hear: ((hint: ChangeHint) => void) | undefined;
  function empty() {
    session++;
    client.clear();
  }
  const entryOf = (queryKey: readonly unknown[]) => client.getQueryData<Entry>(queryKey);
  function cached<Q extends ReadQuery>(query: Q) {
    const project = projectOf(query);
    const state = project !== undefined && client.getQueryState<Entry>(keyOf(project, query));
    if (!state || state.data === undefined) return undefined;
    return { ...(state.data.answer as Kept<Q["kind"]>), failed: state.status === "error" };
  }

  async function read<Q extends ReadQuery>(query: Q, signal: AbortSignal): Promise<ReadResult<Q["kind"]>> {
    const project = projectOf(query);
    const before = { presses, session };
    if (!isCached(query.kind)) return inner.read(query, signal);
    if (project === undefined) {
      const answer = await inner.read(query, signal);
      // The first board of a page without a name says which project that is, for as long as the page lives.
      if (answer.ok && query.kind === "board" && before.session === session) {
        const board = (answer as Kept<"board">).value;
        home ??= board.projectId;
        if (board.projectId !== home) return { ok: false, problem: "no_answer" };
        if (!lostParts(undefined, board))
          client.setQueryData<Entry>(keyOf(home, query), { answer, presses: before.presses });
      }
      return answer;
    }
    const queryKey = keyOf(project, query);
    const queries = client.getQueryCache();
    // A reader that gave up on a question and asks again wants a new answer, not the one it gave up on.
    const left = queries.find({ queryKey, exact: true });
    if (left && !waiting.get(left)) void left.cancel({ silent: true });
    const answer = client.query({
      queryKey,
      queryFn: async ({ signal: given }): Promise<Entry> => {
        const answer = await inner.read(query, AbortSignal.any([given, AbortSignal.timeout(ASK_WITHIN_MS)]));
        if (!answer.ok) {
          // Nobody waits for it since the switch, but it counts for the project on the page, which is asked at once.
          if (isRefusal(answer.problem) && before.session === session && !(asked && waiting.get(asked))) {
            empty();
            hear?.("all");
          }
          throw new Passed(answer);
        }
        if (query.kind === "board") {
          const board = (answer as Kept<"board">).value;
          if (board.projectId !== project) throw new Passed({ ok: false, problem: "no_answer" });
          if (lostParts((entryOf(queryKey)?.answer as Kept<"board"> | undefined)?.value, board))
            throw new Passed(answer);
        }
        return { answer, presses: before.presses };
      },
      staleTime: entryOf(queryKey)?.presses === presses ? FRESH_MS[query.kind] : 0,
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
      hear = onHint;
      return inner.changes((hint) => {
        if (hint === "signed_out") empty();
        else presses++;
        onHint(hint);
      });
    },
  };
}
