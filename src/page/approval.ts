import type { ApprovalDetail, Review } from "../reads.ts";

// Keep the factory's sentence where one rule covers several different decisions, and for every new rule.
function sentence(rule: string, reason: string): string {
  switch (rule) {
    case "stored_data":
      return "Undoing the code won’t restore the data this change affects.";
    case "published_contract":
      return "This changes a published contract that others may rely on.";
    case "published_package":
      return "This changes a package name or version that can’t be taken back once published.";
    case "package_commands":
      return "This changes package commands, so checks could pass without testing the change.";
    case "outside_effect":
      return "This changes a workflow that can act outside the repository.";
    case "project_path":
      return "This change touches files your project marks as critical.";
    case "unreadable":
      return "The factory couldn’t read enough of the change to tell whether it can be undone.";
    case "mode_guard":
      return "This changes the rules that decide when your approval is needed.";
    case "changed_after_red_check":
      return "The change was revised after an earlier check failed.";
    case "earlier_answer_unknown":
      return "The factory can’t tell whether you refused this change before.";
    case "sent_back":
      return "You sent this back earlier and need to check whether the agent followed your instructions.";
    case "open_question":
      return "Check whether the agent’s question still needs an answer.";
    case "owner_answer":
      return "Check that the change follows the answers you gave the agent.";
    case "unknown_finding":
      return "The factory found a risk it doesn’t know how to assess.";
    default:
      return reason;
  }
}

export function explainApproval({ critical, change, review }: ApprovalDetail, last?: Review) {
  const hits = critical.state === "critical" ? critical.hits : [];
  const objected = hits.some(({ rule }) => rule === "review_objection");
  // A later review can have the very same diff. Only a named review can speak for this request.
  const objections =
    objected &&
    last?.variant === "answered" &&
    last.answer === "ask_owner" &&
    review?.runId === last.runId &&
    change.state === "shown" &&
    (review.joined || (last.headRevision === change.commit && last.diffDigest === change.digest))
      ? last.reasons
      : [];
  const joined =
    review?.joined || hits.some(({ rule, subjects }) => rule === "missing_review" && subjects[0] === "joined");
  const reasons = new Set<string>();
  if (objected) {
    const count = objections.length;
    reasons.add(
      count === 0
        ? "The reviewer objected, but the board can’t verify the details for this change."
        : count === 1
          ? "The reviewer has one open objection."
          : `The reviewer has ${count} open objections.`,
    );
  }
  for (const { rule, reason } of hits) {
    if (rule === "review_objection") continue;
    if (rule === "missing_review" && joined) reasons.add("The reviewer hasn’t checked this version.");
    else reasons.add(sentence(rule, reason));
  }
  if (critical.state === "unknown") reasons.add("The factory can’t verify why this change needs approval.");
  if (critical.state === "not_critical") reasons.add("The factory needs your approval to proceed with this change.");
  const note = objections
    .map(({ text, paths }) => `Reviewer: “${text}”${paths.length ? ` (${paths.join(", ")})` : ""}`)
    .join("\n");
  return { reasons: [...reasons], objections, objected, joined, note };
}

export type Explanation = ReturnType<typeof explainApproval>;
