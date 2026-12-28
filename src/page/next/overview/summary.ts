import type { Board } from "../../../reads.ts";
import { openElsewhere } from "../../queue-view.ts";
import { type ApprovalCard, itemOf, OVER, sameDay, viewOf } from "../../view.ts";

export interface Need {
  id: string;
  kind: string;
  title: string;
  ticket?: string | undefined;
  item?: string | undefined;
  reason: string;
  at?: string | undefined;
}

function request({ approvalId, itemId, card, title, createdAt, critical, decidable }: ApprovalCard): Need {
  const criticalText =
    critical.state === "critical" ? [...new Set(critical.hits.map((hit) => hit.reason))].join(" ") : "";
  return {
    id: `approval/${approvalId}`,
    item: itemId,
    ticket: card?.ticket,
    title: card?.title || title,
    kind:
      critical.state === "critical"
        ? "Critical approval"
        : critical.state === "unknown"
          ? "Approval (risk unknown)"
          : "Approval",
    at: createdAt,
    reason: [
      card?.title && title !== card.title && `${title} ·`,
      card?.state === "stuck" && card.says,
      critical.state === "unknown"
        ? "Whether this change is critical is unknown."
        : critical.state === "critical"
          ? `Owner only. ${criticalText}`
          : "If no program approves in this project, only you can approve.",
      !itemId ? "Decide in the terminal." : !decidable ? "The board can’t take this decision." : "",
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

export function summary(board: Board, clock: number, fresh: boolean) {
  const questions = board.questions ?? board.partialQuestions ?? [];
  const steps = board.steps ?? board.partialSteps ?? [];
  // Show questions separately. Otherwise the writer's words can replace the reason work stopped.
  const view = viewOf(questions.length ? { ...board, questions: [] } : board, clock, fresh);
  const missing = openElsewhere(board);
  const limited = missing === undefined ? board.older : missing > 0;
  // A question explains why such an item rests. It says nothing of one that stops or whose state isn't known.
  const rests = new Set<string>(
    board.items.flatMap(({ status: { itemId, status } }) => (["running", "paused"].includes(status) ? [itemId] : [])),
  );
  const asked = new Set(questions.flatMap((q) => (rests.has(q.itemId) ? [q.itemId] : [])));
  const work = view.underWay.filter((c) => !asked.has(c.itemId));
  const unknown = view.unknown.filter((c) => !asked.has(c.itemId));
  const incomplete = [
    (!board.approvals || !board.allApprovals) && "approvals",
    !board.questions && "questions",
    !board.steps && "manual steps",
    limited && "open tickets",
    unknown.length > 0 && "ticket states",
  ]
    .filter(Boolean)
    .join(", ");
  const needs = view.approvals.map(request);
  // An approval takes the item's place in the list. A simultaneous question still needs its stop warning.
  const withApproval = new Set(view.approvals.map((a) => a.itemId));
  const attention = [...view.look];
  for (const id of asked) {
    if (!withApproval.has(id)) continue;
    const { card } = itemOf({ ...board, questions: [], approvals: [] }, id, clock, fresh);
    if (card?.way === "resume") attention.push(card);
  }
  const open = new Map<string, Board["items"][number]["ticket"]>();
  for (const { status, ticket } of board.items) if (!OVER.includes(status.status)) open.set(status.itemId, ticket);
  for (const card of attention) {
    if (asked.has(card.itemId) && card.state === "needs_you" && card.way !== "resume") continue;
    needs.push({
      id: `item/${card.itemId}`,
      item: card.itemId,
      ticket: card.ticket,
      title: card.title || card.ticket,
      kind: card.way === "resume" ? "Stopped" : "Needs attention",
      reason: card.says,
    });
  }
  for (const q of questions) {
    const ticket = open.get(q.itemId);
    if (!ticket) continue;
    needs.push({
      id: `question/${q.itemId}/${q.id}`,
      item: q.itemId,
      ticket: ticket.key,
      title: ticket.title || "Agent question",
      kind: "Question",
      at: q.openedAt,
      reason: `Agent asks “${q.text}” · Answer in the terminal`,
    });
  }
  for (const step of steps)
    needs.push({
      id: `step/${step.stepId}`,
      title: step.goal,
      kind: "Manual step",
      at: step.createdAt,
      reason: "Report this step in the terminal.",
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
  const partial = limited || unknown.length > 0;
  return {
    needs,
    incomplete,
    now: view.now,
    fresh,
    work,
    failed: view.failed,
    working,
    unknown,
    today,
    agents: fresh ? count(runs.size, uncertain) : "?",
    total: fresh ? count(needs.length, !!incomplete) : "?",
    active: fresh ? count(work.length, partial) : "?",
    deliveries: count(today.length, !fresh || partial || board.older || delivered.some((c) => !c.at)),
  };
}

export type Summary = ReturnType<typeof summary>;
