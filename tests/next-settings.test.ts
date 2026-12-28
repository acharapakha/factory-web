import assert from "node:assert/strict";
import { test } from "node:test";
import type { QueueState } from "../src/page/controller.ts";
import { policy, starts, tracker } from "../src/page/next/settings/facts.ts";
import type { Admission } from "../src/reads.ts";

// Why: a ready project can be draining or full. Missing admission doesn't prove that a slot is free.
test("new starts distinguish closure, capacity and a missing policy", () => {
  const free: Admission = { mode: "auto", maxOpen: 1, activeItemIds: [], draining: false };
  assert.equal(starts("ready", free), "New starts open");
  assert.equal(
    starts("ready", { ...free, activeItemIds: ["work" as Admission["activeItemIds"][number]] }),
    "No room for new starts",
  );
  assert.equal(starts("ready", { ...free, draining: true }), "New starts closed · Draining");
  for (const state of ["paused", "archived"]) assert.equal(starts(state, free), "New starts closed");
  assert.equal(starts("ready"), "New starts unknown");
  assert.equal(starts("down", free), "New starts unknown");
  assert.equal(policy(), "Start mode unknown");
  assert.equal(policy(free), "Automatic · 1 open max");
  assert.equal(policy({ ...free, mode: "manual" }), "Manual · 1 open max");
});

// Why: a tracker can stop answering while the factory still serves its earlier list.
test("tracker reports the last failure and last success separately and only for the named project", () => {
  const now = Date.now();
  const ago = (minutes: number) => new Date(now - minutes * 60000).toISOString();
  const list = { tickets: [], complete: true, backlog: { count: 0, complete: true } };
  const projectId = "docs" as NonNullable<QueueState["queue"]>["projectId"];
  const queue = {
    projectId,
    source: "linear",
    asking: false,
    answer: { at: ago(4), list },
    failure: { at: ago(1), reason: "timeout" },
  };
  const read: QueueState = { queue, failed: false, refreshing: false, readAt: now };
  assert.match(tracker("docs", read, now), /Linear .*No answer at .*1 min ago.*Last reached at .*4 min ago/);
  assert.match(tracker("docs", { ...read, failed: true }, now), /out of date/);
  assert.match(tracker("docs", read, now + 600000), /Old answer/);
  assert.equal(tracker("shop", read, now), "Tracker status unknown");
  assert.equal(tracker("docs", { ...read, queue: { projectId, asking: false } }, now), "No readable tracker");
  assert.match(tracker("docs", { ...read, queue: { projectId, asking: true, source: "linear" } }, now), /Checking/);
});
