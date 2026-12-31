import assert from "node:assert/strict";
import { test } from "node:test";
import { createBoardController } from "../src/page/controller.ts";
import { liveSource } from "../src/page/live-source.ts";
import { type Answer, shownOf, together, unopened, watchBoards } from "../src/page/next/all/boards.ts";
import { hashOf, routeOf } from "../src/page/routes.ts";
import { scenarioSource } from "../src/page/scenario-source.ts";
import type { Problem, ReadResult } from "../src/page/source.ts";
import type { ProjectRow } from "../src/projects.ts";
import type { Board } from "../src/reads.ts";
import { BASE_NOW, fakeClock, itemRow, openApproval, sampleBoard } from "./examples.ts";

// Why: an item ID alone is ambiguous in a view of several projects.
test("only three pages keep All projects and none can open a ticket in that scope", () => {
  for (const page of ["overview", "inbox", "agents"]) {
    const hash = `#${page}?all=1`;
    assert.equal(hashOf(routeOf(hash)), hash);
    assert.equal(routeOf(`${hash}&peek=item-1`).kind, "missing");
  }
  assert.equal(hashOf(routeOf("#board?all=1")), "#board");
});

// Why: even if a named read finishes first, the server's default must still choose the project of a press.
test("another board uses its own header without selecting a project", async (t) => {
  const headers: (string | null)[] = [];
  Object.defineProperty(globalThis, "location", { value: { search: "" }, configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, "location"));
  t.mock.getter(globalThis, "localStorage", () => ({ getItem: () => null }));
  t.mock.method(globalThis, "fetch", async (_path: string, init: RequestInit) => {
    const id = new Headers(init.headers).get("X-Board-Project");
    headers.push(id);
    return Response.json({ projectId: id ?? "home" });
  });
  const source = liveSource();
  const signal = new AbortController().signal;
  await source.read({ kind: "board", projectId: "other" }, signal);
  await source.read({ kind: "board" }, signal);
  await source.read({ kind: "board", projectId: "third" }, signal);
  await source.read({ kind: "board" }, signal);
  assert.deepEqual(headers, ["other", null, "third", "home"]);
});

const home = sampleBoard({ approvals: [] });
const board: Board = {
  ...home,
  items: [
    itemRow("same", "TICKET-12", "Working", "running", { phase: "in_turn", stageId: "implement" }),
    itemRow("end", "TICKET-12", "Shipped", "closed"),
  ],
  admission: { mode: "manual", activeItemIds: [], maxOpen: 4, draining: false },
  approvals: [openApproval({ itemId: "same", title: "Publish" })],
};
const choices = ["proj-1", "second"].map((id) => ({ id, name: id, href: `/?project=${id}` }));
const other = { ...board, projectId: "second" };

// Why: IDs are local to a project. A missing project leaves the factory totals unknown.
test("matching runs, requests and deliveries count separately and only fresh boards contribute", () => {
  const answers = new Map([
    ["proj-1", { board }],
    ["second", { board: other }],
  ]);
  const all = together(choices, answers, BASE_NOW, false);
  assert.deepEqual([all.agents, all.total, all.deliveries], ["2", "2", "2"]);
  assert.equal(all.projects.length, 2);
  const older = together(
    choices,
    new Map(answers).set("second", { board: { ...other, older: true, approvals: null } }),
    BASE_NOW,
    false,
  );
  assert.deepEqual([older.total, older.deliveries, older.deliveriesComplete], ["?", "2", false]);
  // An old answer keeps its numbers, and the totals say from when they are.
  const asOf = new Date(BASE_NOW - 60_001).toISOString();
  for (const [answer, from] of [
    [{ board: { ...other, asOf } }, asOf],
    [{ board: other, since: BASE_NOW - 1 }, other.asOf],
  ] as const) {
    const kept = together(choices, new Map<string, Answer>(answers).set("second", answer), BASE_NOW, false);
    assert.deepEqual([kept.agents, kept.total, kept.deliveries, kept.asOf], ["2", "2", "2", from]);
    assert.equal(kept.known[1]?.data.fresh, false);
  }
  assert.equal(all.asOf, undefined);
  // Without any answer nothing is said until the silence is longer than an update.
  for (const [since, total, problem] of [
    [BASE_NOW - 179_999, "…", undefined],
    [BASE_NOW - 180_000, "?", "Unavailable"],
  ] as const) {
    const silent = together(
      choices,
      new Map<string, Answer>([
        ["proj-1", { board }],
        ["second", { since }],
      ]),
      BASE_NOW,
      false,
    );
    assert.deepEqual([silent.agents, silent.total, silent.deliveries], [total, total, "1"]);
    assert.equal(silent.projects[1]?.problem, problem);
  }
  const gaps = together(
    choices,
    new Map([["proj-1", { board: { ...board, approvals: null, older: true } }]]),
    BASE_NOW,
    false,
  );
  assert.deepEqual([gaps.total, gaps.agents, gaps.deliveries], ["…", "…", "1"]);
  assert.equal(gaps.projects[1]?.loading, true);
  const limited = together(choices, answers, BASE_NOW, true);
  assert.deepEqual([limited.total, limited.deliveries], ["?", "2"]);
  assert.equal(together(choices, new Map(), BASE_NOW, false).total, "…");
});

// Why: work in a project that is starting can't be read. Without its name the other totals would look complete.
test("a project that can't be opened yet is named and leaves the totals incomplete", () => {
  const row = (id: string, state: string): ProjectRow => ({
    projectId: id as NonNullable<ProjectRow["projectId"]>,
    name: id,
    state,
  });
  const closed = unopened({
    state: "listed",
    rows: [row("proj-1", "ready"), row("proj-1", "checking"), row("later", "starting"), row("never", "refused")],
  });
  assert.deepEqual(
    closed.map(({ id }) => id),
    ["later"],
  );
  const all = together(
    [...choices.slice(0, 1), ...closed],
    new Map<string, Answer>([
      ["proj-1", { board }],
      ["later", { since: 0 }],
    ]),
    BASE_NOW,
    false,
  );
  assert.deepEqual([all.agents, all.total, all.deliveries], ["?", "?", "1"]);
  assert.match(all.projects[1]?.project.name ?? "", /^later · /);
});

// Why: the selected board already occupies one place, and a stuck read has to let another project through.
test("a list reads each other board once, limits concurrency and cancels on sign-out", async () => {
  const clock = fakeClock();
  const calls: string[] = [];
  const held = Promise.withResolvers<undefined>();
  const aborted: string[] = [];
  const source = scenarioSource({
    initial: { board: home },
    intercept: async (q, signal) => {
      if (q.kind !== "board" || !q.projectId) return;
      calls.push(q.projectId);
      const id = q.projectId;
      signal.addEventListener("abort", () => aborted.push(id));
      if (id === "two") return;
      return held.promise;
    },
  });
  const controller = createBoardController(source, clock);
  controller.start();
  await clock.tick(0);
  let answers: ReadonlyMap<string, Answer> = new Map();
  const { follow } = watchBoards(
    controller.readProject,
    (a) => {
      answers = a;
    },
    clock,
  );
  const more = ["one", "two", "one", "three", "four", "five"];
  follow(more);
  follow(more);
  assert.deepEqual(calls, ["one", "two", "three"]);
  await clock.tick(0);
  assert.deepEqual(calls, ["one", "two", "three", "four"]);
  assert.equal(answers.get("two")?.board, undefined, "mismatched answer");
  await clock.tick(15000);
  assert.ok(calls.includes("five"));
  assert.deepEqual(Object.keys(answers.get("one") ?? {}), ["since"]);
  assert.ok(aborted.includes("one"));
  source.signOut();
  assert.ok(aborted.includes("five"));
  follow([]);
  held.resolve(undefined);
  await clock.tick(30000);
  assert.equal(answers.size, 0);
  assert.equal(controller.getSnapshot().connection.state, "signed_out");
  controller.stop();
});

// Why: the factory can refuse a project while it is set up. That must not take the page's own board away.
test("a project that refuses its board leaves the page's own board alone", async () => {
  const clock = fakeClock();
  const source = scenarioSource({
    initial: { board: home },
    intercept: async (q) => {
      if (q.kind === "board" && q.projectId === "second") return { ok: false, problem: "login_refused" };
    },
  });
  const controller = createBoardController(source, clock);
  controller.start();
  await clock.tick(0);
  const answers: unknown[] = [];
  controller.readProject("second", (answer) => answers.push(answer));
  await clock.tick(5000);
  assert.deepEqual(answers, [{ ok: false, problem: "login_refused" }]);
  assert.equal(controller.getSnapshot().connection.state, "shown");
  assert.deepEqual(source.reads.at(-1), { kind: "board" });
  controller.stop();
});

// Why: retrying one failed project should skip its timer without duplicating any read.
test("retry asks only for the failed board, once, before the next poll", async () => {
  const clock = fakeClock();
  const calls: string[] = [];
  const { follow, retry } = watchBoards(
    (id, receive) => {
      calls.push(id);
      const timer = clock.setTimeout(() => receive({ ok: false, problem: "no_answer" }), 1);
      return () => clock.clearTimeout(timer);
    },
    () => {},
    clock,
  );
  follow(["one", "two"]);
  await clock.tick(1);
  retry("two");
  retry("two");
  assert.deepEqual(calls, ["one", "two", "two"]);
  follow([]);
  retry("two");
  await clock.tick(30000);
  assert.equal(calls.length, 3);
});

// Why: returning to a hidden list must renew its answers without replacing visible rows with placeholders.
test("a paused project list keeps the last board until the next answer", async () => {
  const clock = fakeClock();
  let current = other;
  let answers: ReadonlyMap<string, Answer> = new Map();
  const { follow } = watchBoards(
    (_, receive) => {
      const timer = clock.setTimeout(() => receive({ ok: true, value: current, at: current.asOf }), 1);
      return () => clock.clearTimeout(timer);
    },
    (next) => {
      answers = next;
    },
    clock,
  );
  follow(["second"]);
  await clock.tick(1);
  assert.deepEqual(answers.get("second"), { board: other });
  current = { ...other, items: [] };
  follow(["second"], true);
  await clock.tick(6000);
  follow(["second"]);
  assert.deepEqual(answers.get("second"), { board: other });
  await clock.tick(1);
  assert.deepEqual(answers.get("second"), { board: current });
  follow([]);
});

// Why: a factory that restarts can refuse everything for a moment, but a project it refuses alone has to go at once.
test("during an update a refused project goes only if the page's own board still comes", async (t) => {
  const clock = fakeClock();
  const refusing = new Set<string>();
  const source = scenarioSource({
    initial: { board },
    intercept: async (query) => {
      if (query.kind !== "board") return;
      const projectId = query.projectId ?? "proj-1";
      if (refusing.has(projectId)) return { ok: false, problem: "login_refused" };
      return { ok: true, value: { ...board, projectId }, at: board.asOf };
    },
  });
  const controller = createBoardController(source, clock);
  t.after(() => controller.stop());
  controller.start();
  await clock.tick(0);
  const kept = new Map<string, Answer>();
  const { follow } = watchBoards(controller.readProject, () => {}, clock, kept);
  t.after(() => follow([], true));
  follow(["second"]);
  await clock.tick(0);
  controller.setRestart({ toldAt: clock.now(), begun: true });
  for (const id of ["proj-1", "second"]) refusing.add(id);
  await clock.tick(5_000);
  const shown = shownOf(kept, controller.getSnapshot().ownRefused).get("second");
  assert.equal(shown?.board?.projectId, "second");
  assert.equal(shown?.since, clock.now());
  refusing.delete("proj-1");
  await clock.tick(5_000);
  assert.deepEqual(kept.get("second"), { since: 0 });
  assert.equal(controller.getSnapshot().connection.state, "shown");
});

// Why: whether a refusal means a restart takes a while to find out. Until then nothing refused may stand on the page.
for (const begun of [false, true])
  test(`a refused project is hidden while the page's own board is asked, with the update ${begun ? "begun" : "waiting"}`, async (t) => {
    const clock = fakeClock();
    type Reply = ReadResult<"board"> | { ok: false; problem: "offline" };
    const refusal = { ok: false, problem: "login_refused" } as const;
    let own: Reply | "slow" = { ok: true, value: board, at: board.asOf };
    let second: Reply | "slow" = { ok: true, value: other, at: other.asOf };
    const source = scenarioSource({
      initial: { board },
      intercept: async (query) => {
        if (query.kind !== "board") return;
        const reply = query.projectId ? second : own;
        if (reply === "slow") return new Promise<never>(() => {});
        if (!reply.ok && reply.problem === "offline") throw new Error("offline");
        return reply as ReadResult<"board">;
      },
    });
    const controller = createBoardController(source, clock);
    t.after(() => controller.stop());
    controller.start();
    await clock.tick(0);
    let seen: ReadonlyMap<string, Answer> = new Map();
    const kept = new Map<string, Answer>();
    const { follow } = watchBoards(
      controller.readProject,
      (next) => {
        seen = next;
      },
      clock,
      kept,
    );
    t.after(() => follow([], true));
    const row = () => {
      const answers = shownOf(seen, controller.getSnapshot().ownRefused);
      return together([{ id: "second", name: "Second", href: "" }], answers, clock.now(), false).projects[0];
    };
    follow(["second"]);
    await clock.tick(0);
    assert.equal(row()?.board, other);
    controller.setRestart({ toldAt: clock.now(), begun });

    second = refusal;
    own = "slow";
    await clock.tick(5_000);
    assert.deepEqual([row()?.board, row()?.loading], [undefined, true], "hidden before the page's own board answers");
    follow(["second"], true);
    follow(["second"]);
    assert.equal(row()?.board, undefined, "also after another page");
    await clock.tick(15_000);
    assert.equal(row()?.board, undefined, "silence of the page's own board proves nothing");

    // Both are refused, so it is the login of a factory that restarts.
    own = refusal;
    controller.setRestart({ toldAt: clock.now(), begun: true });
    await clock.tick(20_000);
    assert.equal(row()?.board, other);
    assert.equal(row()?.data?.fresh, false);

    own = { ok: true, value: board, at: board.asOf };
    second = "slow";
    controller.refresh();
    await clock.tick(0);
    assert.equal(row()?.board, undefined, "hidden as soon as the page's own board is back");
    second = refusal;
    await clock.tick(25_000);
    assert.deepEqual(kept.get("second"), { since: 0 }, "the login is good, so the refusal is a real one");
  });

// Why: silence keeps the last answer also after another page was open, but a refusal has to take the project's work away.
test("a project's last board outlives its page and a silence, and goes when the factory refuses it", async () => {
  const clock = fakeClock();
  const kept = new Map<string, Answer>();
  let result: ReadResult<"board", Problem> = { ok: true, value: other, at: other.asOf };
  const open = () =>
    watchBoards(
      (_, receive) => {
        const timer = clock.setTimeout(() => receive(result), 1);
        return () => clock.clearTimeout(timer);
      },
      () => {},
      clock,
      kept,
    ).follow;
  const first = open();
  first(["second"]);
  await clock.tick(1);
  result = { ok: false, problem: "no_answer" };
  await clock.tick(5_001);
  first([...kept.keys()], true);
  await clock.tick(200_000);
  assert.equal(clock.pendingCount, 0);
  const again = open();
  again(["second"]);
  assert.deepEqual(kept.get("second"), { board: other, since: clock.now() }, "still an old answer");
  await clock.tick(1);
  assert.equal(kept.get("second")?.board, other);
  result = { ok: false, problem: "login_refused" };
  await clock.tick(5_001);
  assert.deepEqual(kept.get("second"), { since: 0 });
  again([]);
});
