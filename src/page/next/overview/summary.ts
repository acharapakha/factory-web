import type { Board } from "../../../reads.ts";
import { decisionsOf } from "../../decisions.ts";
import { openElsewhere } from "../../queue-view.ts";
import { type ApprovalCard, sameDay, untold, viewOf } from "../../view.ts";

export interface Need {
  id: string;
  request?: number;
  kind: string;
  title: string;
  ticket?: string | undefined;
  item?: string | undefined;
  reason: string;
  at?: string | undefined;
}

function request(
  id: string,
  request: number,
  at: string | undefined,
  { itemId, card, title, critical, decidable }: ApprovalCard,
): Need {
  const criticalText =
    critical.state === "critical" ? [...new Set(critical.hits.map((hit) => hit.reason))].join(" ") : "";
  return {
    id,
    request,
    item: itemId,
    ticket: card?.ticket,
    title: card?.title || title,
    kind:
      critical.state === "critical"
        ? "Critical approval"
        : critical.state === "unknown"
          ? "Approval (risk unknown)"
          : "Approval",
    at,
    reason: [
      card?.title && title !== card.title && `${title} ·`,
      critical.state === "unknown"
        ? "Whether this change is critical is unknown."
        : critical.state === "critical"
          ? `Owner only. ${criticalText}`
          : "If no program approves in this project, only you can approve.",
      !itemId ? "Decide in the terminal." : !decidable ? "The board can’t take this decision. Check the terminal." : "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}

function count(n: number, partial: boolean) {
  return partial ? (n ? `${n}+` : "?") : String(n);
}

type Tasks = Board["items"][number]["status"]["tasks"];
type Task = Extract<Tasks, { variant: "known" }>["items"][number];
type Phase = NonNullable<Task["run"]>["phase"];
// The client also accepts future strings. Require a decision for each named one, and take any other as not known.
type Named<T extends string, V> = { [P in T as string extends P ? never : P]: V };
const named = <V>(record: Readonly<Record<string, V>>, key: string): V | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** Whether an agent can be at work on such an item. */
const running: Named<Board["items"][number]["status"]["status"], boolean | undefined> = {
  received: false,
  triaging: false,
  ready: false,
  awaiting_type: false,
  running: true,
  paused: false,
  parked_migration: false,
  parked_runtime: false,
  stopping: false,
  delivered: false,
  closed: false,
  failed: false,
  cancelled: false,
  unknown: undefined,
};
/** Whether a task in this state has an agent now. */
const assigned: Named<Task["state"], boolean | undefined> = {
  running: true,
  pending: false,
  ready: false,
  waiting_capacity: false,
  waiting_lease: false,
  waiting_answer: false,
  waiting_approval: false,
  waiting_human_step: false,
  waiting_linked_item: false,
  waiting_quota: false,
  waiting_credential: false,
  done: false,
  failed: false,
  cancelled: false,
  unknown: undefined,
};
const atWork: Named<Phase, boolean | undefined> = {
  in_turn: true,
  idle: true,
  recovering: true,
  attached: true,
  requested: false,
  admitting: false,
  provisioning: false,
  stopping: false,
  stopped: false,
  completed: false,
  awaiting_input: false,
  awaiting_approval: false,
  suspended: false,
  failed: false,
  cancelled: false,
  superseded: false,
  unknown: undefined,
};

export function summary(board: Board, clock: number, fresh: boolean, oldest = false) {
  const view = viewOf(board, clock, fresh);
  const { rows, total, counts } = decisionsOf(board, clock, fresh, oldest ? "oldest" : "critical", view);
  const missing = openElsewhere(board);
  const limited = missing === undefined ? board.older : missing > 0;
  // A question explains why such an item rests. It says nothing of one that stops or whose state isn't known.
  const rests = new Set<string>(
    board.items.flatMap(({ status: { itemId, status } }) => (["running", "paused"].includes(status) ? [itemId] : [])),
  );
  const asked = new Set(rows.flatMap(({ itemId }) => (itemId && rests.has(itemId) ? [itemId] : [])));
  const work = view.underWay.filter((c) => !asked.has(c.itemId));
  const unknown = view.unknown.filter((c) => !asked.has(c.itemId));
  const incomplete = fresh
    ? [
        !counts.approval.complete && "approvals",
        !counts.question.complete && "questions",
        !counts.step.complete && "manual steps",
        !counts.attention.complete && "open tickets",
      ]
        .filter(Boolean)
        .join(", ")
    : "";
  const needs = rows.map((row): Need => {
    const { id, itemId: item, ticket, since: at, warning } = row;
    const common = { id, item, ticket, at };
    switch (row.kind) {
      case "approval": {
        const index = board.approvals
          ?.filter((a) => a.itemId === item)
          .findIndex((a) => a.approvalId === row.record.approvalId && a.scopeDigest === row.record.scopeDigest);
        const need = request(id, (index ?? 0) + 1, at, row.record);
        return warning ? { ...need, reason: `${warning} ${need.reason}` } : need;
      }
      case "question":
        return {
          ...common,
          kind: "Question",
          title: board.items.find((r) => r.status.itemId === item)?.ticket.title || "Agent question",
          reason: [warning, `Agent asks “${row.record.text}” · Answer in the terminal`].filter(Boolean).join(" "),
        };
      case "step":
        return { ...common, title: row.record.goal, kind: "Manual step", reason: "Report this step in the terminal." };
      default:
        return {
          ...common,
          title: row.record.title || row.record.ticket,
          kind: row.record.way === "resume" ? "Stopped" : "Needs attention",
          reason: row.record.says,
        };
    }
  });

  const runs = new Set<string>();
  const working = new Set<string>();
  let uncertain = limited;
  for (const { status } of board.items) {
    const mayHaveAgents = named(running, status.status);
    if (mayHaveAgents === undefined) uncertain = true;
    if (!mayHaveAgents) continue;
    const { tasks } = status;
    if (tasks.variant === "unknown") {
      uncertain = true;
      continue;
    }
    if (tasks.omitted) uncertain = true;
    for (const task of tasks.items) {
      const hasAgent = named(assigned, task.state);
      if (hasAgent === undefined) uncertain = true;
      if (!hasAgent) continue;
      const active = task.run && named(atWork, task.run.phase);
      if (active === undefined) uncertain = true;
      else if (active && task.run) {
        runs.add(task.run.runId);
        working.add(status.itemId);
      }
    }
  }
  const delivered = view.ended.filter((c) => c.state === "delivered");
  const today = delivered.filter((c) => c.at && sameDay(c.at, clock));
  const partial = limited || unknown.length > 0 || board.items.some((row) => untold(row, view.now));
  return {
    needs,
    rows,
    incomplete,
    now: view.now,
    fresh,
    work,
    failed: view.failed,
    working,
    unknown,
    today,
    agents: fresh ? count(runs.size, uncertain) : "?",
    total: fresh ? count(total.known, !total.complete) : "?",
    active: fresh ? count(work.length, partial) : "?",
    deliveries: count(today.length, !fresh || partial || board.older || delivered.some((c) => !c.at)),
  };
}

export type Summary = ReturnType<typeof summary>;
