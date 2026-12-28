import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutOf } from "../src/page/next/graph/layout.ts";
import type { GraphEdge, GraphNode } from "../src/page/next/graph/model.ts";

/** A node whose ticket is loaded. The layout reads of a row only that there is one. */
const card = (key: string): GraphNode => ({ key, state: "ready", row: {} as NonNullable<GraphNode["row"]> });

/** `arrows` as `blocker>waiting`. A key that only an arrow names is a loaded ticket too. */
function graph(arrows: readonly string[], loose: readonly string[] = []) {
  const edges: GraphEdge[] = arrows.map((arrow) => {
    const [from = "", to = ""] = arrow.split(">");
    return { from, to, holds: true, circle: false };
  });
  return { nodes: [...new Set([...edges.flatMap(({ from, to }) => [from, to]), ...loose])].map(card), edges };
}

/** The layout, after the check that no two cards overlap. */
function layout(input: ReturnType<typeof graph>) {
  const result = layoutOf(input);
  assert.equal(result.places.size, input.nodes.length);
  const places = [...result.places];
  for (const [i, [key, a]] of places.entries())
    for (const [other, b] of places.slice(i + 1))
      assert.ok(
        a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
        `${key} overlaps ${other}`,
      );
  const at = (key: string) => {
    const place = result.places.get(key);
    assert.ok(place, key);
    return place;
  };
  return { ...result, at };
}

test("a chain reads from left to right, with a soft curve from edge to edge", () => {
  const { at, lines } = layout(graph(["A>B", "B>C"]));
  assert.deepEqual(at("A"), { x: 0, y: 0, width: 280, height: 116 });
  assert.deepEqual(at("B"), { x: 376, y: 0, width: 280, height: 116 });
  assert.equal(at("C").x, 752);
  assert.deepEqual(
    lines.map(({ path }) => path),
    ["M 280 58 C 328 58 328 58 376 58", "M 656 58 C 704 58 704 58 752 58"],
  );
});

test("a ticket stands to the right of its furthest blocker", () => {
  const { at } = layout(graph(["A>B", "B>C", "A>C"]));
  assert.ok(at("C").x > at("B").x);
});

test("one ticket that blocks three has them in one column", () => {
  const { at } = layout(graph(["A>B", "A>C", "A>D"]));
  assert.deepEqual(
    ["B", "C", "D"].map((key) => [at(key).x, at(key).y]),
    [
      [376, 0],
      [376, 136],
      [376, 272],
    ],
  );
});

test("a node of a ticket that isn't loaded is small", () => {
  const input = graph(["A>B"]);
  const { at, lines } = layout({ ...input, nodes: [{ key: "A", state: "unknown" }, card("B")] });
  assert.deepEqual(at("A"), { x: 0, y: 0, width: 180, height: 44 });
  assert.equal(at("B").x, 276);
  assert.equal(lines[0]?.path, "M 180 22 C 228 22 228 58 276 58");
});

test("separate groups stay together, the largest at the top, and tickets without arrows are a grid below", () => {
  const loose = ["L-1", "L-2", "L-3", "L-4", "L-5"];
  const { at } = layout(graph(["A>B", "C>D", "C>E"], loose));
  const bottom = (keys: string[]) => Math.max(...keys.map((key) => at(key).y + at(key).height));
  const top = (keys: string[]) => Math.min(...keys.map((key) => at(key).y));
  assert.equal(at("C").y, 0);
  assert.ok(bottom(["C", "D", "E"]) < top(["A", "B"]));
  assert.ok(bottom(["A", "B"]) < top(loose));
  assert.deepEqual(
    loose.map((key) => [at(key).x, at(key).y - top(loose)]),
    [
      [0, 0],
      [300, 0],
      [600, 0],
      [0, 136],
      [300, 136],
    ],
  );
});

test("a circle is placed with one arrow backwards", () => {
  const { at } = layout(graph(["A>B", "B>C", "C>A", "C>D"]));
  const backwards = ["A>B", "B>C", "C>A", "C>D"].filter((arrow) => {
    const [from = "", to = ""] = arrow.split(">");
    return at(from).x >= at(to).x;
  });
  assert.deepEqual(backwards, ["C>A"]);
});

test("the arrow that runs backwards returns below the cards", () => {
  const { lines } = layout(graph(["A>B", "B>C", "C>A"]));
  assert.equal(
    lines.find(({ edge }) => edge.from === "C")?.path,
    "M 1032 58 C 1080 58 1080 126 1032 126 L 0 126 C -48 126 -48 58 0 58",
  );
});

test("the order within a column uncrosses arrows", () => {
  // In the order of the keys, C would stand above D and the two arrows would cross.
  const { at } = layout(graph(["R>A", "R>B", "A>D", "B>C"]));
  assert.ok(at("A").y < at("B").y);
  assert.ok(at("D").y < at("C").y);
});

test("an empty graph has no places and no lines", () => {
  assert.deepEqual(layoutOf({ nodes: [], edges: [] }), { places: new Map(), lines: [] });
});

test("the same graph in another order gets the same places", () => {
  const input = graph(["A>B", "B>C", "C>A", "A>D", "E>D", "F>G"], ["H", "I"]);
  const other = { nodes: input.nodes.toReversed(), edges: input.edges.toReversed() };
  assert.deepEqual(layout(other).places, layout(input).places);
});

test("keys that differ only in a leading zero keep one order", () => {
  const input = graph([], ["T-1", "T-01"]);
  assert.deepEqual(layout({ ...input, nodes: input.nodes.toReversed() }).places, layout(input).places);
});

test("200 tickets are placed, each to the right of its blockers", () => {
  // Chains, fans and joins in several groups, and some tickets without arrows.
  const arrows = Array.from({ length: 160 }, (_, i) => i)
    .filter((i) => i % 40 !== 0)
    .flatMap((i) => [`T-${i - 1}>T-${i}`, ...(i % 3 === 0 && i % 40 > 7 ? [`T-${i - 7}>T-${i}`] : [])]);
  const input = graph(
    arrows,
    Array.from({ length: 200 }, (_, i) => `T-${i}`),
  );
  const { at, lines } = layout(input);
  assert.equal(input.nodes.length, 200);
  assert.equal(lines.length, arrows.length);
  for (const { from, to } of input.edges) assert.ok(at(from).x + at(from).width < at(to).x, `${from}>${to}`);
});
