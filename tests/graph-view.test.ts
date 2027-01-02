import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bounds,
  fit,
  focus,
  inView,
  MAX_SCALE,
  MIN_SCALE,
  move,
  openView,
  type Point,
  type Size,
  toGraph,
  toScreen,
  type View,
  type Wheel,
  wheel,
  zoom,
} from "../src/page/next/graph/view.ts";

const screen = { width: 800, height: 600 };
const start: View = { scale: 0.8, offset: { x: 37, y: -54 } };
const points: Point[] = [
  { x: 0, y: 0 },
  { x: 400, y: 300 },
  { x: 799, y: 13 },
  { x: -20, y: 640 },
];

function near(actual: Point, expected: Point) {
  assert.ok(Math.abs(actual.x - expected.x) < 1e-9, `x ${actual.x} is not ${expected.x}`);
  assert.ok(Math.abs(actual.y - expected.y) < 1e-9, `y ${actual.y} is not ${expected.y}`);
}

const event = (given: Partial<Wheel>): Wheel => ({
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  ...given,
});

test("a point on the screen turns into a point of the graph and back", () => {
  near(toGraph(start, { x: 117, y: 26 }), { x: 100, y: 100 });
  near(toScreen(start, { x: 100, y: 100 }), { x: 117, y: 26 });
  for (const at of points) near(toScreen(start, toGraph(start, at)), at);
});

test("zooming keeps the graph point under the cursor, up to both limits", () => {
  for (const at of points) {
    const under = toGraph(start, at);
    let view = start;
    for (const factor of [1.3, 0.5, 1.7, 100, 0.9, 0.0001, 1.1]) {
      view = zoom(view, factor, at);
      assert.ok(view.scale >= MIN_SCALE && view.scale <= MAX_SCALE);
      near(toGraph(view, at), under);
    }
  }
});

test("at a limit nothing moves", () => {
  for (const at of points) {
    const largest = zoom(start, 100, at);
    assert.equal(largest.scale, MAX_SCALE);
    assert.deepEqual(zoom(largest, 1.5, at), largest);
    assert.deepEqual(wheel(largest, event({ ctrlKey: true, deltaY: -50 }), at, screen), largest);
    const smallest = zoom(start, 0.0001, at);
    assert.equal(smallest.scale, MIN_SCALE);
    assert.deepEqual(zoom(smallest, 0.5, at), smallest);
    assert.deepEqual(wheel(smallest, event({ metaKey: true, deltaY: 50 }), at, screen), smallest);
  }
});

test("moving shifts what is on the screen by the distance", () => {
  const moved = move(start, { x: 12, y: -7 });
  assert.equal(moved.scale, start.scale);
  near(toScreen(moved, { x: 100, y: 100 }), { x: 129, y: 19 });
});

test("a pinch and Cmd with the wheel zoom around the cursor", () => {
  for (const key of ["ctrlKey", "metaKey"] as const) {
    for (const at of points) {
      const under = toGraph(start, at);
      const closer = wheel(start, event({ [key]: true, deltaY: -4, deltaX: 9 }), at, screen);
      assert.ok(closer.scale > start.scale);
      near(toGraph(closer, at), under);
      const farther = wheel(start, event({ [key]: true, deltaY: 4 }), at, screen);
      assert.ok(farther.scale < start.scale);
      near(toGraph(farther, at), under);
      // The same way back ends where it began.
      near(wheel(closer, event({ [key]: true, deltaY: 4 }), at, screen).offset, start.offset);
    }
  }
});

test("one event changes the scale by at most a quarter", () => {
  const at = { x: 400, y: 300 };
  for (const deltaMode of [0, 1, 2]) {
    for (const deltaY of [-1000, -120, 120, 1000]) {
      const { scale } = wheel(start, event({ ctrlKey: true, deltaY, deltaMode }), at, screen);
      const ratio = scale / start.scale;
      assert.ok(ratio >= 0.75 && ratio <= 1.25 + 1e-9, `${ratio}`);
      assert.notEqual(ratio, 1);
    }
  }
});

test("the plain wheel moves the view, in pixels, lines and pages", () => {
  const at = { x: 10, y: 20 };
  const moved = (deltaMode: number) => wheel(start, event({ deltaX: 2, deltaY: -3, deltaMode }), at, screen);
  assert.deepEqual(moved(0), { scale: 0.8, offset: { x: 35, y: -51 } });
  assert.deepEqual(moved(1), { scale: 0.8, offset: { x: 5, y: -6 } });
  assert.deepEqual(moved(2), { scale: 0.8, offset: { x: -1563, y: 1746 } });
});

test("a zoom reads lines and pages as more than pixels", () => {
  const at = { x: 400, y: 300 };
  const scaleAfter = (deltaY: number, deltaMode: number) =>
    wheel(start, event({ ctrlKey: true, deltaY, deltaMode }), at, screen).scale;
  assert.equal(scaleAfter(0.5, 1), scaleAfter(8, 0));
  assert.equal(scaleAfter(0.01, 2), scaleAfter(6, 0));
});

test("showing everything fits the area with the margin, centred", () => {
  const area = { x: -100, y: 50, width: 1520, height: 400 };
  const view = fit(area, screen, 20);
  assert.equal(view.scale, 0.5);
  near(toScreen(view, { x: area.x, y: area.y }), { x: 20, y: 200 });
  near(toScreen(view, { x: area.x + area.width, y: area.y + area.height }), { x: 780, y: 400 });
  // The height decides for a tall area.
  assert.equal(fit({ x: 0, y: 0, width: 100, height: 1120 }, screen, 20).scale, 0.5);
});

test("showing everything goes below the smallest scale of a zoom, and never above 1", () => {
  const small = fit({ x: 10, y: 10, width: 100, height: 50 }, screen, 20);
  assert.equal(small.scale, 1);
  near(toScreen(small, { x: 60, y: 35 }), { x: 400, y: 300 });
  assert.equal(fit({ x: 0, y: 0, width: 0, height: 0 }, screen, 20).scale, 1);
  const huge = fit({ x: 0, y: 0, width: 76_000, height: 100 }, screen, 20);
  assert.equal(huge.scale, 0.01);
  near(toScreen(huge, { x: 0, y: 50 }), { x: 20, y: 300 });
  // A screen smaller than the margins still gives a scale that can be drawn.
  assert.ok(fit({ x: 0, y: 0, width: 100, height: 100 }, { width: 30, height: 30 }, 20).scale > 0);
});

test("from below the smallest scale a zoom goes in, and not out or back up at once", () => {
  const far: View = { scale: 0.05, offset: { x: 0, y: 0 } };
  const at = { x: 400, y: 300 };
  assert.deepEqual(zoom(far, 0.8, at), far);
  assert.equal(zoom(far, 1.25, at).scale, 0.0625);
});

// Why: on a narrow screen the graph opens at full card size on the tickets that matter first instead of shrinking all cards unreadably.
test("focus keeps scale 1 on the first card and nearby ones that fit, and counts wholly visible cards", () => {
  const phone = { width: 366, height: 420 };
  const card = (x: number, y: number) => ({ x, y, width: 280, height: 116 });
  const small = [card(0, 0), card(0, 136)];
  assert.deepEqual(focus(small, phone, 24), fit({ x: 0, y: 0, width: 280, height: 252 }, phone, 24));
  assert.equal(inView(small, focus(small, phone, 24), phone), 2);

  // First card is at the bottom right; a distant high-priority card is skipped while a neighbour above fits.
  const first = card(1500, 680);
  const distant = card(0, 0);
  const neighbour = card(1500, 544);
  const more = Array.from({ length: 30 }, (_, i) => card((i % 5) * 300, Math.floor(i / 5) * 136));
  const places = [first, distant, neighbour, ...more];
  const view = focus(places, phone, 24);
  assert.equal(view.scale, 1);
  near(toScreen(view, { x: 1500, y: 544 }), { x: 43, y: 84 });
  near(toScreen(view, { x: 1780, y: 796 }), { x: 323, y: 336 });
  assert.equal(inView(places, view, phone), 2);

  const all = fit({ x: 0, y: 0, width: 1780, height: 796 }, phone, 24);
  assert.ok(all.scale < 0.25);
  assert.equal(inView(places, all, phone), places.length);
});

// Why: on a narrow screen with dependencies, opening on an unlinked card or a single column hides the relationship.
test("openView on a narrow screen frames the highest-priority linked pair and the arrow space between them", () => {
  const phone = { width: 366, height: 420 };
  const card = (x: number, y: number): Point & Size => ({ x, y, width: 280, height: 116 });
  const places = new Map<string, Point & Size>([
    ["A", card(0, 0)],
    ["B", card(376, 0)],
    ["C", card(752, 0)],
    ["L1", card(300, 500)],
    ["L2", card(0, 500)],
    ["L3", card(600, 500)],
  ]);
  const edges = [
    { from: "A", to: "B" },
    { from: "B", to: "C" },
    { from: "A", to: "C" },
  ];
  const keys = ["L1", "A", "C", "B", "L2", "L3"];
  const view = openView({ keys, places, edges, screen: phone, margin: 24, narrow: true });

  assert.equal(view.scale, 318 / 656);
  near(toScreen(view, { x: 0, y: 0 }), { x: 24, y: 210 - 58 * (318 / 656) });
  near(toScreen(view, { x: 656, y: 116 }), { x: 342, y: 210 + 58 * (318 / 656) });
  assert.equal(inView([...places.values()], view, phone), 2);
});

// Why: on a wide screen, large dependency graphs stay at full card size instead of shrinking titles unreadably.
test("openView on a wide screen keeps scale 1 on linked groups when fitting everything would shrink the cards", () => {
  const desktop = { width: 991, height: 593 };
  const card = (x: number, y: number): Point & Size => ({ x, y, width: 280, height: 116 });
  const places = new Map<string, Point & Size>([
    ["G1", card(0, 0)],
    ["G2", card(376, 0)],
    ["G3", card(376, 136)],
    ["G4", card(752, 0)],
    ["H1", card(0, 348)],
    ["H2", card(376, 348)],
    ...Array.from({ length: 12 }, (_, i): [string, Point & Size] => [
      `L${i}`,
      card((i % 4) * 300, 560 + Math.floor(i / 4) * 136),
    ]),
  ]);
  const edges = [
    { from: "G1", to: "G2" },
    { from: "G1", to: "G3" },
    { from: "G2", to: "G4" },
    { from: "H1", to: "H2" },
  ];
  const keys = ["L0", "H1", "G4", "G3", "G1", "G2", "H2", ...Array.from({ length: 11 }, (_, i) => `L${i + 1}`)];
  const view = openView({ keys, places, edges, screen: desktop, margin: 24, narrow: false });

  assert.equal(view.scale, 1);
  assert.deepEqual(view, fit({ x: 0, y: 0, width: 656, height: 464 }, desktop, 24));
  assert.equal(inView([...places.values()], view, desktop), 5);
});

// Why: graphs without dependencies between tickets keep their existing narrow focus and wide fit behaviour, including on 320 px phones.
test("openView without links between tickets opens as before on narrow and wide screens", () => {
  const tinyPhone = { width: 286, height: 420 };
  const phone = { width: 366, height: 420 };
  const desktop = { width: 991, height: 593 };
  const card = (x: number, y: number): Point & Size => ({ x, y, width: 280, height: 116 });
  const entries = Array.from({ length: 20 }, (_, i): [string, Point & Size] => [
    `T-${i}`,
    card((i % 5) * 300, Math.floor(i / 5) * 136),
  ]);
  const places = new Map(entries);
  const keys = entries.map(([key]) => key);
  const ordered = entries.map(([, place]) => place);

  for (const edges of [[], [{ from: "T-0", to: "T-0" }]]) {
    const tiny = openView({ keys, places, edges, screen: tinyPhone, margin: 24, narrow: true });
    assert.deepEqual(tiny, { scale: 1, offset: { x: 3, y: 84 } });
    assert.deepEqual(
      openView({ keys, places, edges, screen: phone, margin: 24, narrow: true }),
      focus(ordered, phone, 24),
    );
    assert.deepEqual(
      openView({ keys, places, edges, screen: desktop, margin: 24, narrow: false }),
      fit(bounds(ordered), desktop, 24),
    );
  }
});

// Why: a high-priority ticket linked only across many columns must not shrink the opening view below readable title scale.
test("openView skips a multi-column dependency span that would make titles unreadable", () => {
  const phone = { width: 366, height: 420 };
  const desktop = { width: 991, height: 593 };
  const card = (x: number, y: number): Point & Size => ({ x, y, width: 280, height: 116 });
  const chain = Array.from({ length: 8 }, (_, i): [string, Point & Size] => [
    `B${i}`,
    card(i * 376, i === 0 ? 136 : 0),
  ]);
  const places = new Map<string, Point & Size>([["A", card(0, 0)], ...chain]);
  const edges = [{ from: "A", to: "B7" }, ...Array.from({ length: 7 }, (_, i) => ({ from: `B${i}`, to: `B${i + 1}` }))];
  const keys = ["A", ...chain.map(([key]) => key)];

  const wide = openView({ keys, places, edges, screen: desktop, margin: 24, narrow: false });
  assert.equal(wide.scale, 1);
  assert.equal(
    inView(
      [places.get("A") as Point & Size, places.get("B0") as Point & Size, places.get("B1") as Point & Size],
      wide,
      desktop,
    ),
    3,
  );

  const narrow = openView({ keys, places, edges, screen: phone, margin: 24, narrow: true });
  assert.equal(narrow.scale, 318 / 656);
  assert.equal(inView([places.get("B0") as Point & Size, places.get("B1") as Point & Size], narrow, phone), 2);

  // Even if no adjacent pair exists at all on a wide screen, titles still open at scale 1 rather than below 0.45.
  const sparse = new Map<string, Point & Size>([
    ["A", card(0, 0)],
    ["B7", card(2632, 0)],
  ]);
  const wideSparse = openView({
    keys: ["A", "B7"],
    places: sparse,
    edges: [{ from: "A", to: "B7" }],
    screen: desktop,
    margin: 24,
    narrow: false,
  });
  assert.equal(wideSparse.scale, 1);
});
