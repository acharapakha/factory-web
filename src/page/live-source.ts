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
    case "run-command":
    case "takeover":
    case "chat":
    case "research":
    case "run-history":
      return isId(query.id) ? `/data/${query.kind}/${query.id}` : undefined;
    case "step":
      return isId(query.id) ? `/data/steps/${query.id}` : undefined;
    case "usage":
    case "talk":
    case "checkpoints":
      return isId(query.itemId) ? `/data/${query.kind}/${query.itemId}` : undefined;
    case "receipt":
      return isId(query.commandId) ? `/data/receipts/${query.commandId}` : undefined;
    case "review":
      return isId(query.itemId) ? `/data/reviews/${query.itemId}` : undefined;
    case "activity":
      return isId(query.runId) ? `/data/activity/${query.runId}` : undefined;
    case "projects":
    case "environment":
    case "own":
    case "numbers":
      return `/data/${query.kind}`;
    case "queue":
      return query.askNow ? "/data/queue/now" : "/data/queue";
  }
}

/**
 * Reads from the board's own server. The page's address names its project, until `open` names another: each question
 * names the project it was asked for when it leaves. Without a name it is the one that the server gives first, also when
 * its settings change later.
 */
export function liveSource(): FactorySource {
  let named = new URLSearchParams(location.search).get("project");
  let shown = named;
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

  let offline: ReturnType<typeof import("./offline-answers.ts").offlineSession> | undefined;
  let enableOffline: (() => Promise<void>) | undefined;
  const changed = (key: string) => !temporary && offline?.changed(key);

  async function read<Q extends ReadQuery>(query: Q, signal: AbortSignal): Promise<ReadResult<Q["kind"]>> {
    const path = pathFor(query);
    if (!path) return { ok: false, problem: "no_answer" };
    const key = sessionKey();
    if (changed(key)) return { ok: false, problem: "signed_out" };
    const asked = shown;
    const remember = offline?.read(query, shown);
    const headers: Record<string, string> = {
      "X-Board-Key": key,
      ...about("projectId" in query ? query.projectId : undefined),
    };
    const response = await fetch(path, { headers, signal });
    if (response.status === 401) {
      endLocalSession(key);
      return { ok: false, problem: "signed_out" };
    }
    if (response.ok) {
      const value = await response.json();
      signal.throwIfAborted();
      if (key !== sessionKey()) return { ok: false, problem: "signed_out" };
      const project = ("projectId" in query && query.projectId) || asked;
      if ((query.kind === "board" || query.kind === "queue") && project && value.projectId !== project)
        return { ok: false, problem: "no_answer" };
      const at = new Date().toISOString();
      remember?.(value, at);
      // An answer for a project that the page has left names no project of the page.
      if (query.kind === "board" && query.projectId === undefined && asked === null) shown ??= value.projectId;
      return { ok: true, value, at };
    }
    const { problem } = await response.json();
    return { ok: false, problem: problem === "login_refused" || problem === "no_project" ? problem : "no_answer" };
  }

  async function act({ commandId, action }: Press, signal: AbortSignal): Promise<Outcome> {
    const key = sessionKey();
    if (changed(key)) return { state: "refused", code: "signed_out" };
    const response = await fetch("/data/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Board-Key": key, ...about() },
      body: JSON.stringify({ commandId, ...action }),
      signal,
    });
    if (response.ok) return response.json();
    if (response.status === 401) {
      endLocalSession(key);
      return { state: "refused", code: "signed_out" };
    }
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
        offline?.forget();
        lastKey = key;
        try {
          localStorage.setItem(KEY, key);
          temporary = localStorage.getItem(KEY) !== key;
        } catch {
          // The code was already consumed. A previous key may still be readable.
          temporary = true;
        }
        if (!temporary) await enableOffline?.();
        return { ok: true };
      }
      return { ok: false, problem: typeof problem === "string" ? problem : "refused" };
    } catch {
      return { ok: false, problem: "offline" };
    }
  }

  function endLocalSession(key: string) {
    if (!key || key !== sessionKey()) return;
    offline?.forget();
    lastKey = "";
    temporary = false;
    try {
      localStorage.removeItem(KEY);
    } catch {
      // The server no longer accepts the pair, even if storage is blocked.
    }
    return offline?.end();
  }

  async function endSession(signal: AbortSignal) {
    const key = sessionKey();
    if (changed(key)) return false;
    const response = await fetch("/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Board-Key": key },
      body: "{}",
      signal,
    });
    if (!response.ok && response.status !== 401) return false;
    await endLocalSession(key);
    return true;
  }

  /** A sign-out in one tab ends the session of all, so the others drop what they show, also while out of sight. */
  function changes(onHint: (hint: ChangeHint) => void) {
    const heard = ({ key, oldValue, newValue }: StorageEvent) => {
      if ((key === null || (key === KEY && oldValue !== newValue)) && !temporary) {
        offline?.disown();
        onHint("signed_out");
      }
    };
    window.addEventListener("storage", heard);
    return () => window.removeEventListener("storage", heard);
  }

  return {
    read,
    act,
    signIn,
    endSession,
    changes,
    hasSession: () => !!sessionKey(),
    kept: (query) => offline?.kept(query, shown),
    open(next, project) {
      named = next;
      shown = project;
      offline?.open(next);
    },
    forget: () => offline?.forget(),
    async prepareOffline(quiet) {
      enableOffline = async () => {
        try {
          const { offlineSession } = await import("./offline-answers.ts");
          offline ??= offlineSession(named, sessionKey, quiet);
          await offline.enable(sessionKey());
        } catch {
          // A missing offline chunk leaves the live board available.
        }
      };
      if (sessionKey() || navigator.serviceWorker?.controller) await enableOffline();
    },
  };
}
