import type { Board } from "../reads.ts";
import { type OfflineActivity, offlineProgram } from "./offline-program.ts";
import { forgetSettingsSaves } from "./project-settings-history.ts";
import type { ReadQuery, ReadResult, ReadValues } from "./source.ts";

const STORAGE = "board-answers-v1";
const DAY = 24 * 60 * 60 * 1000;
// localStorage counts UTF-16 code units. Leave room for other settings and denied or smaller quotas.
const LIMIT = 512 * 1024;

type Entry = { readonly at: string; readonly value: unknown };

function entries(scope: string, text = localStorage.getItem(STORAGE)): Record<string, Entry> {
  if (!text || text.length > LIMIT) return {};
  let bag: { scope?: string; entries?: Record<string, Entry> } | null;
  try {
    bag = JSON.parse(text);
  } catch {
    return {};
  }
  if (bag?.scope !== scope || !bag.entries || typeof bag.entries !== "object") return {};
  return Object.fromEntries(
    Object.entries<Entry>(bag.entries).filter(([, entry]) => {
      const age = Date.now() - Date.parse(entry?.at);
      return age >= 0 && age < DAY && typeof entry.value === "object" && entry.value !== null;
    }),
  );
}

function expireAnswers(scope: string) {
  try {
    const text = localStorage.getItem(STORAGE);
    if (!text) return;
    const saved = entries(scope, text);
    if (!Object.keys(saved).length) localStorage.removeItem(STORAGE);
    else {
      const current = JSON.stringify({ scope, entries: saved });
      if (current !== text) localStorage.setItem(STORAGE, current);
    }
  } catch {
    // Denied storage leaves no usable snapshot.
  }
}

async function answerScope(key: string) {
  if (!key || !globalThis.crypto?.subtle) return "";
  try {
    // Bind answers to their session without saving another copy of the session credential.
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return "";
  }
}

function name(query: ReadQuery, project: string) {
  switch (query.kind) {
    case "projects":
      return "projects";
    case "board":
    case "numbers":
    case "queue":
      return JSON.stringify([project, query.kind]);
    case "usage":
    case "checkpoints":
    case "review":
      return JSON.stringify([project, query.kind, query.itemId]);
    case "activity":
      return JSON.stringify([project, query.kind, query.runId]);
    case "research":
    case "run-actions":
      return JSON.stringify([project, query.kind, query.id]);
  }
}

function keptAnswer<Q extends ReadQuery>(
  scope: string,
  query: Q,
  project: string,
): Extract<ReadResult<Q["kind"]>, { ok: true }> | undefined {
  const id = name(query, project);
  if (!scope || !id) return;
  try {
    const saved = entries(scope);
    const entry = saved[id];
    if (!entry) return;
    let value = entry.value;
    if (query.kind === "numbers") {
      const board = (saved[JSON.stringify([project, "board"])] ?? saved[JSON.stringify(["", "board"])])?.value as
        | Board
        | undefined;
      if (board?.projectId === project) {
        const titles = new Map<string, string | undefined>(
          board.items.map(({ status, ticket }) => [status.itemId, ticket.title]),
        );
        const numbers = value as ReadValues["numbers"];
        value = {
          ...numbers,
          attempts: numbers.attempts.map((attempt) => {
            const title = titles.get(attempt.itemId);
            return title ? { ...attempt, title } : attempt;
          }),
        };
      }
    }
    return { ok: true, at: entry.at, value: value as ReadValues[Q["kind"]] };
  } catch {
    // Discard unreadable storage and use the normal first read.
  }
}

function keepAnswer(
  scope: string,
  query: ReadQuery,
  project: string,
  value: ReadValues[ReadQuery["kind"]],
  at: string,
) {
  const id = name(query, project);
  if (!scope || !id) return;
  if (query.kind === "board") {
    const { checkpoints, agentSignals, ...summary } = value as Board;
    if (!Array.isArray(summary.items) || !Array.isArray(summary.approvals)) return;
    const sensitive = new Set<string>(
      summary.items.filter(({ ticket }) => ticket?.labels?.sensitive).map(({ status }) => status.itemId),
    );
    const questions = (rows: Board["questions"]) =>
      rows?.map((row) => (sensitive.has(row.itemId) ? { ...row, text: "Question from the agent", options: [] } : row));
    value = {
      ...summary,
      questions: questions(summary.questions),
      partialQuestions: questions(summary.partialQuestions),
      items: summary.items.map((row) =>
        sensitive.has(row.status.itemId)
          ? {
              ...row,
              ticket: { key: row.ticket.key, labels: row.ticket.labels },
            }
          : row,
      ),
      approvals: summary.approvals.map((approval) =>
        approval.itemId && sensitive.has(approval.itemId) ? { ...approval, title: "Approval" } : approval,
      ),
    };
  } else if (query.kind === "research" && (value as ReadValues["research"]).variant === "unavailable") {
    return;
  } else if (query.kind === "numbers") {
    const numbers = value as ReadValues["numbers"];
    if (!Array.isArray(numbers.attempts)) return;
    // The numbers response has ticket keys but no confidentiality labels for titles.
    value = { ...numbers, attempts: numbers.attempts.map(({ title, ...attempt }) => attempt) };
  } else if (query.kind === "projects") {
    const { version, ...list } = value as ReadValues["projects"];
    if (list.state === "unread") return;
    value = list;
  } else if (query.kind === "queue") {
    const q = value as ReadValues["queue"];
    if (!q.source) {
      try {
        const saved = entries(scope);
        if (id in saved) {
          delete saved[id];
          if (Object.keys(saved).length) localStorage.setItem(STORAGE, JSON.stringify({ scope, entries: saved }));
          else localStorage.removeItem(STORAGE);
        }
      } catch {
        // Denied storage leaves no snapshot to update.
      }
      return;
    }
    if (!q.answer)
      value = { projectId: q.projectId, source: q.source, asking: false, ...(q.failure && { failure: q.failure }) };
  } else if (query.kind === "activity") {
    const { said: _, ...summary } = value as ReadValues["activity"];
    value = summary;
  } else if (query.kind === "run-actions") {
    const { canOpen, attachCommand, attachHidden } = value as ReadValues["run-actions"];
    value = {
      canOpen,
      ...(attachCommand?.trim() && { attachCommand: " " }),
      ...(attachHidden && { attachHidden }),
    };
  }
  try {
    const saved = entries(scope);
    if (query.kind === "board") {
      const board = value as Board;
      for (const row of board.items) {
        if (!row.ticket.labels?.sensitive) continue;
        const item = row.status.itemId;
        for (const kind of ["usage", "checkpoints", "review", "research"]) {
          delete saved[JSON.stringify([board.projectId, kind, item])];
        }
      }
    }
    const next = Object.entries(saved)
      .filter(([key]) => key !== id)
      .sort(([, a], [, b]) => b.at.localeCompare(a.at));
    next.unshift([id, { at, value }]);
    while (next.length) {
      const text = JSON.stringify({ scope, entries: Object.fromEntries(next) });
      if (text.length <= LIMIT) {
        localStorage.setItem(STORAGE, text);
        return;
      }
      next.pop();
    }
  } catch {
    // Denied, restricted or full storage does not interrupt the live board.
  }
}

export function offlineSession(named: string | null, sessionKey: () => string, activity: () => OfflineActivity) {
  const program = offlineProgram(activity);
  let scope = "";
  let owner = "";
  let generation = 0;
  let cacheableItems = new Set<string>();
  return {
    changed: (key: string) => owner !== "" && key !== owner,
    async enable(key: string) {
      const next = await answerScope(key);
      if (key !== sessionKey()) return;
      if (owner && owner !== key) forgetSettingsSaves();
      owner = key;
      scope = next;
      if (next) expireAnswers(next);
      if (key) program.start();
      else {
        forgetAnswers();
        void program.clear();
      }
    },
    kept<Q extends ReadQuery>(query: Q, shown: string | null) {
      if (!scope || owner !== sessionKey()) return;
      const project = "projectId" in query ? query.projectId : undefined;
      const home = keptAnswer(scope, { kind: "board" }, "")?.value.projectId;
      const target = project ?? named ?? (query.kind === "board" ? "" : (shown ?? home ?? ""));
      const saved = keptAnswer(scope, query, target);
      return saved ?? (query.kind === "board" && target === home ? keptAnswer(scope, query, "") : undefined);
    },
    read(query: ReadQuery, shown: string | null) {
      if (!scope || owner !== sessionKey()) return;
      const before = generation;
      const project = "projectId" in query ? query.projectId : undefined;
      const home = keptAnswer(scope, { kind: "board" }, "")?.value.projectId;
      const target = project ?? (query.kind === "board" ? named : (shown ?? home)) ?? "";
      return (value: ReadValues[ReadQuery["kind"]], at: string) => {
        if (before !== generation || owner !== sessionKey()) return;
        if (query.kind === "board" && query.projectId === undefined) {
          cacheableItems = new Set(
            (value as Board).items
              ?.filter(({ ticket }) => !ticket.labels?.sensitive)
              .map(({ status }) => status.itemId),
          );
        }
        const item =
          query.kind === "checkpoints" || query.kind === "review" || query.kind === "usage"
            ? query.itemId
            : query.kind === "research"
              ? query.id
              : undefined;
        // A queue can answer before the board identifies the default project.
        const project = query.kind === "queue" && !target ? (value as ReadValues["queue"]).projectId : target;
        if (item === undefined || cacheableItems.has(item)) keepAnswer(scope, query, project, value, at);
      };
    },
    /** The page shows this project from now on. What is kept of the last one stays under its name. */
    open(next: string | null) {
      named = next;
      generation++;
      cacheableItems.clear();
    },
    forget() {
      generation++;
      cacheableItems.clear();
      if (!owner || owner === sessionKey()) forgetAnswers();
    },
    disown() {
      forgetSettingsSaves();
      generation++;
      scope = "";
    },
    end() {
      forgetSettingsSaves();
      try {
        localStorage.removeItem("next-theme");
        localStorage.removeItem("board-update-away");
      } catch {
        // Storage may have been denied.
      }
      return program.clear();
    },
  };
}

function forgetAnswers() {
  try {
    localStorage.removeItem(STORAGE);
  } catch {
    // Storage may have been denied.
  }
}
