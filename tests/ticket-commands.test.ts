import assert from "node:assert/strict";
import { test } from "node:test";
import { type Board, createBoardController, scenarioSource } from "../src/page/client.ts";
import { approvalKey, type BoardSnapshot } from "../src/page/controller.ts";
import { offered, ticketCommands } from "../src/page/next/shell/ticket-commands.ts";
import { destinations, findTickets, firstChoice, matchesCommand, wordsOf } from "../src/page/next/shell/tickets.ts";
import { actionKey } from "../src/page/presses.ts";
import {
  BASE_NOW,
  DIGEST_B,
  itemRow,
  openApproval,
  sampleApprovalDetail,
  sampleBoard,
  sampleQueue,
} from "./examples.ts";

const running = itemRow("work", "TICKET-12", "Fix the export", "running", { phase: "in_turn" });
const board: Board = { ...sampleBoard({ approvals: [] }), operations: ["StopWork"], items: [running] };
function snapshot(overrides: Partial<Board> = {}): BoardSnapshot {
  return {
    ...createBoardController(scenarioSource({ initial: { board } })).getSnapshot(),
    now: BASE_NOW,
    connection: { state: "shown", board: { ...board, ...overrides } },
  };
}

// Why: a number can identify a ticket without identifying a unique attempt or even a unique key.
test("whole keys and numbers name the latest attempt, ambiguous numbers only list tickets", () => {
  const older = itemRow("prior", "TICKET-12", "Previous title", "failed", { minutesAgo: 90 });
  const links = destinations({ ...board, items: [older, running] });
  for (const query of ["HA 12 ag", "ticket-12 ag ha"]) {
    const { named, terms } = findTickets(links, wordsOf(query));
    assert.equal(named?.itemId, "work");
    const commands = ticketCommands(snapshot(), "work", false);
    assert.deepEqual(
      commands.filter((row) => matchesCommand(terms, row)).map((r) => r.label),
      ["Stop agent…"],
    );
  }
  assert.equal(findTickets(links, ["2"]).named, undefined);
  assert.equal(findTickets(links, wordsOf("EXP fi")).others[0]?.itemId, "work");
  const shared = findTickets([...links, { key: "12", label: "12", hash: "#board" }], ["12", "stop"]);
  assert.equal(shared.named, undefined);
  assert.equal(shared.others.length, 2);
});

// Why: a takeover covers the ticket even when a later attempt failed.
test("a ticket number opens the taken-over attempt", () => {
  const taken = itemRow("taken", "TICKET-12", "Fix the export", "taken_over", { minutesAgo: 60 });
  const failed = itemRow("failed", "TICKET-12", "Fix the export", "failed");
  const links = destinations({ ...board, items: [failed, taken] });
  assert.equal(findTickets(links, ["12"]).itemId, "taken");
});

// Why: an accidental Enter must never interrupt a run, and a short prefix must not even expose Cancel.
test("only deliberate words select Stop or reveal Cancel", () => {
  const commands = ticketCommands(snapshot(), "work", false);
  assert.deepEqual(
    commands.map((r) => r.label),
    ["Stop agent…", "Cancel run…"],
  );
  assert.equal(firstChoice(commands, false), -1);
  assert.equal(firstChoice(commands, true), 0);
  const stopping = { action: { kind: "stop", itemId: "work", runId: "other" }, disabled: true } as const;
  assert.equal(firstChoice([stopping, ...commands], true), 1);
  for (const word of ["", "ca", "run", "cancelled"])
    assert.ok(!commands.some((c) => c.action.kind === "cancel" && matchesCommand(wordsOf(word), c)));
  assert.deepEqual(
    commands.filter((c) => matchesCommand(["run", "can"], c)).map((c) => c.label),
    ["Cancel run…"],
  );
  const pullRequest = {
    variant: "known",
    repository: "owner/repo",
    number: 1,
    url: "https://example.org/pull/1",
  } as const;
  const withLink = ticketCommands(
    snapshot({ items: [{ ...running, progress: { ...running.progress, pullRequest } }] }),
    "work",
    false,
  );
  assert.equal(withLink[firstChoice(withLink, false)]?.label, "Open pull request");
});

test("only the open ticket can restart a cancelled or settled attempt absent from the queue", () => {
  const queue = { queue: sampleQueue(), readAt: BASE_NOW, failed: false, refreshing: false };
  for (const status of ["cancelled", "failed"] as const) {
    const state = { ...snapshot({ items: [itemRow("work", "TICKET-12", "Fix the export", status)] }), queue };
    for (const onBoard of [true, false]) {
      assert.deepEqual(ticketCommands(state, "work", onBoard), []);
      assert.equal(ticketCommands({ ...state, itemId: "work" }, "work", onBoard)[0]?.action.kind, "start");
    }
  }
});

// Why: the Changes tab can still name a request that just left the board.
test("a missing second request never offers decisions on the first", () => {
  const state = snapshot({ items: [], approvals: [openApproval()] });
  assert.equal(ticketCommands(state, "item-2", false).length, 2);
  assert.deepEqual(ticketCommands(state, "item-2", false, 2), []);
});

// Why: the board can rule out a decision before the page reads the change, or the change itself can prevent it.
test("approval commands respect both the board and the verified change", () => {
  const state = snapshot({ items: [], approvals: [openApproval({ decidable: false })] });
  assert.ok(ticketCommands(state, "item-2", false).every((c) => c.disabled));
  const { change } = sampleApprovalDetail();
  assert.equal(change.state, "shown");
  const detail = sampleApprovalDetail({ change: { ...change, binaryFiles: 1 } });
  const approvals = { [approvalKey(detail.approvalId, detail.scopeDigest)]: { state: "read", detail } } as const;
  const read = { ...snapshot({ items: [], approvals: [openApproval()] }), approvals };
  assert.ok(ticketCommands(read, "item-2", false).every((c) => c.disabled));
});

test("approval commands follow freshness, a pending decision and the exact request's returns", () => {
  const detail = sampleApprovalDetail({ returns: { state: "used_up", used: 1 } });
  const { approvalId, scopeDigest: digest } = detail;
  const approvals = { [approvalKey(approvalId, digest)]: { state: "read", detail } } as const;
  const state = snapshot({ items: [], approvals: [openApproval()] });
  const choices = (changes: Partial<BoardSnapshot>) =>
    ticketCommands({ ...state, ...changes }, "item-2", false).map((c) => c.disabled);
  assert.deepEqual(choices({}), [false, false]);
  // Why: the ticket hides both decisions if reading the request fails.
  assert.deepEqual(choices({ approvals: { [approvalKey(approvalId, digest)]: { state: "loading" } } }), [false, false]);
  assert.deepEqual(choices({ approvals: { [approvalKey(approvalId, digest)]: { state: "unreadable" } } }), [
    true,
    true,
  ]);
  assert.deepEqual(choices({ now: BASE_NOW + 60000 }), [true, true]);
  const action = { kind: "approve", approvalId, digest } as const;
  const press = {
    action,
    about: "item-2",
    commandId: "press",
    again: false,
    doubt: false,
    outcome: "sending",
  } as const;
  assert.deepEqual(choices({ sent: { [actionKey(action)]: press } }), [true, true]);
  assert.deepEqual(choices({ approvals }), [false]);
  const updated = snapshot({ items: [], approvals: [openApproval({ scopeDigest: DIGEST_B })] });
  assert.deepEqual(choices({ ...updated, approvals }), [false, false]);
});

// Why: a conversation belongs to one open ticket, and a waiting approval replaces cancellation.
test("commands follow the request, writer, project operations and pending stop", () => {
  const state = snapshot({ approvals: [openApproval({ itemId: "work" })] });
  const told = { state: "read", talk: { writer: { runId: "writer", revision: "2" }, remarks: [] } } as const;
  const rows = ticketCommands({ ...state, itemId: "work", told }, "work", false);
  assert.deepEqual(
    rows.map((r) => r.label),
    ["Review and approve…", "Send back…", "Tell the agent…", "Stop agent…"],
  );
  assert.deepEqual(
    ticketCommands({ ...snapshot({ operations: [] }), told }, "work", false).map((r) => r.label),
    ["Cancel run…"],
  );
  const action = rows.at(-1)?.action;
  assert.ok(action?.kind === "stop");
  const sent = {
    [actionKey(action)]: { action, about: "work", commandId: "press", again: false, doubt: false, outcome: "sending" },
  } as const;
  const stopping = ticketCommands({ ...state, sent }, "work", false);
  assert.equal(stopping.at(-1)?.label, "Stopping…");
  assert.ok(!offered(stopping, action));
  assert.ok(!offered(ticketCommands({ ...state, now: BASE_NOW + 60000 }, "work", false), action));
});

// Why: the same words after a refresh can refer to a different revision.
test("a replacement cancel action can't stand in for the one shown", () => {
  const cancel = ticketCommands(snapshot(), "work", false).find((c) => c.action.kind === "cancel");
  assert.ok(cancel);
  const updated = itemRow("work", "TICKET-12", "Fix the export", "running", { phase: "in_turn", revision: "2" });
  const current = ticketCommands(snapshot({ items: [updated] }), "work", false);
  assert.ok(current.some((c) => c.label === cancel.label));
  assert.ok(!offered(current, cancel.action));
});
