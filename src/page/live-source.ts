// The browser's live transport: talks only to the board's own server, using the session cookie and origin key.
import type { Outcome, Press } from "../actions.ts";
import { isId } from "./ids.ts";
import type { ChangeHint, FactorySource, ReadQuery, ReadResult, SignInResult } from "./source.ts";

/** Kept for this origin alone, so no other port gets it. The cookie opens nothing without it. */
const KEY = "board-key";

function pathFor(query: ReadQuery) {
  switch (query.kind) {
    case "board":
      return query.retry ? "/data/board?retry=1" : "/data/board";
    case "approval":
      return isId(query.approvalId) ? `/data/${query.whole ? "whole" : "approvals"}/${query.approvalId}` : undefined;
    case "manual":
    case "run-actions":
    case "chat":
    case "research":
      return isId(query.id) ? `/data/${query.kind}/${query.id}` : undefined;
    case "step":
      return isId(query.id) ? `/data/steps/${query.id}` : undefined;
    case "usage":
      return isId(query.itemId) ? `/data/usage/${query.itemId}` : undefined;
    case "talk":
      return isId(query.itemId) ? `/data/talk/${query.itemId}` : undefined;
    case "receipt":
      return isId(query.commandId) ? `/data/receipts/${query.commandId}` : undefined;
    case "review":
      return isId(query.itemId) ? `/data/reviews/${query.itemId}` : undefined;
    case "checkpoints":
      return isId(query.itemId) ? `/data/checkpoints/${query.itemId}` : undefined;
    case "activity":
      return isId(query.runId) ? `/data/activity/${query.runId}` : undefined;
    case "projects":
      return "/data/projects";
    case "numbers":
      return "/data/numbers";
    case "queue":
      return query.askNow ? "/data/queue/now" : "/data/queue";
  }
}

/**
 * Reads from the board's own server. The page's address names its project, for as long as the page lives: another project
 * is another page, so nothing of this one can get there. Without a name it is the one that the server gives first, also
 * when its settings change later.
 */
export function liveSource(): FactorySource {
  let shown = new URLSearchParams(location.search).get("project");
  /** For what isn't an ID the server has to say that there is no such project, too. */
  const about = (projectId = shown): Record<string, string> =>
    projectId === null ? {} : { "X-Board-Project": isId(projectId) ? projectId : "-" };
  let lastKey = "";
  let temporary = false;
  function sessionKey() {
    if (!temporary) {
      try {
        lastKey = localStorage.getItem(KEY) ?? "";
      } catch {
        // Storage can become unavailable between two reads.
      }
    }
    return lastKey;
  }

  async function read<Q extends ReadQuery>(query: Q, signal: AbortSignal): Promise<ReadResult<Q["kind"]>> {
    const path = pathFor(query);
    if (!path) return { ok: false, problem: "no_answer" };
    const headers = { "X-Board-Key": sessionKey(), ...about("projectId" in query ? query.projectId : undefined) };
    const response = await fetch(path, { headers, signal });
    if (response.status === 401) return { ok: false, problem: "signed_out" };
    if (response.ok) {
      const value = await response.json();
      if (query.kind === "board" && query.projectId === undefined) shown ??= value.projectId;
      return { ok: true, value, at: new Date().toISOString() };
    }
    const { problem } = await response.json();
    return { ok: false, problem: problem === "login_refused" || problem === "no_project" ? problem : "no_answer" };
  }

  async function act({ commandId, action }: Press, signal: AbortSignal): Promise<Outcome> {
    const response = await fetch("/data/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Board-Key": sessionKey(), ...about() },
      body: JSON.stringify({ commandId, ...action }),
      signal,
    });
    if (response.ok) return response.json();
    if (response.status === 401) return { state: "refused", code: "signed_out" };
    // The board's server broke on the way, or refused it before it asked the factory.
    if (response.status >= 500) return { state: "unknown" };
    const { problem } = await response.json();
    return { state: "refused", code: problem === "no_project" ? problem : "invalid_request" };
  }

  async function signIn(code: string, signal: AbortSignal): Promise<SignInResult> {
    try {
      const response = await fetch("/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
        signal,
      });
      const { key, problem } = await response.json();
      if (response.ok) {
        signal.throwIfAborted();
        lastKey = key;
        try {
          localStorage.setItem(KEY, key);
          temporary = localStorage.getItem(KEY) !== key;
        } catch {
          // The code was already consumed. A previous key may still be readable.
          temporary = true;
        }
        return { ok: true };
      }
      return { ok: false, problem: typeof problem === "string" ? problem : "refused" };
    } catch {
      return { ok: false, problem: "offline" };
    }
  }

  async function endSession(signal: AbortSignal) {
    const key = sessionKey();
    const response = await fetch("/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Board-Key": key },
      body: "{}",
      signal,
    });
    if (!response.ok && response.status !== 401) return false;
    lastKey = "";
    temporary = false;
    try {
      if (localStorage.getItem(KEY) === key) localStorage.removeItem(KEY);
    } catch {
      // The server no longer accepts the pair, even if storage is blocked.
    }
    return true;
  }

  /** A sign-out in one tab ends the session of all, so the others drop what they show, also while out of sight. */
  function changes(onHint: (hint: ChangeHint) => void) {
    const heard = ({ key, newValue }: StorageEvent) => {
      if (key === KEY && newValue === null && !temporary) onHint("signed_out");
    };
    window.addEventListener("storage", heard);
    return () => window.removeEventListener("storage", heard);
  }

  return { read, act, signIn, endSession, changes };
}
