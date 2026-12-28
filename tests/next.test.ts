import assert from "node:assert/strict";
import { test } from "node:test";
import { summary } from "../src/page/next/overview/summary.ts";
import { pagePath } from "../src/server.ts";
import { BASE_NOW, itemRow, openApproval, sampleBoard } from "./examples.ts";

test("only the root with an explicit preview selector changes page", () => {
  for (const path of ["/", "/?project=next", "/?ui=other", "/?project=a%26ui=next"]) assert.equal(pagePath(path), "/");
  for (const path of ["/?ui=next", "/?project=one&ui=next", "/?ui=next&project=one"])
    assert.equal(pagePath(path), "/next.html");
  assert.equal(pagePath("/data/board?ui=next"), "/data/board?ui=next");
});

const board = { ...sampleBoard(), items: sampleBoard().items.filter((row) => row.status.status !== "unknown") };

test("the preview preserves separate requests, risk and quoted questions on the same item", () => {
  const questions = ["Which file?", "Which date?"].map((text) => ({
    itemId: "item-2",
    text,
    options: [],
    waitUntil: board.asOf,
  }));
  const approvals = [
    openApproval({ approvalId: "ordinary", critical: { state: "not_critical" }, createdAt: "2029-01-01T10:00:00Z" }),
    openApproval({ approvalId: "unknown", critical: { state: "unknown" }, createdAt: board.asOf }),
    openApproval(),
  ];
  const data = summary(
    { ...board, questions, approvals, steps: [{ stepId: "step", goal: "Inspect the release" }] },
    BASE_NOW,
    true,
  );
  assert.equal(data.total, "6");
  assert.deepEqual(
    data.needs.map((n) => n.kind),
    ["Critical approval", "Approval", "Approval", "Question", "Question", "Manual step"],
  );
  assert.match(data.needs[0]?.reason ?? "", /A revert does not bring the data back/);
  assert.match(data.needs[1]?.reason ?? "", /unknown/);
  assert.match(data.needs[2]?.reason ?? "", /If no program approves/);
  assert.match(data.needs[4]?.reason ?? "", /“Which date\?”/);
  assert.equal(data.needs[5]?.item, undefined);
  assert.deepEqual(
    data.work.map((c) => c.itemId),
    ["item-1"],
  );
  assert.equal(data.work[0]?.path?.parts[0]?.state, "now");
});

test("only complete, fresh answers can clear the inbox", () => {
  const empty = { ...board, items: [], approvals: [] };
  const { questions, steps, ...missing } = empty;
  assert.equal(summary(empty, BASE_NOW, true).total, "0");
  for (const partial of [
    missing,
    { ...empty, allApprovals: false },
    { ...empty, approvals: null },
    { ...empty, older: true },
    { ...empty, items: [itemRow("lost", "example", undefined, "unknown")] },
  ]) {
    assert.equal(summary(partial, BASE_NOW, true).total, "?");
  }
  assert.equal(summary(empty, BASE_NOW, false).total, "?");
  assert.equal(summary({ ...board, older: true }, BASE_NOW, true).total, "1+");
});

test("agent counts use running assignments, deliveries use known dates, gaps stay visible", () => {
  const active = itemRow("work", "work", "Work", "running", { phase: "in_turn", stageId: "implement" });
  const tasks = active.status.tasks;
  assert.ok(tasks.variant === "known" && tasks.items[0]?.run);
  tasks.items.push({
    ...tasks.items[0],
    run: { ...tasks.items[0].run, runId: "second" as NonNullable<(typeof tasks.items)[0]["run"]>["runId"] },
  });
  const delivered = itemRow("done", "done", "Delivered", "closed");
  const yesterday = itemRow("past", "past", "Delivered earlier", "delivered", { minutesAgo: 1441 });
  const data = summary({ ...board, items: [active, delivered, yesterday] }, BASE_NOW, true);
  assert.equal(data.agents, "2");
  assert.deepEqual(
    data.today.map((c) => c.itemId),
    ["done"],
  );
  tasks.omitted = 1;
  delete delivered.status.lastTransitionAt;
  const partial = summary({ ...board, items: [active, delivered] }, BASE_NOW, true);
  assert.equal(partial.agents, "2+");
  assert.equal(partial.deliveries, "?");
  assert.equal(summary({ ...board, items: [active] }, BASE_NOW, false).work[0]?.path?.fresh, false);
});
