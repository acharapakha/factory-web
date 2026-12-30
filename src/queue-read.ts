import type { createClient } from "@acharapakha/factory-client/sdk";

type Answer = Awaited<ReturnType<ReturnType<typeof createClient>["getTicketQueue"]>>;
type Link = { key: string; url: string };
export type TicketQueue = Answer & { readonly previousLinks?: readonly Link[] };

/** Keep addresses apart from the queue. An earlier ticket says nothing about what can start now. */
export function queueLinks(projectId: string) {
  let source: string | undefined;
  let links: Link[] = [];
  return (queue: Answer): TicketQueue => {
    if (queue.projectId !== projectId) return queue;
    if (source !== queue.source) links = [];
    source = queue.source;
    if (!source || !queue.answer) return queue;
    const { tickets } = queue.answer.list;
    const keys = new Set(tickets.map(({ key }) => key));
    const urls = new Set(tickets.map(({ url }) => url));
    const previousLinks = links.filter(({ key, url }) => !keys.has(key) && !urls.has(url)).slice(0, 500);
    links = [...tickets.map(({ key, url }) => ({ key, url })), ...previousLinks];
    return previousLinks.length ? { ...queue, previousLinks } : queue;
  };
}

/** The factory answers after 20 seconds, even while the tracker still thinks. */
const WITHIN_MS = 25_000;

/**
 * Reads what the project's tracker has to do. The factory keeps the answer and decides when the tracker itself is asked:
 * after ten minutes, or for `askNow` at most once a minute, whoever asks.
 */
export function queueRead(
  client: ReturnType<typeof createClient>,
  askNow: boolean,
  signal: AbortSignal,
): Promise<TicketQueue> {
  const refresh = askNow ? "now" : "when_old";
  return client.getTicketQueue({ refresh }, { signal, timeoutMs: WITHIN_MS });
}
