import assert from "node:assert/strict";
import { createBoardController } from "../src/page/controller.ts";
import { lanesOf } from "../src/page/lanes.ts";
import { resultsOf } from "../src/page/next/board/model.ts";
import { graphOf } from "../src/page/next/graph/model.ts";
import { withLiveSignals } from "../src/page/run-state.ts";
import { scenarioSource } from "../src/page/scenario-source.ts";
import { itemOf } from "../src/page/view.ts";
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
    const olderReport = { ...report, at: at(-6) };
    const board: Board = {
      ...boardWith({
        ...working,
        status: { ...working.status, tasks: { ...tasks, items: [...tasks.items, ...second.items] } },
      }),
      agentSignals: [
        { runId: "run-active", report: olderReport, silent: true },
        { runId: "run-second", report: { ...report, activity: "reading code", percent: 30 } },
      ],
    };
    const [row] = lanesOf(board, queue, BASE_NOW, true).rows;
    const work = itemOf(board, "active", BASE_NOW, true).card?.agentWork;
    assert.equal(work?.state, "working");
    assert.match(work.agents[0]?.quiet ?? "", /last report 6 min ago/);
    assert.deepEqual(
      work?.agents.map((agent) => agent.report),
      board.agentSignals?.map((signal) => signal.report),
    );
    assert.deepEqual(row?.card?.agentWork, work);
  });

  it("never marks an agent with a recent sign of life as waiting or silent, even with an older report or stale heartbeat", () => {
    for (const signal of [
      { runId: "run-active", silent: true as const, lastActiveAt: at(-3), report },
      { runId: "run-active", lastActiveAt: at(0), report: { ...report, at: at(-12) } },
      { runId: "run-active", silent: true as const, lastActiveAt: at(-8), report: { ...report, at: at(-1) } },
    ]) {
      const board: Board = { ...boardWith(working), agentSignals: [signal] };
      const card = itemOf(board, "active", BASE_NOW).card;
      const [row] = lanesOf(board, queue, BASE_NOW, true).rows;
      assert.equal(card?.agentWork?.state, "working");
      assert.equal(card?.state, "working");
      assert.equal(card?.presentation.word, "Working");
      assert.equal(row?.group, "working");
    }
  });

  it("marks stale activity without a sign of life in the last five minutes as silent and moves it ahead of working tickets", () => {
    const staleReport = { ...report, at: at(-10) };
    const board: Board = {
      ...boardWith(working, other),
      agentSignals: [{ runId: "run-second", silent: true, report: staleReport, lastActiveAt: at(-6) }],
    };
    assert.equal(itemOf(board, "second", BASE_NOW - 60_001).card?.agentWork?.state, "working");
    const { pages } = resultsOf(lanesOf(board, queue, BASE_NOW, true), {});
    assert.deepEqual(
      graphOf(pages.progress.rows, undefined).nodes.map(({ state }) => state),
      ["unknown", "working"],
    );
    for (const { rows } of [pages.list, pages.progress]) {
      const [first] = rows;
      assert.equal(first?.group, "waiting");
      assert.equal(first.card?.agentWork?.state, "quiet");
      assert.equal(first.card.presentation.word, "Silent");
      assert.match(first.card.agentWork.agents[0]?.quiet ?? "", /6 min ago/);
      assert.deepEqual(first.card.agentWork.agents[0]?.report, staleReport);
      assert.doesNotMatch(first.card.says, /working/i);
      assert.ok(first.card.path?.parts.every((part) => !/is working/i.test(part.says)));
    }
  });

  it("marks only started tracker tickets without an attempt and keeps attention and progress ahead of the queue", () => {
    const tracker = sampleQueue();
    assert.ok(tracker.answer);
    const { tickets } = tracker.answer.list;
    const blocked = tickets[1];
    assert.ok(blocked);
    tickets.push({ ...blocked, key: ticket, state: "started", dependsOn: [{ key: "missing", state: "cancelled" }] });
    const board = boardWith(...sampleBoard().items.slice(0, 1), itemRow("asks", "asks", "Work", "awaiting_type"));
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

  it("only takes a complete progress line from the current run and turn, while any live message counts as a sign of life", () => {
    const activity = sampleActivity([], {
      startedAt: at(-8),
      asOf: at(0),
      freshness: "stale",
    });
    const output = {
      runId: activity.runId,
      turn: activity.turn,
      state: "text" as const,
      messages: [
        { sequence: 1, at: at(-7), text: "Progress: verifying board behavior | 65% | 9 min", cut: false },
        { sequence: 2, at: at(-1), text: "Progress: reading code | 80% | 0 min", cut: true },
      ],
    };
    const signal = agentSignal(activity, output);
    assert.deepEqual(signal?.report, { ...report, at: at(-7) });
    assert.equal(signal?.lastActiveAt, at(-1));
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

  it("overlays newer live activity across views without inventing signals or applying older reads", () => {
    const staleBoard: Board = {
      ...boardWith(working),
      asOf: at(0),
      agentSignals: [{ runId: "run-active", silent: true, lastActiveAt: at(-6) }],
    };
    assert.equal(itemOf(staleBoard, "active", BASE_NOW).card?.presentation.word, "Silent");
    const freshLive = new Map([
      [
        "run-active",
        {
          state: "read" as const,
          old: false,
          activity: sampleActivity([["edit_file", 1, 5]], {
            runId: "run-active" as ReturnType<typeof sampleActivity>["runId"],
            startedAt: at(-0.2),
            asOf: at(0.05),
            freshness: "running",
          }),
        },
      ],
    ]);
    const synced = withLiveSignals(staleBoard, freshLive);
    assert.equal(itemOf(synced, "active", BASE_NOW).card?.presentation.word, "Working");
    assert.equal(lanesOf(synced, queue, BASE_NOW, true).rows[0]?.group, "working");

    // Older live reads do not overwrite a newer board poll, and boards without agentSignals stay untouched.
    const newerBoard: Board = { ...staleBoard, asOf: at(1) };
    assert.equal(withLiveSignals(newerBoard, freshLive), newerBoard);
    const legacyBoard: Board = boardWith(working);
    assert.equal(withLiveSignals(legacyBoard, freshLive), legacyBoard);
  });
});
