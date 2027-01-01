import type { Board } from "../reads.ts";
import { type OfflineActivity, offlineProgram } from "./offline-program.ts";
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
      return JSON.stringify([project, query.kind, query.itemId]);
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
    const entry = entries(scope)[id];
    if (entry) return { ok: true, at: entry.at, value: entry.value as ReadValues[Q["kind"]] };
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
    const { checkpoints, agentSignals, questions, partialQuestions, ...summary } = value as Board;
    // Keep ticket summaries. Agent output and conversations, approval patches and receipts are live reads only.
    if (!Array.isArray(summary.items) || !Array.isArray(summary.approvals)) return;
    const sensitive = new Set(
      summary.items.filter(({ ticket }) => ticket?.labels?.sensitive).map(({ status }) => status.itemId),
    );
    value = {
      ...summary,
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
  } else if (query.kind === "numbers") {
    const numbers = value as ReadValues["numbers"];
    if (!Array.isArray(numbers.attempts)) return;
    // The numbers response has ticket keys but no confidentiality labels for titles.
    value = { ...numbers, attempts: numbers.attempts.map(({ title, ...attempt }) => attempt) };
  } else if (query.kind === "projects") {
    const { version, ...list } = value as ReadValues["projects"];
    if (list.state === "unread") return;
    value = list;
  } else if (query.kind === "queue" && !(value as ReadValues["queue"]).answer) return;
  try {
    const next = Object.entries(entries(scope))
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
  return {
    changed: (key: string) => owner !== "" && key !== owner,
    async enable(key: string) {
      const next = await answerScope(key);
      if (key !== sessionKey()) return;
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
      const target = project ?? (query.kind === "board" ? named : shown) ?? "";
      return (value: ReadValues[ReadQuery["kind"]], at: string) => {
        if (before === generation && owner === sessionKey()) keepAnswer(scope, query, target, value, at);
      };
    },
    forget() {
      generation++;
      if (!owner || owner === sessionKey()) forgetAnswers();
    },
    disown() {
      generation++;
      scope = "";
    },
    end() {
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
