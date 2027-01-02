// The page's one cache in memory, TanStack Query. Each answer is kept under the project it was asked for, so nothing of
// one project is given to another, and an answer that comes after a switch lands with its own project.
import { QueryClient } from "@tanstack/react-query";
import type { FactorySource, ReadQuery, ReadResult } from "./source.ts";

/** Live output, the queue, numbers, settings and receipts keep their own way of reading. */
type Cached = Exclude<
  ReadQuery["kind"],
  "receipt" | "environment" | "own" | "activity" | "run-command" | "numbers" | "queue"
>;
type Kept<K extends ReadQuery["kind"]> = Extract<ReadResult<K>, { ok: true }>;

/**
 * How long an answer of each kind counts as fresh. Until then a read gets it from memory without asking. The list and
 * the board are asked anew with every poll, and memory only shows the last answer at once when the page comes back.
 */
export const FRESH_MS: Readonly<Record<Cached, number>> = {
  projects: 0,
  board: 0,
  approval: 2_000,
  usage: 2_000,
  talk: 2_000,
  step: 2_000,
  manual: 2_000,
  chat: 2_000,
  takeover: 2_000,
  "run-actions": 2_000,
  checkpoints: 2_000,
  review: 10_000,
  research: 10_000,
  "run-history": 10_000,
};
/** How long an answer that nobody reads stays for a return to its project. */
export const KEEP_MS = 30 * 60_000;
/** A question that readers share ends after the longest time any of them waits, so no later one hangs on it. */
const ASK_WITHIN_MS = 35_000;

const isCached = (kind: ReadQuery["kind"]): kind is Cached => kind in FRESH_MS;

/** A failure, or a board of another project than the key: given to whoever asked, never kept. */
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
  cached<Q extends ReadQuery>(query: Q): Kept<Q["kind"]> | undefined;
}

/** Puts the cache in front of a source. Sign-out, a new sign-in or any refusal empties it. */
export function cachedSource(inner: FactorySource, named: string | null): CachedSource {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: KEEP_MS, retry: false } } });
  /** The project of a page without a name, once its board said which. */
  let home: string | undefined;
  const projectOf = (query: ReadQuery) =>
    query.kind === "projects" ? "" : ("projectId" in query && query.projectId) || named || home;
  const empty = () => client.clear();

  async function read<Q extends ReadQuery>(query: Q, signal: AbortSignal): Promise<ReadResult<Q["kind"]>> {
    const project = projectOf(query);
    // Only the page's own board, asked and answered without a name, says which project that is.
    const unnamed = named === null && query.kind === "board" && !query.projectId;
    const ask = async (within: AbortSignal) => {
      const result = await inner.read(query, within);
      if (unnamed && named === null && result.ok) home = (result as Kept<"board">).value.projectId;
      return result;
    };
    if (!isCached(query.kind) || project === undefined) return ask(signal);
    const answer = client.query({
      queryKey: keyOf(project, query),
      queryFn: async ({ signal: asked }) => {
        const result = await ask(AbortSignal.any([asked, AbortSignal.timeout(ASK_WITHIN_MS)]));
        if (!result.ok || (query.kind === "board" && (result as Kept<"board">).value.projectId !== project))
          throw new Passed(result);
        return result;
      },
      staleTime: "retry" in query && query.retry ? 0 : FRESH_MS[query.kind],
    });
    // Whoever stops waiting leaves the answer to the cache, under the project that it was asked for.
    const { promise: stopped, reject } = Promise.withResolvers<never>();
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    if (signal.aborted) reject(signal.reason);
    return Promise.race([answer, stopped]).catch((error: unknown) => {
      if (error instanceof Passed) return error.result as ReadResult<Q["kind"]>;
      throw error;
    });
  }

  return {
    ...inner,
    read,
    open(next) {
      named = next;
      inner.open?.(next);
    },
    cached<Q extends ReadQuery>(query: Q) {
      const project = projectOf(query);
      return project === undefined ? undefined : client.getQueryData<Kept<Q["kind"]>>(keyOf(project, query));
    },
    forget() {
      empty();
      inner.forget?.();
    },
    async act(press, signal) {
      try {
        return await inner.act(press, signal);
      } finally {
        // What a press changes is asked for anew.
        void client.invalidateQueries();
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
        else void client.invalidateQueries();
        onHint(hint);
      });
    },
  };
}
