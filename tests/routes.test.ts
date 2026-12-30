import assert from "node:assert/strict";
import { test } from "node:test";
import { hashOf, type Page, type Route, routeOf, type Tab } from "../src/page/routes.ts";

type PageRoute = Extract<Route, { kind: "page" }>;
const page = (name: Page, choices: Record<string, string> = {}): PageRoute => ({ kind: "page", page: name, choices });
const ticket = (name: string, tab: Tab = 0): Route => ({ kind: "ticket", ticket: { name, tab } });
const PROJECTS: PageRoute = { kind: "page", page: "settings", section: "projects", choices: {} };
const MISSING: Route = { kind: "missing" };

/** The address says the route, and writing the route gives the address. */
function both(hash: string, route: Route) {
  assert.deepEqual(routeOf(hash), route, hash);
  assert.equal(hashOf(route), hash);
}

/** An address that is read, but written in another way, which says the same. */
function old(hash: string, route: Route, written: string) {
  assert.deepEqual(routeOf(hash), route, hash);
  assert.equal(hashOf(route), written);
  assert.deepEqual(routeOf(written), route, written);
}

test("reads and writes all six pages", () => {
  for (const name of ["overview", "inbox", "board", "agents", "analytics", "settings"] as const)
    both(`#${name}`, page(name));
  old("", page("overview"), "#overview");
  old("#", page("overview"), "#overview");
});

test("reads and writes a full ticket with each of its four tabs", () => {
  for (const tab of [0, 1, 2, 3] as const) both(`#ticket/item-1/${tab}`, ticket("item-1", tab));
  old("#ticket/item-1", ticket("item-1"), "#ticket/item-1/0");
  both("#ticket/a.b_c:d~e-1/0", ticket("a.b_c:d~e-1"));
});

test("keeps a filtered board behind a peek", () => {
  const route: Route = {
    kind: "page",
    page: "board",
    choices: { list: "ended", filter: "stuck", older: "1", batch0: "2", batch4: "3" },
    peek: { name: "item-1", tab: 1 },
  };
  both("#board?peek=item-1&tab=1&list=ended&filter=stuck&older=1&batch0=2&batch4=3", route);
  old("#board?batch4=3&older=1&tab=1&batch0=2&filter=stuck&peek=item-1&list=ended", route, hashOf(route));
  old("#board?peek=item-1", { ...page("board"), peek: { name: "item-1", tab: 0 } }, "#board?peek=item-1&tab=0");
});

test("keeps a custom period behind a peek", () => {
  const choices = {
    range: "custom",
    from: "2026-01-01",
    to: "2026-01-31",
    interval: "day",
    metric: "cost",
    stat: "median",
    split: "model",
  };
  both(
    "#analytics?peek=TICKET-12&tab=3&range=custom&from=2026-01-01&to=2026-01-31&interval=day&metric=cost&stat=median&split=model",
    { kind: "page", page: "analytics", choices, peek: { name: "TICKET-12", tab: 3 } },
  );
});

test("keeps a place in a change behind a peek", () => {
  for (const file of [3, "decide"] as const)
    both(`#inbox?peek=item-1&tab=2&request=1&file=${file}&kind=question&oldest=1`, {
      kind: "page",
      page: "inbox",
      choices: { kind: "question", oldest: "1" },
      peek: { name: "item-1", tab: 2, place: { request: 1, file } },
    });
});

test("writes only the choices of the page, and no other parameter", () => {
  old("#inbox?range=7d&search=words&draft=text&kind=a", page("inbox", { kind: "a" }), "#inbox?kind=a");
  old("#overview?list=ended", page("overview"), "#overview");
  assert.equal(hashOf(page("board", { search: "words", list: "a b&c" })), "#board?list=a+b%26c");
  assert.deepEqual(routeOf("#board?list=a+b%26c"), page("board", { list: "a b&c" }));
});

test("keeps the old links to pages", () => {
  old("#/", page("board"), "#board");
  old("#/inbox", page("inbox"), "#inbox");
  old("#/numbers", page("analytics"), "#analytics");
  old("#system", page("settings"), "#settings");
  old("#system?all=1", page("settings"), "#settings");
  both("#settings/project", { ...PROJECTS, section: "project" });
  old("#/projects", PROJECTS, "#settings/projects");
  both("#settings/projects", PROJECTS);
  both("#settings/projects?peek=item-1&tab=0", { ...PROJECTS, peek: { name: "item-1", tab: 0 } });
});

test("keeps the old links to items, tickets and places", () => {
  old("#/items/item-1", ticket("item-1"), "#ticket/item-1/0");
  old("#/items/TICKET-12", ticket("TICKET-12"), "#ticket/TICKET-12/0");
  both("#/items/item-1/2/3", { kind: "ticket", ticket: { name: "item-1", tab: 2, place: { request: 2, file: 3 } } });
  both("#/items/TICKET-12/1/decide", {
    kind: "ticket",
    ticket: { name: "TICKET-12", tab: 2, place: { request: 1, file: "decide" } },
  });
});

test("opens no ticket for an address that is wrong", () => {
  const long = "a".repeat(129);
  const wrong = [
    // Bad IDs, also as an encoded slash, and escapes that say nothing.
    ...[
      "",
      "-a",
      "a%20b",
      "a%2Fb",
      "a%zz",
      "a%",
      "a%ff",
      "x;id",
      "\u0456tem-2",
      "item-\uff12",
      "item-2\u200b",
      long,
    ].flatMap((name) => [`#ticket/${name}/0`, `#/items/${name}`, `#board?peek=${name}`]),
    // Numbers that are not whole decimal numbers in range, and file names.
    ...["", "4", "-1", "1.0", "01", "1e0", "0x1", "a"].flatMap((tab) => [
      `#ticket/item-1/${tab}`,
      `#board?peek=item-1&tab=${tab}`,
    ]),
    ...["0", "-1", "1.5", "01", "1e3", "9007199254740992", "routes.ts", ""].flatMap((number) => [
      `#/items/item-1/${number}/1`,
      `#/items/item-1/1/${number}`,
      `#/items/item-1/${number}/decide`,
      `#board?peek=item-1&tab=2&request=${number}&file=1`,
      `#board?peek=item-1&tab=2&request=1&file=${number}`,
    ]),
    "#/items/item-1/decide/1",
    "#/items/item-1/1/src/page/routes.ts",
    // Extra or missing path parts.
    "#ticket",
    "#ticket/item-1/0/",
    "#ticket/item-1/0/item-2",
    "#/items",
    "#/items/item-1/",
    "#/items/item-1/1",
    "#/items/item-1/1/1/1",
    "#board/item-1",
    "#settings/other",
    "#settings/projects/item-1",
    "#/numbers/1",
    "#//",
    "#nowhere",
    "#Board",
    "board",
    // Targets that are repeated, conflict or are incomplete.
    "#board?peek=item-1&peek=item-2",
    "#board?peek=item-1&peek=item-1",
    "#board?peek=item-1&tab=1&tab=2",
    "#board?peek=item-1&tab=2&request=1&request=2&file=1",
    "#board?peek=item-1&tab=2&request=1&file=1&file=2",
    "#board?peek=item-1&tab=2&request=1",
    "#board?peek=item-1&tab=2&file=1",
    "#board?peek=item-1&tab=1&request=1&file=1",
    "#board?tab=1",
    "#board?request=1&file=1",
    "#ticket/item-1/0?peek=item-2",
    "#ticket/item-1/0?tab=1",
    "#/items/item-1?peek=item-2",
    "#/items/item-1/1/1?file=2",
  ];
  for (const hash of wrong) assert.deepEqual(routeOf(hash), MISSING, hash);
  both("#missing", MISSING);
});

test("takes no project from a hash", () => {
  old("#board?project=other", page("board"), "#board");
  old("#/?project=other", page("board"), "#board");
  old("#ticket/item-1/1?project=other", ticket("item-1", 1), "#ticket/item-1/1");
  old(
    "#board?peek=item-1&project=other",
    { ...page("board"), peek: { name: "item-1", tab: 0 } },
    "#board?peek=item-1&tab=0",
  );
});
