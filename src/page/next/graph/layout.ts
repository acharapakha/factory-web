// Where the cards of the graph stand and how its arrows run: blockers to the left. Pure.
import type { Graph, GraphEdge, GraphNode } from "./model.ts";
import type { Point, Size } from "./view.ts";

const CARD: Size = { width: 280, height: 116 };
/** A ticket that isn't loaded. */
const SMALL: Size = { width: 180, height: 44 };
/** Also the space between two groups, so that they can be told apart. */
const COLUMN_GAP = 96;
const CARD_GAP = 20;
const PASSES = 4;

export type Place = Point & Size;
/** `path`: the `d` of an SVG path. */
export type Line = { readonly edge: GraphEdge; readonly path: string };
export type Layout = { readonly places: ReadonlyMap<string, Place>; readonly lines: readonly Line[] };

// Numbers in keys count by value. Keys that are equal that way, as T-1 and T-01, are ordered by their characters.
const byKey = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true }) || (a < b ? -1 : a > b ? 1 : 0);
const sizeOf = ({ row }: GraphNode) => (row ? CARD : SMALL);

export function layoutOf({ nodes, edges }: Pick<Graph, "nodes" | "edges">): Layout {
  const sorted = nodes.toSorted((a, b) => byKey(a.key, b.key));
  const blocks = new Map(sorted.map(({ key }) => [key, [] as string[]]));
  const linked = new Map(sorted.map(({ key }) => [key, [] as string[]]));
  for (const { from, to } of edges.toSorted((a, b) => byKey(a.from, b.from) || byKey(a.to, b.to))) {
    blocks.get(from)?.push(to);
    linked.get(from)?.push(to);
    linked.get(to)?.push(from);
  }

  // Walk along the arrows. One that leads back to where the walk came from closes a circle and counts the other way.
  const before = new Map(sorted.map(({ key }) => [key, [] as string[]]));
  const after = new Map(sorted.map(({ key }) => [key, [] as string[]]));
  const walked = new Map<string, "open" | "done">();
  /** Every key after all that wait for it. */
  const finished: string[] = [];
  function walk(key: string): void {
    walked.set(key, "open");
    for (const next of blocks.get(key) ?? []) {
      if (next === key) continue;
      const circle = walked.get(next) === "open";
      const [left, right] = circle ? [next, key] : [key, next];
      before.get(right)?.push(left);
      after.get(left)?.push(right);
      if (!walked.has(next)) walk(next);
    }
    walked.set(key, "done");
    finished.push(key);
  }
  for (const { key } of sorted) if (!walked.has(key)) walk(key);

  const column = new Map<string, number>();
  for (const key of finished.toReversed())
    column.set(key, Math.max(0, ...(before.get(key) ?? []).map((each) => (column.get(each) ?? 0) + 1)));

  const grouped = new Set<string>();
  const groups: GraphNode[][] = [];
  const loose: GraphNode[] = [];
  const nodeOf = new Map(sorted.map((node) => [node.key, node]));
  for (const node of sorted) {
    if (!linked.get(node.key)?.length) loose.push(node);
    else if (!grouped.has(node.key)) {
      const keys = new Set([node.key]);
      // A set also yields what is added while it is walked.
      for (const key of keys) for (const other of linked.get(key) ?? []) keys.add(other);
      for (const key of keys) grouped.add(key);
      groups.push([...keys].toSorted(byKey).flatMap((key) => nodeOf.get(key) ?? []));
    }
  }

  const places = new Map<string, Place>();
  let top = 0;
  // The sort is stable, so groups of one size stay in the order of their first keys.
  for (const group of groups.toSorted((a, b) => b.length - a.length)) {
    const columns: GraphNode[][] = [];
    for (const node of group) {
      const at = column.get(node.key) ?? 0;
      columns[at] ??= [];
      columns[at].push(node);
    }
    order(columns, before, after);
    let x = 0;
    let bottom = top;
    for (const cards of columns) {
      let y = top;
      for (const node of cards) {
        places.set(node.key, { x, y, ...sizeOf(node) });
        y += sizeOf(node).height + CARD_GAP;
      }
      x += Math.max(...cards.map((node) => sizeOf(node).width)) + COLUMN_GAP;
      bottom = Math.max(bottom, y - CARD_GAP);
    }
    top = bottom + COLUMN_GAP;
  }

  const across = Math.ceil(Math.sqrt(loose.length));
  for (const [i, node] of loose.entries())
    places.set(node.key, {
      x: (i % across) * (CARD.width + CARD_GAP),
      y: top + Math.floor(i / across) * (CARD.height + CARD_GAP),
      ...sizeOf(node),
    });

  const lines = edges.flatMap((edge) => {
    const from = places.get(edge.from);
    const to = places.get(edge.to);
    return from && to ? { edge, path: curve(from, to) } : [];
  });
  return { places, lines };
}

/** Sorts each column by the average place of the neighbours, in turn from the left and from the right. */
function order(
  columns: GraphNode[][],
  before: ReadonlyMap<string, readonly string[]>,
  after: ReadonlyMap<string, readonly string[]>,
): void {
  const place = new Map<string, number>();
  const note = (cards: readonly GraphNode[]) => {
    for (const [i, { key }] of cards.entries()) place.set(key, i);
  };
  columns.forEach(note);
  for (let pass = 0; pass < PASSES; pass++) {
    const fromLeft = pass % 2 === 0;
    for (const cards of fromLeft ? columns : columns.toReversed()) {
      // A card without a neighbour on this side keeps its place.
      const average = ({ key }: GraphNode) => {
        const others = (fromLeft ? before : after).get(key) ?? [];
        if (!others.length) return place.get(key) ?? 0;
        return others.reduce((sum, other) => sum + (place.get(other) ?? 0), 0) / others.length;
      };
      cards.sort((a, b) => average(a) - average(b));
      note(cards);
    }
  }
}

/**
 * From the right edge of the blocker to the left edge of the ticket that waits, leaving and arriving level. An arrow
 * that runs backwards returns below both cards, so that it doesn't lie on the arrows that run forwards.
 */
function curve(from: Place, to: Place): string {
  const start = { x: from.x + from.width, y: from.y + from.height / 2 };
  const end = { x: to.x, y: to.y + to.height / 2 };
  const forwards = end.x > start.x;
  const reach = forwards ? (end.x - start.x) / 2 : COLUMN_GAP / 2;
  const out = `M ${start.x} ${start.y} C ${start.x + reach} ${start.y}`;
  const into = `${end.x - reach} ${end.y} ${end.x} ${end.y}`;
  if (forwards) return `${out} ${into}`;
  const low = Math.max(from.y + from.height, to.y + to.height) + CARD_GAP / 2;
  return `${out} ${start.x + reach} ${low} ${start.x} ${low} L ${end.x} ${low} C ${end.x - reach} ${low} ${into}`;
}
