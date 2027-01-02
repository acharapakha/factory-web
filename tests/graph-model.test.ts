import assert from "node:assert/strict";
import { test } from "node:test";
import type { Board, TicketQueue } from "../src/page/client.ts";
import { lanesOf } from "../src/page/lanes.ts";
import { focusOrder, type Graph, graphOf } from "../src/page/next/graph/model.ts";
import { BASE_NOW, itemRow, openApproval, sampleBoard, sampleQueue } from "./examples.ts";

type Ticket = NonNullable<TicketQueue["answer"]>["list"]["tickets"][number];

const ticket = (key: string, before: readonly string[] = [], extra: Partial<Ticket> = {}): Ticket => ({
  key,
  title: `Title of ${key}`,
  url: `https://linear.app/example/issue/${key}/x`,
  state: "unstarted",
  priority: "low",
  createdAt: new Date(BASE_NOW - 3_600_000).toISOString(),
  ready: before.length === 0,
  dependsOn: before.map((each) => ({ key: each, state: "open" as const })),
  ...extra,
});

/** The graph of the rows that the board makes of these items and tickets. No tickets: the tracker gave no answer. */
function graph(
  tickets: Ticket[] | undefined,
  items: Board["items"] = [],
  { readAt = BASE_NOW, approvals = [] as NonNullable<Board["approvals"]> } = {},
): Graph {
  const board = { ...sampleBoard({ approvals }), items };
  const sample = sampleQueue();
  assert.ok(sample.answer);
  const { answer, ...unanswered } = sample;
  const queue = tickets ? { ...sample, answer: { ...answer, list: { ...answer.list, tickets } } } : unanswered;
  const { rows } = lanesOf(board, { queue, readAt, failed: false, refreshing: false }, BASE_NOW, true);
  return graphOf(rows, tickets);
}

const running = (id: string, key: string) =>
  itemRow(id, key, `Title of ${key}`, "running", { stageId: "implement", phase: "in_turn" });

const states = ({ nodes }: Graph) => Object.fromEntries(nodes.map(({ key, state }) => [key, state]));
const arrows = ({ edges }: Graph) =>
  edges
    .map(({ from, to, holds, circle }) => `${from}>${to}${holds ? " holds" : ""}${circle ? " circle" : ""}`)
    .toSorted();

test("a ticket waiting for the code host keeps its wait in the graph", () => {
  const item = itemRow("work", "TICKET-12", "Work", "running", { stageId: "ship" });
  item.progress.waitsFor = { kind: "code_host" };
  item.progress.pullRequest = { variant: "unknown" };
  assert.equal(graph(undefined, [item]).nodes[0]?.state, "code_host");
});

test("between runs the graph shows a wait", () => {
  for (const stageId of ["review", "ship"]) {
    const item = itemRow("work", "TICKET-12", "Work", "running", { stageId });
    assert.equal(graph(undefined, [item]).nodes[0]?.state, "waiting");
  }
  const finishing = itemRow("work", "TICKET-12", "Work", "running", { stageId: "review", phase: "finishing" });
  assert.equal(graph(undefined, [finishing]).nodes[0]?.state, "waiting");
});

test("a chain gives one arrow for each step", () => {
  const result = graph([ticket("EX-1"), ticket("EX-2", ["EX-1"]), ticket("EX-3", ["EX-2"])]);
  assert.deepEqual(states(result), { "EX-1": "ready", "EX-2": "blocked", "EX-3": "blocked" });
  assert.deepEqual(arrows(result), ["EX-1>EX-2 holds", "EX-2>EX-3 holds"]);
  assert.equal(result.links, "known");
  for (const node of result.nodes) assert.equal(node.row?.key, node.key);
});

// Why: tracker-only rows carry the same state words and tones to the canvas as to the Board.
test("graph nodes show the state of tracker-only board rows", () => {
  const tickets = [
    ticket("EX-1"),
    ticket("EX-2", ["EX-1"]),
    ticket("EX-3", [], { state: "started", dependsOn: [{ key: "EX-1", state: "cancelled" }] }),
  ];
  const presentations = (result: Graph) =>
    Object.fromEntries(result.nodes.map(({ key, presentation }) => [key, presentation]));
  assert.deepEqual(presentations(graph(tickets)), {
    "EX-1": { word: "Ready", tone: "green" },
    "EX-2": { word: "Blocked", tone: "grey" },
    "EX-3": { word: "Outside the factory", tone: "grey" },
  });
  assert.deepEqual(presentations(graph([ticket("EX-1")], [], { readAt: BASE_NOW - 60_000 })), {
    "EX-1": { word: "Previously ready", tone: "grey" },
  });
});

test("two blockers give two arrows, and one that is named twice gives one", () => {
  const result = graph([ticket("EX-1"), ticket("EX-2"), ticket("EX-3", ["EX-1", "EX-2", "EX-1"])]);
  assert.equal(result.nodes.length, 3);
  assert.deepEqual(arrows(result), ["EX-1>EX-3 holds", "EX-2>EX-3 holds"]);
});

test("a blocker outside the rows gets a small node, with its title if it is known", () => {
  const result = graph([
    ticket("EX-2", ["EX-8", "EX-9"]),
    ticket("EX-3", ["EX-9"]),
    ticket("EX-8", [], { state: "started" }),
  ]);
  assert.deepEqual(result.nodes.slice(2), [
    { key: "EX-8", title: "Title of EX-8", state: "unknown" },
    { key: "EX-9", state: "unknown" },
  ]);
  assert.deepEqual(arrows(result), ["EX-8>EX-2 holds", "EX-9>EX-2 holds", "EX-9>EX-3 holds"]);
});

test("the arrows of a circle are marked, and those that lead into or out of it are not", () => {
  const result = graph([
    ticket("EX-1"),
    ticket("EX-2", ["EX-1", "EX-3"]),
    ticket("EX-3", ["EX-2"]),
    ticket("EX-4", ["EX-3"]),
    ticket("EX-5", ["EX-5"]),
  ]);
  assert.deepEqual(arrows(result), [
    "EX-1>EX-2 holds",
    "EX-2>EX-3 holds circle",
    "EX-3>EX-2 holds circle",
    "EX-3>EX-4 holds",
    "EX-5>EX-5 holds circle",
  ]);
});

test("a blocked ticket that is being worked on stays at work, and its arrow holds nothing up", () => {
  const result = graph([ticket("EX-1"), ticket("EX-2", ["EX-1"])], [running("item-2", "EX-2")]);
  assert.deepEqual(states(result), { "EX-1": "ready", "EX-2": "working" });
  assert.deepEqual(arrows(result), ["EX-1>EX-2"]);
});

test("a missing answer of the tracker gives nodes, no arrows and says so", () => {
  const result = graph(undefined, [running("item-1", "EX-1"), itemRow("item-2", "EX-2", "b", "failed")]);
  assert.deepEqual(states(result), { "EX-1": "working", "EX-2": "failed" });
  assert.deepEqual([result.edges, result.links], [[], "unknown"]);
});

test("a waiting ticket never looks like it is working", () => {
  const before = ["EX-9"];
  const result = graph(
    [ticket("EX-1", before), ticket("EX-2", before), ticket("EX-3", before), ticket("EX-4", before)],
    [
      itemRow("item-1", "EX-1", "a", "failed"),
      itemRow("item-2", "EX-2", "b", "paused"),
      itemRow("item-3", "EX-3", "c", "ready", { minutesAgo: 0 }),
      itemRow("item-4", "EX-4", "d", "cancelled"),
    ],
  );
  assert.deepEqual(states(result), {
    "EX-1": "blocked",
    "EX-2": "unknown",
    "EX-3": "unknown",
    "EX-4": "blocked",
    "EX-9": "unknown",
  });
});

test("an old answer and dependencies that disagree give no state that nobody knows", () => {
  const tickets = [ticket("EX-1"), ticket("EX-2", [], { ready: false })];
  assert.deepEqual(states(graph(tickets)), { "EX-1": "ready", "EX-2": "unknown" });
  assert.deepEqual(states(graph(tickets, [], { readAt: BASE_NOW - 60_000 })), { "EX-1": "unknown", "EX-2": "unknown" });
});

test("a delivered ticket is there only while an open one still names it", () => {
  const delivered = [itemRow("item-1", "EX-1", "a", "closed"), itemRow("item-2", "EX-2", "b", "closed")];
  const done = ticket("EX-3", [], { ready: true, dependsOn: [{ key: "EX-2", state: "closed" }] });
  const result = graph([ticket("EX-4", ["EX-1"]), done], delivered);
  assert.deepEqual(states(result), { "EX-4": "blocked", "EX-3": "ready", "EX-1": "delivered" });
  assert.equal(result.nodes.at(-1)?.row?.itemId, "item-1");
  assert.deepEqual(arrows(result), ["EX-1>EX-4 holds"]);
});

test("a ticket with two open items has one node for the newest attempt", () => {
  const result = graph(
    [ticket("EX-1"), ticket("EX-2", ["EX-1"])],
    [running("item-1", "EX-2"), { ...running("item-2", "EX-2"), startedAt: new Date(BASE_NOW).toISOString() }],
    { approvals: [openApproval({ itemId: "item-2" })] },
  );
  assert.deepEqual(
    result.nodes.map(({ key, state, row }) => [key, state, row?.itemId]),
    [
      ["EX-2", "owner", "item-2"],
      ["EX-1", "ready", undefined],
    ],
  );
  assert.deepEqual(arrows(result), ["EX-1>EX-2"]);
});

// Why: searching by an earlier attempt ID cannot substitute that attempt for the current card.
test("graph search shows the same current attempt as the list", () => {
  const items = [running("a", "EX-1"), { ...running("b", "EX-1"), startedAt: new Date(BASE_NOW).toISOString() }];
  const { rows } = lanesOf(
    { ...sampleBoard(), items },
    { readAt: BASE_NOW, failed: false, refreshing: false },
    BASE_NOW,
    true,
  );
  for (const [itemId, expected] of [
    ["a", []],
    ["b", ["b"]],
  ] as const) {
    const shown = rows.filter((row) => row.itemId === itemId);
    assert.deepEqual(
      graphOf(rows, undefined, shown).nodes.map((node) => node.row?.itemId),
      expected,
    );
  }
});

// Why: the Delivered filter and a search choose the cards, as in the list.
test("a delivered ticket that search or filters leave is there though nothing waits for it", () => {
  const { rows } = lanesOf(
    { ...sampleBoard(), items: [itemRow("item-1", "EX-1", "a", "closed")] },
    { readAt: BASE_NOW, failed: false, refreshing: false },
    BASE_NOW,
    true,
  );
  assert.deepEqual(states(graphOf(rows, undefined)), {});
  assert.deepEqual(states(graphOf(rows, undefined, rows)), { "EX-1": "delivered" });
});

// Why: when not all cards fit at once, the initial view starts at work needing action or currently running before backlog.
test("focusOrder puts owner decisions and active work ahead of failures, ready tickets, blocked work and deliveries", () => {
  const result = graph(
    [ticket("EX-2", ["EX-1", "EX-9"]), ticket("EX-3"), ticket("EX-4")],
    [
      itemRow("done", "EX-1", "Done", "closed"),
      itemRow("fail", "EX-4", "Failed", "failed"),
      itemRow("wait", "EX-5", "Waiting", "running", { stageId: "review" }),
      running("run", "EX-6"),
      running("ask", "EX-7"),
    ],
    { approvals: [openApproval({ itemId: "ask" })] },
  );
  assert.deepEqual(
    focusOrder(result.nodes).map(({ key }) => key),
    ["EX-7", "EX-6", "EX-5", "EX-4", "EX-3", "EX-2", "EX-1", "EX-9"],
  );
});
