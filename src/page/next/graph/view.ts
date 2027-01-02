// The view of the graph: a point of the graph stands on the screen at `point * scale + offset`.
// Points on the screen count from the top left corner of the area that shows the graph.

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type View = { scale: number; offset: Point };
export type Link = { readonly from: string; readonly to: string };
/** What is read of a `WheelEvent`. */
export type Wheel = Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "ctrlKey" | "metaKey">;

export const MIN_SCALE = 0.15;
export const MAX_SCALE = 2;
/** Below this scale the text of a card is too small to read. */
export const READABLE = 0.45;

const WIDE_OPEN_SCALE = 0.7;
const LINE_PIXELS = 16;
const ZOOM_PER_PIXEL = 0.01;
// A quarter more, and the same way back.
const LARGEST_STEP = 1.25;

const within = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));

export function toScreen({ scale, offset }: View, point: Point): Point {
  return { x: point.x * scale + offset.x, y: point.y * scale + offset.y };
}

export function toGraph({ scale, offset }: View, point: Point): Point {
  return { x: (point.x - offset.x) / scale, y: (point.y - offset.y) / scale };
}

export function move({ scale, offset }: View, distance: Point): View {
  return { scale, offset: { x: offset.x + distance.x, y: offset.y + distance.y } };
}

/** Zooms so that what is under `at` stays there. */
export function zoom(view: View, factor: number, at: Point): View {
  // `fit` may have gone below the smallest scale. From there a zoom only goes in.
  const scale = within(view.scale * factor, Math.min(MIN_SCALE, view.scale), MAX_SCALE);
  if (scale === view.scale) return view;
  const ratio = scale / view.scale;
  return {
    scale,
    offset: { x: at.x - (at.x - view.offset.x) * ratio, y: at.y - (at.y - view.offset.y) * ratio },
  };
}

export function bounds(places: readonly (Point & Size)[]): Point & Size {
  if (!places.length) return { x: 0, y: 0, width: 0, height: 0 };
  const x = Math.min(...places.map((p) => p.x));
  const y = Math.min(...places.map((p) => p.y));
  return {
    x,
    y,
    width: Math.max(...places.map((p) => p.x + p.width)) - x,
    height: Math.max(...places.map((p) => p.y + p.height)) - y,
  };
}

/**
 * Centres the whole area at the largest scale at which it fits with the margin, never above 1. A large area goes below
 * the smallest scale of a zoom.
 */
export function fit(area: Point & Size, screen: Size, margin: number): View {
  const scaleFor = (room: number, length: number) => (length > 0 ? Math.max(1, room - 2 * margin) / length : 1);
  const scale = Math.min(1, scaleFor(screen.width, area.width), scaleFor(screen.height, area.height));
  return {
    scale,
    offset: {
      x: screen.width / 2 - (area.x + area.width / 2) * scale,
      y: screen.height / 2 - (area.y + area.height / 2) * scale,
    },
  };
}

/**
 * Centres everything at scale 1 when it fits, and otherwise centres the first place with any others that fit beside it
 * within the margin at scale 1.
 */
export function focus(places: readonly (Point & Size)[], screen: Size, margin: number): View {
  const first = places[0];
  if (!first) return fit(bounds(places), screen, margin);
  const all = fit(bounds(places), screen, margin);
  if (all.scale >= 1) return all;
  let box = first;
  const maxWidth = Math.max(first.width, screen.width - 2 * margin);
  const maxHeight = Math.max(first.height, screen.height - 2 * margin);
  for (const place of places.slice(1)) {
    const next = bounds([box, place]);
    if (next.width <= maxWidth && next.height <= maxHeight) box = next;
  }
  return {
    scale: 1,
    offset: {
      x: screen.width / 2 - (box.x + box.width / 2),
      y: screen.height / 2 - (box.y + box.height / 2),
    },
  };
}

/**
 * The view when the graph opens. Without links between tickets it opens as before: focused on a narrow screen and
 * fitted on a wide one. With links it frames the first priority ticket whose closest linked neighbour fits at a
 * readable scale, adding more cards only while everything shown stays at scale 1.
 */
export function openView({
  keys,
  places,
  edges,
  screen,
  margin,
  narrow,
}: {
  readonly keys: readonly string[];
  readonly places: ReadonlyMap<string, Point & Size>;
  readonly edges: readonly Link[];
  readonly screen: Size;
  readonly margin: number;
  readonly narrow: boolean;
}): View {
  const allKeys = [...new Set([...keys, ...places.keys()])].filter((key) => places.has(key));
  const ordered = allKeys.flatMap((key) => places.get(key) ?? []);
  const linked = new Map<string, Set<string>>();
  for (const { from, to } of edges) {
    if (from === to || !places.has(from) || !places.has(to)) continue;
    if (!linked.has(from)) linked.set(from, new Set());
    if (!linked.has(to)) linked.set(to, new Set());
    linked.get(from)?.add(to);
    linked.get(to)?.add(from);
  }
  const linkedKeys = allKeys.filter((key) => linked.has(key));
  if (!linkedKeys.length) return narrow ? focus(ordered, screen, margin) : fit(bounds(ordered), screen, margin);

  const pairs = linkedKeys.map((first) => {
    const firstPlace = places.get(first) as Point & Size;
    const neighbours = allKeys.filter((key) => linked.get(first)?.has(key));
    let second = neighbours[0] as string;
    let pair = bounds([firstPlace, places.get(second) as Point & Size]);
    let scale = fit(pair, screen, margin).scale;
    for (const other of neighbours.slice(1)) {
      const candidate = bounds([firstPlace, places.get(other) as Point & Size]);
      const next = fit(candidate, screen, margin).scale;
      if (next > scale + 1e-9) {
        second = other;
        pair = candidate;
        scale = next;
      }
    }
    return { first, second, pair, scale };
  });

  const target = narrow ? READABLE : 1;
  const chosen =
    pairs.find(({ scale }) => scale >= target) ??
    pairs.reduce((best, each) => (each.scale > best.scale + 1e-9 ? each : best));
  if (!narrow && chosen.scale < WIDE_OPEN_SCALE) return focus(ordered, screen, margin);

  const all = fit(bounds(ordered), screen, margin);
  if (all.scale >= 1) return all;
  if (chosen.pair.width > screen.width - 2 * margin || chosen.pair.height > screen.height - 2 * margin)
    return fit(chosen.pair, screen, margin);

  const group = new Set([chosen.first]);
  // A set also yields what is added while it is walked.
  for (const key of group) for (const next of linked.get(key) ?? []) group.add(next);

  const rest = [
    ...allKeys.filter((key) => key !== chosen.first && key !== chosen.second && group.has(key)),
    ...allKeys.filter((key) => !group.has(key) && linked.has(key)),
    ...allKeys.filter((key) => !linked.has(key)),
  ].flatMap((key) => places.get(key) ?? []);

  return focus([chosen.pair, ...rest], screen, margin);
}

export function inView(places: readonly (Point & Size)[], view: View, screen: Size): number {
  return places.filter((place) => {
    const from = toScreen(view, place);
    const to = toScreen(view, { x: place.x + place.width, y: place.y + place.height });
    return from.x >= -1 && from.y >= -1 && to.x <= screen.width + 1 && to.y <= screen.height + 1;
  }).length;
}

/**
 * The view after a wheel event at `at`. With Ctrl, which a pinch on a trackpad also sets, or Cmd it zooms.
 * Otherwise it moves. `screen` is the length of a page, for a wheel that counts in pages.
 */
export function wheel(view: View, event: Wheel, at: Point, screen: Size): View {
  // `deltaMode` is 0 for pixels, 1 for lines and 2 for pages.
  const pixels = (delta: number, page: number) => delta * ([1, LINE_PIXELS, page][event.deltaMode] ?? 1);
  const x = pixels(event.deltaX, screen.width);
  const y = pixels(event.deltaY, screen.height);
  if (!event.ctrlKey && !event.metaKey) return move(view, { x: -x, y: -y });
  return zoom(view, within(Math.exp(-y * ZOOM_PER_PIXEL), 1 / LARGEST_STEP, LARGEST_STEP), at);
}
