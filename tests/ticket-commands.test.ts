import assert from "node:assert/strict";
import { test } from "node:test";
import { type Board, createBoardController, scenarioSource } from "../src/page/client.ts";
import type { BoardSnapshot } from "../src/page/controller.ts";
import { offered, ticketCommands } from "../src/page/next/shell/ticket-commands.ts";
import { destinations, resolve } from "../src/page/next/shell/tickets.ts";
import { actionKey } from "../src/page/presses.ts";
import { BASE_NOW, itemRow, openApproval, sampleBoard, sampleQueue } from "./examples.ts";

const running = itemRow("work", "TICKET-12", "Fix the export", "running", { phase: "in_turn" });
const board: Board = { ...sampleBoard({ approvals: [] }), operations: ["StopWork"], items: [running] };
function snapshot(overrides: Partial<Board> = {}): BoardSnapshot {
  return {
    ...createBoardController(scenarioSource({ initial: { board } })).getSnapshot(),
    now: BASE_NOW,
    connection: { state: "shown", board: { ...board, ...overrides } },
  };
}

const work = { key: "TICKET-12", itemId: "work" };
const told = { state: "read", talk: { writer: { runId: "writer", revision: "2" }, remarks: [] } } as const;

test("the palette resolves a ticket, then its actions, then places", () => {
  const key = (n: number, prefix = "TICKET") => `${prefix}-${n}`;
  const prior = itemRow("prior", work.key, running.ticket.title, "failed", { minutesAgo: 90 });
  const longer = itemRow("longer", key(123), "Start export 12 stop", "running");
  const shared = ["ONE", "TWO"].map((prefix) => itemRow(prefix, key(7, prefix), undefined, "closed"));
  const done = itemRow("done", key(8), "Update docs", "closed");
  const build = itemRow("build", key(6), "Build", "running", { phase: "in_turn" });
  const retry = itemRow("build-retry", build.ticket.key, "Build", "running", { phase: "in_turn" });
  const { tasks } = build.status;
  assert.ok(tasks.variant === "known" && retry.status.tasks.variant === "known");
  const both = {
    ...build,
    status: { ...build.status, tasks: { ...tasks, items: [...tasks.items, ...retry.status.tasks.items] } },
    progress: {
      ...build.progress,
      pullRequest: {
        variant: "known",
        repository: "owner/repo",
        number: 1,
        url: "https://example.org/pull/1",
      } as const,
    },
  };
  const data: Board = {
    ...board,
    items: [running, prior, longer, ...shared, done, both],
    approvals: [openApproval({ itemId: "longer" })],
    admission: { mode: "manual", activeItemIds: [], maxOpen: 6, draining: false },
  };
  const sample = sampleQueue();
  const ready = sample.answer?.list.tickets[0];
  assert.ok(sample.answer && ready);
  const tracker = { ...ready, key: key(9, "STOP"), title: "Ready" };
  const queue = { ...sample, answer: { ...sample.answer, list: { ...sample.answer.list, tickets: [tracker] } } };
  const state = { ...snapshot(data), queue: { queue, readAt: BASE_NOW, failed: false, refreshing: false } };
  const tickets = destinations(data, queue);
  const docs = "Docs · Stopped";
  const places = [
    ...["agent", "ticket-12", docs, "Docs-site"].map((label) => ({ label, group: "Projects" })),
    ...["Overview", "Inbox", "Board", "Agents", "Analytics", "System", "Settings"].map((label) => ({
      label,
      group: "Pages",
    })),
    { label: "Keyboard shortcuts", group: "Help" },
  ];
  const current = "TICKET-12 · Fix the export";
  const openBuild = `Open ${build.ticket.key} · Build`;
  const old = `${current} · prior`;
  const open = `Open ${current}`;
  const title = `${longer.ticket.key} · Start export 12 stop`;
  const update = `${done.ticket.key} · Update docs`;
  const readyLabel = `${tracker.key} · Ready`;
  const seven = shared.map((t) => t.ticket.key);
  const stop = "Stop agent…";
  const takeover = "Take over…";
  const tell = "Tell the agent…";
  const review = "Review the change…";
  const pull = "Open pull request";
  const runs = ["Stop agent · run-build…", "Stop agent · run-build-retry…"];
  const none = undefined;
  // Why: keys, titles, run names and projects can all contain the very words that name actions.
  const cases: [string, string | undefined, string[], string | undefined][] = [
    ["12", none, [open, takeover, stop], open],
    ["take over 12", none, [takeover], none],
    ["ticket-12", none, [open, takeover, stop], open],
    ["ticket 12", none, [open, old, title, "ticket-12"], open],
    ["12 stop", none, [stop], stop],
    ["12 sto", none, [stop], stop],
    ["12 s", none, [stop], stop],
    ["12 s", "work", [tell, stop], none],
    ["stop 12", none, [stop], stop],
    ["12 stop agent", none, [stop], stop],
    ["HA TICKET-12 AG", none, [stop], stop],
    ["12 agent", none, [open], open],
    ["12 export", none, [open, old, title], open],
    ["12 can", none, ["Cancel run…"], "Cancel run…"],
    ["12 ca", none, [open], open],
    ["12 run-build", none, [open], open],
    ["12 open", none, [open], open],
    ["12 start", none, [title], title],
    ["7", none, seven, seven[0]],
    ["7 stop", "work", seven, seven[0]],
    ["9 start", none, ["Start…"], "Start…"],
    ["9 stop", "work", [`Open ${readyLabel}`], `Open ${readyLabel}`],
    ["stop", none, [stop, ...runs], none],
    ["stop", "work", [stop, ...runs], none],
    ["stop EXPORT", none, [stop], stop],
    ["stop fix exp", none, [stop], stop],
    ["stop TICKET-12 export", none, [stop], stop],
    ["sto", none, [title, readyLabel, docs], title],
    ["sto", "work", [title, readyLabel, docs], title],
    ["agent", none, ["agent", "Agents"], "agent"],
    ["agent", "work", ["agent", "Agents"], "agent"],
    ["agents", none, ["Agents"], "Agents"],
    ["agents", "work", ["Agents"], "Agents"],
    ["help", none, ["Keyboard shortcuts"], "Keyboard shortcuts"],
    ["se", none, ["Settings"], "Settings"],
    ["se", "longer", ["Settings"], "Settings"],
    ["docs", none, [docs, update, "Docs-site"], docs],
    ["doc", none, [update, docs, "Docs-site"], update],
    ["stop docs", "work", [], none],
    ["export", none, [current, old, title], current],
    ["nothing here", none, [], none],
    ["8 stop", "work", [`Open ${update}`], `Open ${update}`],
    ["6 stop", none, runs, none],
    ["stop", "build", [stop, ...runs], none],
    ["6 stop run-build", none, [openBuild], openBuild],
    ["6 open pr", none, [pull], pull],
    ["6 open", none, [openBuild], openBuild],
    ["123 send back", none, [review], review],
    ["123 approve", none, [review], review],
    ["tell the agent", "work", [tell], tell],
    ["cancel run", "work", ["Cancel run…", "Cancel run…"], none],
    ["start ready", none, ["Start…"], "Start…"],
    ["open pull request build", none, [pull], pull],
    ["", "build", [takeover, ...runs, pull], pull],
    ["", "done", [], none],
  ];
  for (const [query, itemId, labels, picked] of cases) {
    const view = itemId ? { ...state, itemId, told: itemId === "work" ? told : state.told } : state;
    const { rows, first } = resolve(
      tickets,
      (ticket) => ticketCommands(view, ticket, false),
      places,
      itemId ? tickets.find((t) => t.itemId === itemId) : undefined,
      query,
    );
    assert.deepEqual(
      [rows.map((r) => r.label), rows[first]?.label],
      [labels, picked],
      JSON.stringify({ query, itemId }),
    );
  }
});

// Why: a run that is already stopping has no available stop command.
test("a command with no eligible ticket explains the empty list", () => {
  const state = snapshot();
  const action = ticketCommands(state, work, false).find((c) => c.action.kind === "stop")?.action;
  assert.ok(action?.kind === "stop");
  const pending = {
    ...state,
    sent: {
      [actionKey(action)]: {
        action,
        about: "work",
        commandId: "press",
        again: false,
        doubt: false,
        outcome: "sending",
      },
    },
  } satisfies BoardSnapshot;
  const { rows, first, message } = resolve(
    destinations(board),
    (ticket) => ticketCommands(pending, ticket, false),
    [],
    undefined,
    "stop",
  );
  assert.deepEqual(rows, []);
  assert.equal(first, -1);
  assert.equal(message, "No tickets match this command right now.");
});

// Why: a takeover covers the ticket even when a later attempt failed.
test("a ticket number opens the taken-over attempt", () => {
  const taken = itemRow("taken", work.key, "Fix the export", "taken_over", { minutesAgo: 60 });
  const failed = itemRow("failed", work.key, "Fix the export", "failed");
  const { ticket } = resolve(destinations({ ...board, items: [failed, taken] }), () => [], [], undefined, "12");
  assert.equal(ticket?.itemId, "taken");
});

test("only the open ticket can restart a cancelled or settled attempt absent from the queue", () => {
  const queue = { queue: sampleQueue(), readAt: BASE_NOW, failed: false, refreshing: false };
  for (const status of ["cancelled", "failed"] as const) {
    const state = { ...snapshot({ items: [itemRow("work", "TICKET-12", "Fix the export", status)] }), queue };
    for (const onBoard of [true, false]) {
      assert.ok(!ticketCommands(state, work, onBoard).some(({ action }) => action.kind === "start"));
      assert.equal(
        ticketCommands({ ...state, itemId: "work" }, work, onBoard).some(({ action }) => action.kind === "start"),
        true,
      );
    }
  }
});

test("multiple approvals offer one review row", () => {
  const state = snapshot({ items: [], approvals: [openApproval(), openApproval({ approvalId: "another" })] });
  const commands = ticketCommands(state, { key: work.key, itemId: "item-2" }, false);
  assert.equal(commands.length, 1);
  const review = commands[0];
  assert.ok(review && review.label === "Review the change…");
});

// Why: words for the agent beside its open question look like the answer and aren't.
test("the palette offers no instruction while the agent waits for an answer", () => {
  const question = {
    itemId: "work",
    id: "question-1",
    pipelineId: "pipeline-1",
    runId: "writer",
    revision: "1",
    sequence: 1,
    text: "Which table?",
    options: ["The old one", "The new one"],
    openedAt: board.asOf,
    waitUntil: board.asOf,
  };
  const labels = (questions: Board["questions"]) =>
    ticketCommands({ ...snapshot({ questions: questions ?? [] }), itemId: "work", told }, work, false).map(
      (r) => r.label,
    );
  assert.ok(labels([{ ...question, itemId: "other" }]).includes("Tell the agent…"));
  assert.ok(!labels([question]).includes("Tell the agent…"));
});

// Why: a conversation belongs to one open ticket, and a waiting approval replaces cancellation.
test("commands follow the request, writer, project operations and pending stop", () => {
  const state = snapshot({ approvals: [openApproval({ itemId: "work" })] });
  const rows = ticketCommands({ ...state, itemId: "work", told }, work, false);
  assert.deepEqual(
    rows.map((r) => r.label),
    ["Review the change…", "Take over…", "Tell the agent…", "Stop agent…"],
  );
  assert.deepEqual(
    ticketCommands({ ...snapshot({ operations: [] }), told }, work, false).map((r) => r.label),
    ["Take over…", "Cancel run…"],
  );
  const action = rows.at(-1)?.action;
  assert.ok(action?.kind === "stop");
  const sent = {
    [actionKey(action)]: { action, about: "work", commandId: "press", again: false, doubt: false, outcome: "sending" },
  } as const;
  const stopping = ticketCommands({ ...state, sent }, work, false);
  assert.equal(stopping.at(-1)?.label, "Stopping…");
  assert.ok(!offered(stopping, action));
  assert.ok(!offered(ticketCommands({ ...state, now: BASE_NOW + 60000 }, work, false), action));
});

// Why: the same words after a refresh can refer to a different revision.
test("a replacement cancel action can't stand in for the one shown", () => {
  const cancel = ticketCommands(snapshot(), work, false).find((c) => c.action.kind === "cancel");
  assert.ok(cancel);
  const updated = itemRow("work", "TICKET-12", "Fix the export", "running", { phase: "in_turn", revision: "2" });
  const current = ticketCommands(snapshot({ items: [updated] }), work, false);
  assert.ok(current.some((c) => c.label === cancel.label));
  assert.ok(!offered(current, cancel.action));
});
