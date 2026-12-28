import assert from "node:assert/strict";
import { test } from "node:test";
import draining from "@acharapakha/factory-client/examples/intake/Admission/draining.json" with { type: "json" };
import workList from "@acharapakha/factory-client/examples/work/WorkList/two-items.json" with { type: "json" };
import { policy } from "../src/page/next/settings/facts.ts";
import { evaluateQueue, isOpen, openElsewhere, queueBeside } from "../src/page/queue-view.ts";
import { hasRoom, itemOf } from "../src/page/view.ts";
import { type Admission, type Board, boardReads } from "../src/reads.ts";
import { BASE_NOW, itemRow, sampleBoard, sampleQueue } from "./examples.ts";

const OPEN = ["item-1", "item-2", "item-3"] as const;
const admission = (open: number, extra: Partial<Admission> = {}): Admission => ({
  mode: "manual",
  maxOpen: 3,
  draining: false,
  activeItemIds: OPEN.slice(0, open) as unknown as Admission["activeItemIds"],
  ...extra,
});
const board = (open: number, known?: Admission): Board => ({
  ...sampleBoard({ approvals: [] }),
  items: OPEN.map((id, index) =>
    itemRow(id, `EX-${index + 1}`, "Title", index < open ? "running" : "closed", {
      stageId: "implement",
      phase: "in_turn",
    }),
  ),
  ...(known && { admission: known }),
});

// Why: a limit of one that is only taken for granted hides room that is there, or offers a start that is refused.
test("another ticket can be started as long as a place is free and new starts are open", () => {
  const possible = (open: number, known?: Admission) => hasRoom(board(open, known));
  assert.ok(possible(1, admission(1)));
  assert.ok(possible(0, admission(0, { maxOpen: 1 })));
  assert.ok(!hasRoom({ ...board(0, admission(0)), closed: "Its project is stopped." }));
  // One ended and another began while the board was read.
  assert.ok(
    !possible(
      1,
      admission(1, { maxOpen: 1, activeItemIds: OPEN.slice(1, 2) as unknown as Admission["activeItemIds"] }),
    ),
  );
  assert.ok(!possible(3, admission(3)));
  assert.ok(!possible(1, admission(1, { maxOpen: 1 })));
  // A delivered ticket that is still watched takes a place too.
  assert.ok(!possible(0, admission(1, { maxOpen: 1 })));
  assert.ok(!possible(1, admission(1, { draining: true })));
  assert.ok(!possible(1));
  assert.ok(possible(0));
});

test("who starts the tickets is said only when it is known", () => {
  assert.match(policy(admission(0, { mode: "auto", draining: true })), /Automatic/);
  assert.match(policy(admission(0)), /Manual/);
  assert.equal(policy(undefined), "Start mode unknown");
});

test("tickets that are not on the board have ended only if none of them takes a place", () => {
  const old = (...ids: string[]) =>
    admission(0, { activeItemIds: ["item-1", ...ids] as unknown as Admission["activeItemIds"] });
  assert.equal(openElsewhere(board(1, old())), 0);
  assert.equal(openElsewhere(board(1, old("item-0"))), 1);
  assert.equal(openElsewhere(board(1, old("item-0", "item-00"))), 2);
  assert.equal(openElsewhere(board(1)), undefined);
});

// Why: both buttons start a ticket, and the tracker's list can still call one ready that has begun.
test("a failed ticket can be started again beside an open one while there is room, and an open one can't", () => {
  const items = [
    itemRow("item-1", "EX-1", "Title", "running", { stageId: "implement", phase: "in_turn" }),
    itemRow("item-2", "EX-2", "Title", "failed"),
    itemRow("item-0", "EX-1", "Title", "failed", { minutesAgo: 90 }),
  ];
  const again = (known?: Admission) =>
    itemOf({ ...sampleBoard(), items, ...(known && { admission: known }) }, "item-2", BASE_NOW).card?.start?.ticket;
  assert.equal(again(admission(1)), "EX-2");
  assert.equal(again(admission(1, { maxOpen: 1 })), undefined);
  assert.equal(again(admission(1, { draining: true })), undefined);
  assert.equal(again(), undefined);
  // There is room, but its ticket is at work in a later attempt.
  const earlier = itemOf({ ...sampleBoard(), items, admission: admission(1) }, "item-0", BASE_NOW).card;
  assert.deepEqual([earlier?.state, earlier?.start], ["failed", undefined]);
  assert.deepEqual(
    [isOpen({ ...sampleBoard(), items }, "EX-1"), isOpen({ ...sampleBoard(), items }, "EX-2")],
    [true, false],
  );
});

// Why: the same ticket stood there as ready to pick up and as under way.
test("a ticket that is at work counts as in progress and not as ready", () => {
  const items = [itemRow("item-1", "EX-31", "Title", "running", { stageId: "implement", phase: "in_turn" })];
  const view = (rows: Board["items"]) =>
    evaluateQueue(queueBeside(sampleQueue(), { ...sampleBoard(), items: rows }), {
      boardFresh: true,
      readAt: BASE_NOW,
      failed: false,
      now: BASE_NOW,
    });
  const [before, after] = [view([]), view(items)];
  assert.deepEqual([before?.ready.length, before?.inProgress], [1, 0]);
  assert.deepEqual([after?.ready.length, after?.inProgress], [0, 1]);
  assert.equal(after?.waiting[0]?.blockers[0]?.says, "In progress");
});

// Why: a refusal of this read alone must not sign the owner out or empty the board.
test("the board has the factory's answer about starts, and does without it", async (t) => {
  let refused = false;
  let hangs = false;
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    const headers = { "Cache-Control": "no-store" };
    if (pathname.endsWith("/work")) return Response.json({ ...workList.value, next: undefined }, { headers });
    if (!pathname.endsWith("/admission")) return new Response("", { status: 500 });
    if (hangs)
      return new Promise<Response>((_, reject) => {
        const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
        signal?.addEventListener("abort", () => reject(signal.reason));
      });
    if (!refused) return Response.json(draining.value, { headers });
    const [code, status] = ["access_denied", 404];
    const problem = { type: `urn:factory:problem:${code}`, title: "No", status, code, retryable: false };
    return Response.json(
      { ...problem, correlationId: "corr-1" },
      { status, headers: { "Content-Type": "application/problem+json" } },
    );
  });
  const reads = boardReads({ baseUrl: "http://127.0.0.1:1", token: "t".repeat(43), projectId: "proj-1" }, -1);
  const { mode, maxOpen, activeItemIds } = draining.value;
  assert.deepEqual((await reads.board()).admission, { mode, maxOpen, draining: true, activeItemIds });
  refused = true;
  const { items, ...rest } = await reads.board();
  assert.deepEqual([items.length, "admission" in rest], [2, false]);
  // It must not hold up the rest either. The board itself is given up only after ten seconds.
  hangs = true;
  const from = performance.now();
  const slow = await reads.board();
  assert.deepEqual([slow.items.length, "admission" in slow], [2, false]);
  assert.ok(performance.now() - from < 5_000);
});
