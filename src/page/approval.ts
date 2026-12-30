import { fileCountPoint, quoted, warningsIn } from "@acharapakha/factory-client/words";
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
    case "owner_answer":
      return "Check that the change follows the answers you gave the agent.";
    case "unknown_finding":
      return "The factory found a risk it doesn’t know how to assess.";
    default:
      return reason;
  }
}

export function explainApproval({ critical, change, review, would }: ApprovalDetail, last?: Review) {
  const hits = critical.state === "critical" ? critical.hits : [];
  // A later review can have the very same diff. Only a named review can speak for this request.
  const objections =
    last?.variant === "answered" &&
    last.answer === "ask_owner" &&
    review &&
    review.runId === last.runId &&
    change.state === "shown" &&
    (review.joined || (last.headRevision === change.commit && last.diffDigest === change.digest))
      ? last.reasons
      : [];
  const objected = objections.length > 0 || hits.some(({ rule }) => rule === "review_objection");
  const reasons = new Set<string>();
  if (review?.joined)
    reasons.add(
      "The review covers the earlier commit. The joined commit hasn’t been reviewed or retested by the agents.",
    );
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
  for (const { rule, reason, subjects } of hits) {
    // The card knows whether the question closed or the text was already published. The stored mark can predate both.
    if (rule === "review_objection" || rule === "open_question" || rule === "private_text") continue;
    if (rule === "missing_review" && subjects[0] === "joined")
      reasons.add("The agents haven’t reviewed or retested this commit since the target branch changed.");
    else reasons.add(sentence(rule, reason));
  }
  if (critical.state === "unknown") reasons.add("The factory can’t verify why this change needs approval.");
  if (critical.state === "not_critical") reasons.add("The factory needs your approval to proceed with this change.");
  // Keep the card’s own critical block, including corrections, and join warnings even without a review.
  const warnings = warningsIn(would, false);
  const points = would.filter((_, i) => warnings[i]);
  const routine = would.filter((_, i) => !warnings[i]);
  const count = change.state === "shown" ? fileCountPoint(would, change.fileCount) : undefined;
  if (count) points.push(count);
  const reviewer = review?.joined ? "The reviewer of the earlier commit" : "The reviewer";
  const note = objections
    .map(
      ({ text, paths }) =>
        `${reviewer} wrote ${quoted(text)}${paths.length ? ` (${paths.map(quoted).join(", ")})` : ""}`,
    )
    .join("\n");
  return { reasons: [...reasons], objections, objected, points, routine, reviewer, note };
}

export type Explanation = ReturnType<typeof explainApproval>;
