import type { Board } from "../../../reads.ts";
import { openElsewhere } from "../../queue-view.ts";
import { type ApprovalCard, sameDay, viewOf } from "../../view.ts";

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
    kind: critical.state === "critical" ? "Critical approval" : "Approval",
    at: createdAt,
    reason: [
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

export function summary(board: Board, clock: number, fresh: boolean) {
  const view = viewOf(board, clock, fresh);
  const missing = openElsewhere(board);
  const limited = missing === undefined ? board.older : missing > 0;
  const incomplete = [
    (!board.approvals || !board.allApprovals) && "approvals",
    !board.questions && "questions",
    !board.steps && "manual steps",
    limited && "open tickets",
    view.unknown.length > 0 && "ticket states",
  ]
    .filter(Boolean)
    .join(", ");
  const needs = view.approvals.map(request);
  const questions = board.questions ?? [];
  const asked = new Set(questions.map((q) => q.itemId));
  for (const card of [...view.look, ...view.failed]) {
    if (asked.has(card.itemId)) continue;
    needs.push({
      id: `item/${card.itemId}`,
      item: card.itemId,
      ticket: card.ticket,
      title: card.title || card.ticket,
      kind: card.state === "failed" ? "Failed" : card.way === "resume" ? "Stopped" : "Needs attention",
      reason: card.says,
    });
  }
  for (const [index, q] of questions.entries()) {
    const ticket = board.items.find((row) => row.status.itemId === q.itemId)?.ticket;
    needs.push({
      id: `question/${q.itemId}/${index}`,
      item: q.itemId,
      ticket: ticket?.key,
      title: ticket?.title || "Agent question",
      kind: "Question",
      reason: `Agent asks “${q.text}” · Answer in the terminal`,
    });
  }
  for (const step of board.steps ?? [])
    needs.push({
      id: `step/${step.stepId}`,
      title: step.goal,
      kind: "Manual step",
      reason: "Report this step in the terminal.",
    });

  const runs = new Set<string>();
  const working = new Set<string>();
  let uncertain = limited || view.unknown.length > 0;
  for (const { status } of board.items) {
    if (status.status !== "running") continue;
    const { tasks } = status;
    if (tasks.variant === "unknown") {
      uncertain = true;
      continue;
    }
    if (tasks.omitted) uncertain = true;
    for (const task of tasks.items) {
      if (
        task.state === "running" &&
        task.run &&
        ["in_turn", "idle", "recovering", "attached"].includes(task.run.phase)
      ) {
        runs.add(task.run.runId);
        working.add(status.itemId);
      } else if (task.state === "running" || task.state === "unknown") uncertain = true;
    }
  }
  const delivered = view.ended.filter((c) => c.state === "delivered");
  const today = delivered.filter((c) => c.at && sameDay(c.at, clock));
  const partial = limited || view.unknown.length > 0;
  return {
    needs,
    incomplete,
    now: view.now,
    fresh,
    work: view.underWay,
    working,
    unknown: view.unknown,
    today,
    agents: fresh ? count(runs.size, uncertain) : "?",
    total: fresh ? count(needs.length, !!incomplete) : "?",
    active: fresh ? count(view.underWay.length, partial) : "?",
    deliveries: count(today.length, !fresh || partial || board.older || delivered.some((c) => !c.at)),
  };
}

export type Summary = ReturnType<typeof summary>;
