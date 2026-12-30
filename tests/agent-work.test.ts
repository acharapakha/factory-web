import assert from "node:assert/strict";
import { createBoardController } from "../src/page/controller.ts";
import { lanesOf } from "../src/page/lanes.ts";
import { resultsOf } from "../src/page/next/board/model.ts";
import { graphOf } from "../src/page/next/graph/model.ts";
import { scenarioSource } from "../src/page/scenario-source.ts";
import { agentBadge, itemOf } from "../src/page/view.ts";
import { agentSignal, type Board } from "../src/reads.ts";
import { BASE_NOW, fakeClock, itemRow, sampleActivity, sampleBoard, sampleQueue } from "./examples.ts";

// Keep these tests runnable by the board's Node suite as well as Bun.
const runner = "Bun" in globalThis ? "bun:test" : "node:test";
const { describe, it, afterEach }: typeof import("node:test") = await import(runner);

const ticket = "TICKET-12";
const at = (offset: number) => new Date(BASE_NOW + offset * 60_000).toISOString();
const working = itemRow("active", ticket, "Check the change", "running", { stageId: "implement", phase: "in_turn" });
const other = itemRow("second", "TICKET-13", undefined, "running", { stageId: "implement", phase: "in_turn" });
const waiting = itemRow("waiting", "TICKET-14", "Wait for checks", "running", { stageId: "ship" });
const report = { activity: "verifying board behavior", percent: 65, minutes: 9, at: at(0) };
const queue = { failed: false, refreshing: false };

function boardWith(...items: Board["items"]): Board {
  return { ...sampleBoard({ approvals: [] }), items };
}

describe("Agent work on the board and ticket", () => {
  let controller: ReturnType<typeof createBoardController> | undefined;
  afterEach(() => {
    controller?.stop();
    controller = undefined;
  });

  it("shows each current run's own report on the card and the ticket", () => {
    const { tasks } = working.status;
    const second = other.status.tasks;
    assert.ok(tasks.variant === "known" && second.variant === "known");
    const board: Board = {
      ...boardWith({
        ...working,
        status: { ...working.status, tasks: { ...tasks, items: [...tasks.items, ...second.items] } },
      }),
      agentSignals: [
        { runId: "run-active", report, silent: true },
        { runId: "run-second", report: { ...report, activity: "reading code", percent: 30 } },
      ],
    };
    const [row] = lanesOf(board, queue, BASE_NOW, true).rows;
    const work = itemOf(board, "active", BASE_NOW, true).card?.agentWork;
    assert.equal(work?.state, "working");
    assert.match(work.agents[0]?.quiet ?? "", /last report just now/);
    assert.deepEqual(
      work?.agents.map((agent) => agent.report),
      board.agentSignals?.map((signal) => signal.report),
    );
    assert.deepEqual(row?.card?.agentWork, work);
  });

  it("marks stale activity even with a recent report, and keeps the last words", () => {
    const board: Board = {
      ...boardWith(working),
      agentSignals: [{ runId: "run-active", silent: true, lastActiveAt: at(-3), report }],
    };
    const card = itemOf(board, "active", BASE_NOW).card;
    assert.equal(card?.agentWork?.state, "quiet");
    assert.equal(agentBadge(card), "Gone quiet");
    assert.match(card.agentWork.agents[0]?.quiet ?? "", /3 min ago/);
    assert.deepEqual(card.agentWork.agents[0]?.report, report);
    assert.doesNotMatch(card.says, /working/i);
    assert.ok(card.path?.parts.every((part) => !/is working/i.test(part.says)));
  });

  it("moves a ticket ahead of working tickets at ten minutes without a report", () => {
    const board: Board = {
      ...boardWith(working, other),
      agentSignals: [{ runId: "run-second", report: { ...report, at: at(-10) }, lastActiveAt: at(0) }],
    };
    assert.equal(itemOf(board, "second", BASE_NOW - 1).card?.agentWork?.state, "working");
    const { pages } = resultsOf(lanesOf(board, queue, BASE_NOW, true), {});
    assert.deepEqual(
      graphOf(pages.progress.rows, undefined).nodes.map(({ state }) => state),
      ["unknown", "working"],
    );
    for (const { rows } of [pages.list, pages.progress]) {
      const [first] = rows;
      assert.equal(first?.group, "waiting");
      assert.equal(first.card?.agentWork?.state, "quiet");
      assert.equal(agentBadge(first.card), "Gone quiet");
      assert.match(first.card.agentWork.agents[0]?.quiet ?? "", /no report for 10 min/);
      assert.doesNotMatch(first.card.says, /working/i);
    }
  });

  it("marks only started tracker tickets without an attempt and keeps attention first", () => {
    const tracker = sampleQueue();
    assert.ok(tracker.answer);
    const { tickets } = tracker.answer.list;
    const blocked = tickets[1];
    assert.ok(blocked);
    tickets.push({ ...blocked, key: ticket, state: "started", dependsOn: [{ key: "missing", state: "cancelled" }] });
    const board = boardWith(...sampleBoard().items.slice(0, 1), itemRow("paused", "TICKET-15", "Paused", "paused"));
    const all = lanesOf(board, { ...queue, queue: tracker, readAt: BASE_NOW }, BASE_NOW, true);
    assert.deepEqual(
      resultsOf(all, {}).pages.list.rows.map(({ group, agentWork }) => [group, agentWork?.state]),
      [
        ["needs_you", "idle"],
        ["started_problem", "idle"],
        ["working", "working"],
        ["ready", undefined],
        ["blocked", undefined],
      ],
    );
  });

  it("uses observed activity without a report and explains a recorded retry without an agent", () => {
    const board: Board = {
      ...boardWith(working, {
        ...waiting,
        status: { ...waiting.status, tasks: { variant: "known", items: [], omitted: 0 } },
        reason: { ...waiting.reason, endReason: `round_retry:${Date.parse(at(4))}:review_objected` },
      }),
      agentSignals: [{ runId: "run-active", lastActiveAt: at(-2) }],
    };
    const active = itemOf(board, "active", BASE_NOW, true).card?.agentWork;
    assert.equal(active?.state, "working");
    assert.equal(active.agents[0]?.activeAge, "2 min ago");
    const idle = itemOf(board, "waiting", BASE_NOW, true).card?.agentWork;
    assert.equal(idle?.state, "idle");
    assert.match(idle?.reason ?? "", /review/i);
    assert.equal(idle?.retryAt, at(4));
    assert.equal(itemOf(board, "waiting", BASE_NOW, false).card?.agentWork?.state, "unknown");
  });

  it("puts a ticket with no working agent before active work and labels it waiting", () => {
    const board = boardWith(working, {
      ...waiting,
      status: { ...waiting.status, tasks: { variant: "known", items: [], omitted: 0 } },
    });
    const { pages } = resultsOf(lanesOf(board, queue, BASE_NOW, true), {});
    for (const { rows } of [pages.list, pages.progress]) {
      assert.deepEqual(
        rows.map(({ itemId, group }) => [itemId, group]),
        [
          ["waiting", "waiting"],
          ["active", "working"],
        ],
      );
    }
  });

  it("only takes a complete progress line from the current run and turn", () => {
    const activity = sampleActivity([]);
    const output = {
      runId: activity.runId,
      turn: activity.turn,
      state: "text" as const,
      messages: [
        { sequence: 1, at: at(0), text: "Progress: verifying board behavior | 65% | 9 min", cut: false },
        { sequence: 2, at: at(0), text: "Progress: reading code | 80% | 0 min", cut: true },
      ],
    };
    assert.deepEqual(agentSignal(activity, output)?.report, report);
    assert.equal(agentSignal(activity, { ...output, turn: 2 })?.report, undefined);
    assert.equal(agentSignal(activity, { ...output, state: "withheld" })?.report, undefined);
    assert.equal(agentSignal({ ...activity, phase: "completed" }, output), undefined);
  });

  it("ages reports on the existing clock and replaces them on the next board poll", async () => {
    const clock = fakeClock();
    const board: Board = {
      ...boardWith(working),
      agentSignals: [{ runId: "run-active", report: { ...report, at: at(-0.95) } }],
    };
    const source = scenarioSource({ initial: { board } });
    const page = createBoardController(source, clock);
    controller = page;
    page.start();
    const current = () => {
      const { connection, now } = page.getSnapshot();
      assert.equal(connection.state, "shown");
      const work = itemOf(connection.board, "active", now, true).card?.agentWork;
      assert.equal(work?.state, "working");
      return work.agents[0]?.reportAge;
    };
    await clock.tick(0);
    assert.equal(current(), "just now");
    await clock.tick(5_000);
    assert.equal(current(), "1 min ago");
    source.update({ board: { ...board, asOf: at(0.1), agentSignals: [{ runId: "run-active", report }] } }, false);
    await clock.tick(5_000);
    assert.equal(current(), "just now");
  });
});
