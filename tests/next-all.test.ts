import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Outcome } from "../src/actions.ts";
import type { Version } from "../src/new-version.ts";
import { cachedSource } from "../src/page/cache.ts";
import { createBoardController } from "../src/page/controller.ts";
import { liveSource } from "../src/page/live-source.ts";
import { type Answer, together, unopened, watchBoards } from "../src/page/next/all/boards.ts";
import { createProjectsStore } from "../src/page/projects-store.ts";
import { hashOf, routeOf } from "../src/page/routes.ts";
import { scenarioSource } from "../src/page/scenario-source.ts";
import type { Problem, ReadQuery, ReadResult, Refusal } from "../src/page/source.ts";
import type { ProjectRow } from "../src/projects.ts";
import type { Board } from "../src/reads.ts";
import { BASE_NOW, fakeClock, itemRow, openApproval, sampleBoard, sampleQueue } from "./examples.ts";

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
  let answers: string | undefined;
  Object.defineProperty(globalThis, "location", { value: { search: "" }, configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, "location"));
  t.mock.getter(globalThis, "localStorage", () => ({ getItem: () => null }));
  t.mock.method(globalThis, "fetch", async (_path: string, init: RequestInit) => {
    const id = new Headers(init.headers).get("X-Board-Project");
    headers.push(id);
    return Response.json({ projectId: answers ?? id ?? "home" });
  });
  const source = liveSource();
  const signal = new AbortController().signal;
  await source.read({ kind: "board", projectId: "other" }, signal);
  await source.read({ kind: "board" }, signal);
  await source.read({ kind: "board", projectId: "third" }, signal);
  await source.read({ kind: "board" }, signal);
  assert.deepEqual(headers, ["other", null, "third", "home"]);
  // Another project's board is no answer, so it is neither shown nor saved for offline use.
  answers = "second";
  assert.deepEqual(await source.read({ kind: "board" }, signal), { ok: false, problem: "no_answer" });
});

// Why: the page may throw away what it kept only when it learns that the project itself is gone.
test("a press about a project that isn't there says so, and any other wrong press doesn't", async (t) => {
  Object.defineProperty(globalThis, "location", { value: { search: "" }, configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, "location"));
  t.mock.getter(globalThis, "localStorage", () => ({ getItem: () => null }));
  let answer = new Response();
  t.mock.method(globalThis, "fetch", async () => answer);
  const press = { commandId: "press-1", action: { kind: "stop_project", projectId: "gone", revision: "1" } } as const;
  const act = () => liveSource().act(press, new AbortController().signal);
  answer = Response.json({ problem: "no_project" }, { status: 404 });
  assert.deepEqual(await act(), { state: "refused", code: "no_project" });
  answer = Response.json({ problem: "bad_request" }, { status: 400 });
  assert.deepEqual(await act(), { state: "refused", code: "invalid_request" });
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

/** The page of `proj-1`, wired as in `main.tsx`, with a second project beside it and an update in `state`. */
async function paged(t: TestContext, state: "waiting" | "updating" = "waiting") {
  const clock = fakeClock();
  const page = {
    /** What this read gets instead of its answer. */
    instead: (_: ReadQuery): object | undefined | Promise<never> => undefined,
    asked: [] as string[],
    pressed: { state: "unknown" } as Outcome,
  };
  const rows = [
    { projectId: "proj-1", name: "Home", state: "ready", revision: "1" },
    { projectId: "second", name: "Secret", state: "ready", revision: "1" },
  ] as unknown as ProjectRow[];
  const version = {
    state,
    running: "1",
    available: "2",
    waitingFor: [
      { projectId: "proj-1", itemId: "same", ticket: "TICKET-12" },
      { projectId: "second", itemId: "theirs", ticket: "TICKET-13" },
    ],
    sentence: "",
    mayChoose: true,
  } as unknown as Version;
  const source = scenarioSource({
    initial: { board },
    act: async () => page.pressed,
    intercept: async (query) => {
      page.asked.push("projectId" in query ? `${query.kind} of ${query.projectId}` : query.kind);
      const given = page.instead(query);
      if (given) return given as ReadResult<never>;
      if (query.kind === "board" && query.projectId) return { ok: true, value: other, at: other.asOf };
      if (query.kind !== "projects") return;
      return { ok: true, value: { state: "listed", rows, version }, at: new Date().toISOString() };
    },
  });
  const cache = cachedSource(source, "proj-1", (problem) => controller.refused(problem));
  t.after(() => cache.forget?.());
  const controller = createBoardController(cache, clock);
  const projects = createProjectsStore(cache, controller);
  const settle = async () => {
    await clock.tick(0);
    // The store has timers of its own.
    await new Promise((done) => setTimeout(done, 5));
  };
  controller.start();
  projects.run("page");
  await settle();
  const kept = new Map<string, Answer>();
  const { follow, retry } = watchBoards(controller.readProject, () => {}, clock, kept);
  t.after(() => {
    follow([], true);
    projects.run("off");
    controller.stop();
  });
  // As in the page, only the projects of the list are asked for, and a refusal empties what the view held.
  const followList = () => {
    const { list } = projects.getSnapshot();
    if (!list) kept.clear();
    follow(list ? ["second"] : []);
  };
  t.after(projects.subscribe(followList));
  followList();
  await settle();
  const everything = () =>
    JSON.stringify([
      controller.getSnapshot(),
      projects.getSnapshot(),
      [...kept],
      cache.cached({ kind: "board", projectId: "second" }),
    ]);
  return { clock, page, controller, projects, kept, retry, settle, everything };
}
const ofAll = [/"title":"Working"/, /Home/, /Secret/, /TICKET-12/, /TICKET-13/, /"projectId":"second"/];

// Why: a login that is refused anything may have lost more. Whatever hears of it first, no copy may wait for an answer.
const refusals: Record<string, (query: ReadQuery) => boolean> = {
  "another project's board": (q) => q.kind === "board" && q.projectId !== undefined,
  "the page's own board": (q) => q.kind === "board" && q.projectId === undefined,
  "the list of projects": (q) => q.kind === "projects",
  "the receipt of a stop": (q) => q.kind === "receipt",
  "the usage of a ticket": (q) => q.kind === "usage",
};
for (const [who, hears] of Object.entries(refusals))
  test(`any refusal of ${who} throws away everything kept of all projects at once`, async (t) => {
    for (const state of ["waiting", "updating"] as const)
      for (const problem of ["login_refused", "no_project", "signed_out"] satisfies Refusal[]) {
        const { clock, page, controller, projects, settle, everything } = await paged(t, state);
        for (const word of ofAll) assert.match(everything(), word);
        let told = false;
        // Nothing else answers, so only the refusal can take the old words away.
        page.instead = (query) => {
          if (told || !hears(query)) return new Promise<never>(() => {});
          told = true;
          return { ok: false, problem };
        };
        if (who.startsWith("the receipt")) {
          projects.ask({ kind: "stop_project", projectId: "second", revision: "1" }, "Secret");
          projects.answer(true);
        } else if (who.startsWith("the usage")) controller.setItemId("same");
        else if (who.startsWith("the list")) void projects.retry();
        else await clock.tick(5_000);
        await settle();
        assert.ok(told, "it was asked");
        const { connection } = controller.getSnapshot();
        const own = who.startsWith("the page's") || who.startsWith("the usage");
        assert.equal(
          connection.state,
          problem === "signed_out" ? "signed_out" : own ? "failed" : "loading",
          `${problem} while ${state}`,
        );
        for (const word of ofAll) assert.doesNotMatch(everything(), word);
        controller.stop();
        projects.run("off");
      }
  });

// Why: each refusal takes everything away, so a project that stays refused would make the page flicker for good.
test("after a refusal all that can be read comes back, and what stays refused is asked for again a minute later", async (t) => {
  const { clock, page, controller, kept, retry, settle, everything } = await paged(t);
  let refused = true;
  page.instead = (q) =>
    refused && q.kind === "board" && q.projectId ? { ok: false, problem: "login_refused" } : undefined;
  await clock.tick(5_000);
  await settle();
  assert.match(everything(), /"title":"Working".*Home/);
  assert.equal(kept.get("second")?.board, undefined);
  const asked = () => page.asked.filter((each) => each === "board of second").length;
  const before = asked();
  for (let ms = 0; ms < 50_000; ms += 5_000) {
    await clock.tick(5_000);
    assert.equal(controller.getSnapshot().connection.state, "shown");
  }
  assert.equal(asked(), before);
  assert.deepEqual(kept.get("second"), { since: 0 }, "it is said to be unavailable at once");
  refused = false;
  await clock.tick(10_000);
  await settle();
  assert.equal(kept.get("second")?.board, other);
  retry("second");
});

// Why: a press can be the first to hear that the project or the login is gone. Its copies must not wait for a read.
for (const code of ["no_project", "unauthenticated"])
  for (const kind of ["stop_project", "cancel", "open_folder"] as const)
    test(`${kind} refused with ${code} throws away everything kept`, async (t) => {
      const { page, controller, projects, settle, everything } = await paged(t);
      for (const word of ofAll) assert.match(everything(), word);
      page.pressed = { state: "refused", code };
      page.instead = () => new Promise<never>(() => {});
      if (kind === "stop_project") {
        projects.ask({ kind, projectId: "proj-1", revision: "1" }, "Home");
        projects.answer(true);
      } else if (kind === "cancel") controller.act({ kind, itemId: "same", revision: "1" }, "same");
      else void controller.actImmediate({ kind: "open_folder", itemId: "same", runId: "run-1" });
      await settle();
      assert.equal(controller.getSnapshot().connection.state, "loading");
      for (const word of ofAll) assert.doesNotMatch(everything(), word);
    });

// Why: the other projects can be read again while the page's own one stays gone. Each new refusal counts like the first.
test("a project that is still gone throws away again what was read in between", async (t) => {
  const { clock, page, controller, settle, everything } = await paged(t);
  let others = true;
  page.instead = (q) => {
    if (q.kind === "board" && !q.projectId) return { ok: false, problem: "no_project" };
    return others ? undefined : new Promise<never>(() => {});
  };
  for (let round = 0; round < 2; round++) {
    await clock.tick(5_000);
    await settle();
  }
  assert.deepEqual(controller.getSnapshot().connection, { state: "failed", problem: "no_project" });
  const theirs = [/Secret/, /TICKET-13/, /"projectId":"second"/];
  for (const word of theirs) assert.match(everything(), word);
  others = false;
  controller.refresh();
  await settle();
  for (const word of theirs) assert.doesNotMatch(everything(), word);
});

// Why: only a refusal takes something away. A factory that is silent leaves everything as it was.
test("no answer throws nothing away", async (t) => {
  const { clock, page, projects, settle, everything } = await paged(t);
  page.instead = () => ({ ok: false, problem: "no_answer" });
  await clock.tick(60_000);
  void projects.retry();
  await settle();
  for (const word of ofAll) assert.match(everything(), word);
});

// Why: All projects Overview shows the next few queued tickets across projects alongside active work.
test("together aggregates queued, blocked, taken-over and done tickets across projects", () => {
  const q1 = sampleQueue();
  const q2 = { ...sampleQueue(), projectId: "second" as NonNullable<ReturnType<typeof sampleQueue>["projectId"]> };
  const [firstWork] = board.items;
  const [secondWork] = other.items;
  assert.ok(firstWork && secondWork);
  const firstBoard: Board = {
    ...board,
    items: [firstWork, itemRow("end-1", "TICKET-13", "Shipped", "closed")],
  };
  const takenSecond: Board = {
    ...other,
    items: [
      secondWork,
      itemRow("end-2", "TICKET-14", "Shipped", "closed"),
      itemRow("taken-1", "TICKET-20", "Outside work", "taken_over"),
    ],
  };
  const answers = new Map<string, Answer>([
    ["proj-1", { board: firstBoard, queue: { queue: q1, readAt: BASE_NOW, failed: false, refreshing: false } }],
    ["second", { board: takenSecond, queue: { queue: q2, readAt: BASE_NOW, failed: false, refreshing: false } }],
  ]);
  const all = together(choices, answers, BASE_NOW, false);
  assert.deepEqual([all.nextUpCount, all.blockedCount, all.takenOverCount, all.doneCount], ["2", "2", "1", "2"]);
  assert.deepEqual(
    all.nextUpShown.map((entry) => [entry.project.id, entry.row.key]),
    [
      ["proj-1", "EX-31"],
      ["second", "EX-31"],
    ],
  );
  assert.deepEqual(
    all.blockedShown.map((entry) => [entry.project.id, entry.row.key]),
    [
      ["proj-1", "EX-33"],
      ["second", "EX-33"],
    ],
  );

  // Two approvals on one ticket still count as one ticket in Needs you, and a tracker-only started problem counts in In progress.
  assert.ok(q1.answer);
  const [firstQueued] = q1.answer.list.tickets;
  assert.ok(firstQueued);
  const problemTicket = {
    ...firstQueued,
    key: "EX-77",
    title: "Started with broken blocker",
    state: "started" as const,
    ready: false,
    dependsOn: [{ key: "EX-88", state: "cancelled" as const }],
  };
  const q1Problem = {
    ...q1,
    answer: { ...q1.answer, list: { ...q1.answer.list, tickets: [...q1.answer.list.tickets, problemTicket] } },
  };
  const twoApprovalsBoard: Board = {
    ...firstBoard,
    items: [
      itemRow("ask-1", "TICKET-12", "Needs approval", "running", { stageId: "ship", phase: "awaiting_approval" }),
    ],
    approvals: [
      openApproval({ approvalId: "a1", itemId: "ask-1" }),
      openApproval({ approvalId: "a2", itemId: "ask-1", scopeDigest: `sha256:${"c".repeat(64)}` }),
    ],
  };
  const emptySecond: Board = { ...takenSecond, items: [], approvals: [] };
  const mixed = together(
    choices,
    new Map<string, Answer>([
      [
        "proj-1",
        { board: twoApprovalsBoard, queue: { queue: q1Problem, readAt: BASE_NOW, failed: false, refreshing: false } },
      ],
      ["second", { board: emptySecond, queue: { queue: q2, readAt: BASE_NOW, failed: false, refreshing: false } }],
    ]),
    BASE_NOW,
    false,
  );
  assert.equal(mixed.needs.length, 2);
  assert.equal(mixed.attentionCount, "1");
  assert.equal(mixed.progressCount, "1");
});

// Why: the owner looks here for what comes next, so failures of other projects must not push it out of the preview.
test("a ticket that can start next comes before the failed attempts of other projects", () => {
  const queue = sampleQueue();
  assert.ok(queue.answer);
  const [ready] = queue.answer.list.tickets;
  assert.ok(ready);
  const ids = ["one", "two", "three", "four", "five", "six"];
  const answers = new Map<string, Answer>(
    ids.map((id) => {
      const failed = id === "six" ? [] : [itemRow("work", "TICKET-12", "Failed", "failed")];
      const ticket = id === "six" ? ready : { ...ready, key: "TICKET-12" };
      const answer = { ...queue.answer, list: { ...queue.answer?.list, tickets: [ticket] } };
      return [
        id,
        {
          board: { ...board, projectId: id, items: failed, approvals: [] },
          queue: {
            queue: { ...queue, projectId: id, answer } as typeof queue,
            readAt: BASE_NOW,
            failed: false,
            refreshing: false,
          },
        },
      ];
    }),
  );
  const projects = ids.map((id) => ({ id, name: id, href: `/?project=${id}` }));
  const { nextUpCount, nextUpShown } = together(projects, answers, BASE_NOW, false);
  assert.equal(nextUpCount, "6");
  // Once its answer is old, a ticket was ready before. One that is ready now still comes first.
  const old = new Map(
    [...answers].map(([id, { queue: kept, ...rest }]): [string, Answer] => [
      id,
      {
        ...rest,
        board: { ...board, projectId: id, items: [], approvals: [] },
        ...(kept && { queue: { ...kept, failed: id !== "six" } }),
      },
    ]),
  );
  assert.deepEqual(
    together(projects, old, BASE_NOW, false).nextUpShown.map(({ row }) => row.group),
    ["ready", ...Array.from({ length: 4 }, () => "was_ready")],
  );
  assert.deepEqual(
    nextUpShown.map(({ project, row }) => [project.id, row.group]),
    [["six", "ready"], ...ids.slice(0, 4).map((id) => [id, "failed"])],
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
