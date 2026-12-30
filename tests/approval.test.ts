import assert from "node:assert/strict";
import { test } from "node:test";
import { explainApproval } from "../src/page/approval.ts";
import type { Review } from "../src/reads.ts";
import { sampleApprovalDetail } from "./examples.ts";

const hit = (rule: string, reason = "Original reason.") => ({ rule, reason, subjects: [], subjectCount: 0 });
const detail = sampleApprovalDetail({
  critical: { state: "critical", hits: [hit("review_objection")] },
  review: { runId: "review", joined: false },
});

// Why: the next rule the engine adds may be the most important one on the page.
test("every critical rule has a plain sentence and an unfamiliar one keeps its own words", () => {
  for (const rule of [
    "stored_data",
    "published_contract",
    "published_package",
    "package_commands",
    "outside_effect",
    "project_path",
    "unreadable",
    "mode_guard",
    "changed_after_red_check",
    "earlier_answer_unknown",
    "sent_back",
    "open_question",
    "owner_answer",
    "unknown_finding",
    "review_objection",
  ]) {
    const { reasons } = explainApproval({ ...detail, critical: { state: "critical", hits: [hit(rule)] } });
    assert.match(reasons[0] ?? "", /^[A-Z][^_]+\.$/, rule);
    assert.notEqual(reasons[0], "Original reason.", rule);
  }
  // These rules have different causes under one code. Only the engine knows which one it was.
  for (const rule of [
    "taken_back",
    "private_text",
    "missing_review",
    "ticket_command",
    "open_finding",
    "future_rule",
  ]) {
    const critical = {
      state: "critical",
      hits: [hit("review_objection"), hit(rule, "Read this before approving.")],
    } as const;
    assert.equal(explainApproval({ ...detail, critical }).reasons[1], "Read this before approving.", rule);
  }
});

// Why: two reviews may cover the same bytes and only the one named by this approval belongs in the return note.
test("objections follow the named review and exact change, including a proven join", () => {
  assert.ok(detail.change.state === "shown");
  type Answer = Extract<Review, { variant: "answered" }>;
  const review: Answer = {
    variant: "answered",
    runId: "review" as Answer["runId"],
    answer: "ask_owner",
    headRevision: detail.change.commit,
    diffDigest: detail.change.digest as Answer["diffDigest"],
    summary: "Look again.",
    lookedAt: [],
    reasons: [{ code: "unsure", text: "Check both files.", paths: ["a.ts", "b.ts"] }],
  };
  const matched = explainApproval(detail, review);
  assert.deepEqual(matched.objections, review.reasons);
  assert.equal(matched.note, "Reviewer: “Check both files.” (a.ts, b.ts)");
  for (const other of [
    { runId: "later" },
    { headRevision: "older" },
    { diffDigest: "sha256:other" },
    { answer: "approve" },
  ]) {
    assert.equal(explainApproval(detail, { ...review, ...other } as Review).note, "");
  }
  const { review: _review, ...unlinked } = detail;
  assert.equal(explainApproval(unlinked, review).note, "");
  const joined = { ...detail, review: { runId: "review", joined: true } };
  assert.equal(explainApproval(joined, { ...review, headRevision: "older" }).note, matched.note);
  assert.equal(explainApproval({ ...detail, critical: { state: "unknown" } }, review).note, "");
});
