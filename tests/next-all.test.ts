import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { Version } from "../src/new-version.ts";
import { createBoardController } from "../src/page/controller.ts";
import { liveSource } from "../src/page/live-source.ts";
import { type Answer, refusedOnes, together, unopened, watchBoards } from "../src/page/next/all/boards.ts";
import { createProjectsStore } from "../src/page/projects-store.ts";
import { hashOf, routeOf } from "../src/page/routes.ts";
import { scenarioSource } from "../src/page/scenario-source.ts";
import type { Problem, ReadQuery, ReadResult } from "../src/page/source.ts";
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

// Why: the login may no longer read a refused project, so no copy of it may wait on the page for any other answer.
for (const state of ["waiting", "updating"] as const)
  test(`a refused project goes everywhere at once and stays away until its board is read again, with the update ${state}`, async (t) => {
    const clock = fakeClock();
    let second: "answers" | "login_refused" | "no_project" | "no_answer" = "answers";
    let list: "answers" | "no_version" | "no_answer" = "answers";
    const rows = [
      { projectId: "proj-1", name: "Home", state: "ready" },
      { projectId: "second", name: "Secret", state: "ready" },
    ] as unknown as ProjectRow[];
    const ticket = (projectId: string, key: string) => ({ projectId, itemId: `item of ${projectId}`, ticket: key });
    const version = {
      state,
      running: "1",
      available: "2",
      waitingFor: [ticket("proj-1", "TICKET-12"), ticket("second", "TICKET-13")],
      sentence: "",
      mayChoose: true,
    } as unknown as Version;
    const source = scenarioSource({
      initial: { board },
      intercept: async (query) => {
        if (query.kind === "projects")
          return list === "no_answer"
            ? { ok: false, problem: "no_answer" }
            : {
                ok: true,
                value: { state: "listed", rows, version: list === "answers" ? version : null },
                at: new Date().toISOString(),
              };
        if (query.kind !== "board" || !query.projectId) return;
        return second === "answers"
          ? { ok: true, value: other, at: other.asOf }
          : ({ ok: false, problem: second } as ReadResult<"board">);
      },
    });
    const controller = createBoardController(source, clock, (id, problem) => projects.refuse(id, problem));
    const projects = createProjectsStore(source, controller);
    t.after(() => {
      projects.run("off");
      controller.stop();
    });
    const askList = async () => {
      void projects.retry();
      await setImmediate();
    };
    controller.start();
    projects.run("page");
    await clock.tick(0);
    await setImmediate();
    let seen: ReadonlyMap<string, Answer> = new Map();
    const { follow } = watchBoards(
      controller.readProject,
      (next) => {
        seen = next;
      },
      clock,
      projects.kept,
    );
    t.after(() => follow([], true));
    const everything = () => JSON.stringify([projects.getSnapshot(), [...projects.kept], [...seen]]);
    for (const denied of ["login_refused", "no_project"] as const) {
      follow(["second"]);
      await clock.tick(5_000);
      assert.equal(seen.get("second")?.board, other);
      assert.match(everything(), /Secret.*TICKET-13/);

      // The list doesn't answer, so only the refusal itself can take the name and the link away.
      list = "no_answer";
      second = denied;
      await clock.tick(5_000);
      const gone = () => {
        assert.doesNotMatch(everything(), /Secret|TICKET-13|item of second/);
        assert.deepEqual(projects.getSnapshot().refused, ["second"]);
        assert.equal(seen.get("second")?.board, undefined);
      };
      gone();
      assert.match(everything(), /Home.*TICKET-12/);
      follow([]);
      second = "no_answer";
      for (const answer of ["no_answer", "no_version", "answers"] as const) {
        list = answer;
        await askList();
        gone();
      }
      // No view follows it any more. The store asks for it by itself.
      second = "answers";
      await askList();
      await setImmediate();
      assert.match(everything(), /Secret.*TICKET-13/);
      assert.deepEqual(projects.getSnapshot().refused, []);
    }
  });

/** The page of `proj-1`, wired as in `main.tsx`, with a second project beside it. */
async function paged(t: TestContext, answers: (query: ReadQuery) => object | undefined | Promise<never>) {
  const clock = fakeClock();
  const rows = [
    { projectId: "proj-1", name: "Home", state: "ready", revision: "1" },
    { projectId: "second", name: "Secret", state: "ready", revision: "1" },
  ] as unknown as ProjectRow[];
  const source = scenarioSource({
    initial: { board },
    act: async () => ({ state: "unknown" }),
    intercept: async (query) => {
      const given = answers(query);
      if (given) return given as ReadResult<never>;
      if (query.kind !== "projects") return;
      return { ok: true, value: { state: "listed", rows }, at: new Date().toISOString() };
    },
  });
  const controller = createBoardController(source, clock, (id, problem) => projects.refuse(id, problem));
  const projects = createProjectsStore(source, controller);
  t.after(() => {
    projects.run("off");
    controller.stop();
  });
  controller.start();
  projects.run("page");
  await clock.tick(0);
  await setImmediate();
  const everything = () => JSON.stringify([controller.getSnapshot(), projects.getSnapshot(), [...projects.kept]]);
  return { clock, controller, projects, everything };
}

// Why: the page's own board is one more copy of a project, and its next answer can take long.
for (const problem of ["login_refused", "no_project"] as const)
  test(`a receipt that says ${problem} takes the page's own board away at once`, async (t) => {
    let away = false;
    const { clock, controller, projects, everything } = await paged(t, ({ kind }) => {
      if (kind === "receipt") return { ok: false, problem };
      return kind === "board" && away ? new Promise<never>(() => {}) : undefined;
    });
    away = true;
    await clock.tick(5_000);
    assert.match(everything(), /Working.*Home/);
    projects.ask({ kind: "stop_project", projectId: "proj-1", revision: "1" }, "Home");
    projects.answer(true);
    await setImmediate();
    assert.deepEqual(controller.getSnapshot().connection, { state: "failed", problem });
    assert.doesNotMatch(everything(), /Working|TICKET-12|Home/);
    assert.match(everything(), /Secret/, "another project stays");
  });

// Why: any read can be the first to hear that the session is over, also the one that asks whether a project is back.
test("a session that ends while a refused project is asked for again takes everything away", async (t) => {
  let problem = "login_refused";
  const { controller, projects, everything } = await paged(t, (query) =>
    query.kind === "board" && query.projectId ? { ok: false, problem } : undefined,
  );
  controller.readProject("second", () => {});
  await setImmediate();
  assert.deepEqual(projects.getSnapshot().refused, ["second"]);
  assert.match(everything(), /Working.*Home/);
  problem = "signed_out";
  void projects.retry();
  await setImmediate();
  assert.deepEqual(controller.getSnapshot().connection, { state: "signed_out", ended: true });
  assert.doesNotMatch(everything(), /Working|TICKET-12|Home/);
});

// Why: a refused project that nobody mentions would make the totals look complete.
test("a refused project has no name in All projects and leaves the totals incomplete", () => {
  const all = together(
    [...choices.slice(0, 1), ...refusedOnes(["second"])],
    new Map<string, Answer>([
      ["proj-1", { board }],
      ["second", { since: 0 }],
    ]),
    BASE_NOW,
    false,
  );
  assert.deepEqual([all.agents, all.total, all.deliveries], ["?", "?", "1"]);
  assert.deepEqual(
    [all.projects[1]?.project.name, all.projects[1]?.problem],
    ["A project that the factory refuses", "Unavailable"],
  );
});

// Why: silence keeps the last answer, also after another page was open.
test("a project's last board outlives its page and a silence", async () => {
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
  again([]);
});
