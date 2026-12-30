import assert from "node:assert/strict";
import { test } from "node:test";
import { type RunRow, runsOf } from "../src/page/runs.ts";
import type { Board } from "../src/reads.ts";
import { itemRow, openApproval, sampleBoard } from "./examples.ts";

type Row = Board["items"][number];
type Task = readonly [assignmentId: string, state: string, runId?: string, phase?: string];

interface Facts {
  readonly status?: string;
  readonly stage?: string;
  readonly tasks?: readonly Task[] | "unknown";
  readonly omitted?: number;
  readonly wait?: { readonly kind: string; readonly reason?: string };
  readonly merged?: boolean;
}

function row(
  id: string,
  { status = "running", stage = "implement", tasks = [], omitted = 0, wait, merged }: Facts = {},
) {
  const base = itemRow(id, id.toUpperCase(), `Title of ${id}`, "running", { stageId: stage });
  const items =
    tasks === "unknown"
      ? []
      : tasks.map(([assignmentId, state, runId, phase]) => ({
          assignmentId,
          state,
          ...(runId !== undefined && { run: { runId, phase } }),
        }));
  return {
    ...base,
    status: {
      ...base.status,
      status,
      tasks: tasks === "unknown" ? { variant: "unknown" } : { variant: "known", items, omitted },
    },
    progress: {
      ...base.progress,
      ...(wait && { waitsFor: wait }),
      ...(merged && { pullRequest: { variant: "known", repository: "o/r", number: 7, mergeRevision: "abc" } }),
    },
  } as unknown as Row;
}

/** A board that has read every item that is open. */
function boardOf(items: readonly Row[], extra: Partial<Board> = {}): Board {
  return {
    ...sampleBoard({ approvals: [] }),
    items: [...items],
    admission: { mode: "auto", maxOpen: 9, draining: false, activeItemIds: [] },
    ...extra,
  };
}

const runIds = (rows: readonly RunRow[]) => rows.map(({ runId }) => runId);
const places = (rows: readonly { readonly itemId: string }[]) => rows.map(({ itemId }) => itemId);

test("each working run counts once, on one item or on several", () => {
  const two = row("a", {
    tasks: [
      ["t1", "running", "r1", "in_turn"],
      ["t2", "running", "r2", "idle"],
    ],
  });
  assert.deepEqual(runIds(runsOf(boardOf([two]), true).running), ["r1", "r2"]);

  const retained = row("a", {
    tasks: [
      ["old", "done", "r1", "in_turn"],
      ["now", "running", "r1", "in_turn"],
    ],
  });
  const found = runsOf(boardOf([retained]), true);
  assert.deepEqual(found.running, [
    {
      itemId: "a",
      ticket: "A",
      title: "Title of a",
      assignmentId: "now",
      runId: "r1",
      taskState: "running",
      phase: "in_turn",
      stage: "implement",
    },
  ]);
  assert.deepEqual(found.other, []);

  const tickets = [
    row("a", { tasks: [["t", "running", "r1", "in_turn"]] }),
    row("b", { tasks: [["t", "running", "r2", "in_turn"]] }),
  ];
  assert.deepEqual(places(runsOf(boardOf(tickets), true).running), ["a", "b"]);
});

// Why: a workspace that is being prepared must not read as a turn that has begun.
test("every phase of a working run counts and keeps its name", () => {
  const phases = ["in_turn", "idle", "recovering", "requested", "admitting", "provisioning", "attached"];
  const tasks = phases.map((phase): Task => [phase, "running", `run-${phase}`, phase]);
  const found = runsOf(boardOf([row("a", { tasks })]), true);
  assert.deepEqual(
    found.running.map(({ phase }) => phase),
    phases,
  );
});

test("a stopped, ended or unknown run is listed and is no working agent", () => {
  const phases = [
    "stopping",
    "stopped",
    "awaiting_input",
    "awaiting_approval",
    "completed",
    "failed",
    "cancelled",
    "superseded",
    "suspended",
    "unknown",
    "a_new_phase",
  ];
  const tasks = phases.map((phase): Task => [phase, "running", `run-${phase}`, phase]);
  const found = runsOf(boardOf([row("a", { tasks })]), true);
  assert.deepEqual(found.running, []);
  assert.deepEqual(
    found.waiting.map((each) => "phase" in each && each.phase),
    ["stopped", "awaiting_input", "awaiting_approval"],
  );
  assert.deepEqual(
    found.other.map(({ phase }) => phase),
    ["stopping", "completed", "failed", "cancelled", "superseded", "suspended", "unknown", "a_new_phase"],
  );
});

test("a paused item, a completed assignment and a task without a run hold no working agent", () => {
  const paused = row("p", { status: "paused", tasks: [["t", "running", "r1", "in_turn"]] });
  const done = row("d", {
    tasks: [
      ["t1", "done", "r2", "idle"],
      ["t2", "done", "r3", "stopped"],
    ],
  });
  const missing = row("m", { tasks: [["t", "running"]] });
  const found = runsOf(boardOf([paused, done, missing]), true);
  assert.deepEqual(found.running, []);
  assert.deepEqual(
    found.waiting.map((each) => "runId" in each && each.runId),
    ["r1"],
  );
  assert.deepEqual(runIds(found.other), ["r2", "r3"]);
  assert.deepEqual(places(found.held), ["m"]);
});

test("the recorded failure of a run and of its assignment are kept", () => {
  const failed = row("a", { tasks: [["t", "failed", "r1", "failed"]] });
  const { tasks } = failed.status;
  assert.equal(tasks.variant, "known");
  const [task] = tasks.items;
  assert.ok(task?.run);
  task.failureReason = "failed_after_retries";
  task.run.failureReason = "provision_failed";
  const [found] = runsOf(boardOf([failed]), true).other;
  assert.deepEqual([found?.taskFailure, found?.runFailure], ["failed_after_retries", "provision_failed"]);
});

test("checks, the code host and a free slot are different waits, apart from the runs", () => {
  const items = [
    row("c", { wait: { kind: "checks", reason: "ci_failed:build" } }),
    row("h", { wait: { kind: "code_host" } }),
    row("s", { wait: { kind: "run_slot" }, tasks: [["t", "waiting_capacity"]] }),
  ];
  const found = runsOf(boardOf(items), true);
  assert.deepEqual(
    found.automated.map(({ itemId, kind, reason }) => [itemId, kind, reason]),
    [
      ["c", "checks", "ci_failed:build"],
      ["h", "code_host", undefined],
      ["s", "run_slot", undefined],
    ],
  );
  assert.deepEqual([found.running, found.waiting, found.other, found.held], [[], [], [], []]);
});

test("a wait for resume or an unknown wait is kept, and a known stopped run isn't listed twice", () => {
  const items = [
    row("k", { wait: { kind: "resume" }, tasks: [["t", "running", "r1", "stopped"]] }),
    row("n", {
      wait: { kind: "resume" },
      tasks: [
        ["t1", "done", "r2", "completed"],
        ["t2", "done", "r3", "completed"],
      ],
    }),
    row("u", { wait: { kind: "a_new_wait", reason: "why" }, tasks: [["t", "running", "r4", "in_turn"]] }),
  ];
  const found = runsOf(boardOf(items), true);
  assert.deepEqual(
    found.held.map(({ itemId, wait }) => [itemId, wait]),
    [
      ["n", { kind: "resume" }],
      ["u", { kind: "a_new_wait", reason: "why" }],
    ],
  );
  assert.deepEqual(found.automated, []);
});

test("work that waits for somebody is listed once without a run", () => {
  const items = [
    row("paused", { status: "paused" }),
    row("type", { status: "awaiting_type" }),
    row("approval", { stage: "ship" }),
    row("asks", { tasks: [["t", "done", "r1", "completed"]] }),
    row("brief", { stage: "brief", tasks: [["t", "done", "r2", "completed"]] }),
    row("step", {
      tasks: [
        ["t1", "waiting_human_step"],
        ["t2", "waiting_human_step"],
      ],
    }),
  ];
  const board = boardOf(items, {
    approvals: [openApproval({ itemId: "approval" })],
    questions: [{ itemId: "asks" } as NonNullable<Board["questions"]>[number]],
  });
  const { waiting, held } = runsOf(board, true);
  assert.deepEqual(
    [places(waiting), places(held)],
    [
      ["type", "approval", "asks", "brief"],
      ["paused", "step"],
    ],
  );
});

// Why: work is read before its questions, so a run can still count as at work when its question is known.
test("a question stands among the waits also while its run is still reported at work", () => {
  const board = boardOf([row("a", { stage: "plan", tasks: [["t", "running", "r1", "in_turn"]] })], {
    questions: [{ itemId: "a" } as NonNullable<Board["questions"]>[number]],
  });
  const { running, waiting, held } = runsOf(board, true);
  assert.deepEqual([runIds(running), places(waiting), held], [["r1"], ["a"], []]);
});

test("a merged or ended item supplies no current wait", () => {
  const wait = { kind: "checks" };
  const stopped: readonly Task[] = [["t", "running", "r-merged", "stopped"]];
  const items = [
    row("merged", { wait, merged: true, tasks: stopped }),
    ...["stopping", "delivered", "closed", "failed", "cancelled"].map((status) =>
      row(status, { status, wait: { kind: "resume" }, tasks: [["t", "running", `r-${status}`, "in_turn"]] }),
    ),
  ];
  const found = runsOf(boardOf(items, { approvals: [openApproval({ itemId: "merged" })] }), true);
  assert.deepEqual([found.running, found.waiting, found.automated, found.held], [[], [], [], []]);
  assert.equal(found.other.length, items.length);
});

test("the answer says when the list can be incomplete and keeps what it knows", () => {
  const known = row("a", { tasks: [["t", "running", "r1", "in_turn"]] });
  const whole = runsOf(boardOf([known]), true);
  assert.deepEqual([whole.fresh, whole.complete, whole.unlisted], [true, true, []]);

  const ended = row("e", { status: "closed", tasks: "unknown" });
  assert.equal(runsOf(boardOf([known, ended], { older: true }), true).complete, true);

  const { admission: _, ...uncovered } = boardOf([known]);
  const elsewhere = boardOf([known], {
    admission: { mode: "auto", maxOpen: 9, draining: false, activeItemIds: ["gone" as never] },
  });
  for (const [board, fresh, unlisted] of [
    [boardOf([known]), false, []],
    [uncovered, true, []],
    [elsewhere, true, []],
    [boardOf([known, row("u", { tasks: "unknown" })]), true, ["u"]],
    [boardOf([known, row("o", { omitted: 1 })]), true, ["o"]],
    [boardOf([known, row("s", { status: "unknown" })]), true, []],
  ] as const) {
    const found = runsOf(board, fresh);
    assert.deepEqual([found.fresh, found.complete, found.unlisted], [fresh, false, unlisted]);
    assert.deepEqual(runIds(found.running), ["r1"]);
  }
});

// Why: a newer factory may have work this board cannot recognise.
test("an unfamiliar item state leaves the agent count open", () => {
  const future = row("future", { status: "new_state" });
  assert.equal(runsOf(boardOf([future]), true).complete, false);
});
