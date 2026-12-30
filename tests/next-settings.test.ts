import assert from "node:assert/strict";
import { test } from "node:test";
import type { QueueState } from "../src/page/controller.ts";
import { github, policy, starts, tracker } from "../src/page/next/settings/facts.ts";
import { syncTiming } from "../src/page/queue-rules.ts";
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
  assert.equal(starts("ready"), "Starts couldn't be read");
  for (const state of ["checking", "setting_up", "starting", "down", "refused"])
    assert.equal(starts(state, free), "Nothing starts until the project is ready");
  assert.equal(starts("unfamiliar", free), "Start status unknown");
  assert.equal(starts("paused"), "New starts closed");
  assert.equal(policy(free), "Automatic");
  assert.equal(policy({ ...free, mode: "manual" }), "Manual");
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
  assert.equal(tracker("shop", read, now), "Tracker couldn't be read");
  assert.equal(
    tracker("docs", { ...read, queue: { projectId, asking: false, source: "linear" } }, now),
    "Linear · Last sync unknown",
  );
  assert.equal(tracker("docs", { ...read, queue: { projectId, asking: false } }, now), "No readable tracker");
  const asking = { ...read, queue: { projectId, asking: true, source: "linear" } };
  assert.match(tracker("docs", asking, now), /Checking/);
  // Why: a failed read leaves the last answer in place. Its old "asking" mustn't prevent a retry.
  assert.ok(syncTiming("docs", asking, now).busy);
  const later = now + 60_001;
  assert.match(tracker("docs", asking, later), /Status out of date/);
  assert.ok(!syncTiming("docs", asking, later).busy);
  assert.ok(syncTiming("docs", { ...asking, refreshing: true }, later).busy);
  const failed = { ...asking, failed: true };
  assert.ok(!syncTiming("docs", failed, now).busy);
  assert.ok(syncTiming("docs", { ...failed, refreshing: true }, now).busy);
});

// Why: an arbitrary repository string must not become a link to another host or a different path.
test("only GitHub repository names and addresses link out", () => {
  for (const repo of ["acme/docs", "https://github.com/acme/docs"])
    assert.equal(github(repo), "https://github.com/acme/docs");
  for (const repo of [
    "http://github.com/acme/docs",
    "https://github.com.example/acme/docs",
    "acme/..",
    "acme/docs/issues",
    "acme/docs?x",
  ])
    assert.equal(github(repo), undefined);
});
