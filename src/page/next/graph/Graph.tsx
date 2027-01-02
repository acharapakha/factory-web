// The tickets of the board as cards with arrows on a canvas that can be moved and zoomed.
import { useEffect, useRef, useState } from "react";
import type { LaneRow } from "../../lanes.ts";
import { segmentsOf } from "../../segments.ts";
import { Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { type Colors, draw, type PlacedCard } from "./draw.ts";
import { type Layout, layoutOf } from "./layout.ts";
import { focusOrder, type Graph, graphOf } from "./model.ts";
import { bounds, fit, inView, move, openView, type Point, toGraph, type View, wheel, zoom } from "./view.ts";
import "./graph.css";

/** Around the graph when everything is in view. */
const MARGIN = 24;
/** A pointer that moved less than this has clicked. */
const CLICK = 5;
const STEP = 1.25;
const LEGEND = {
  green: "Ready or delivered",
  blue: "Working or taken over",
  orange: "Silent or stopped",
  red: "Failed, stuck or critical approval",
  grey: "Waiting or other states",
};

interface Scene {
  readonly cards: readonly PlacedCard[];
  readonly priority: readonly string[];
  readonly lines: Layout["lines"];
  readonly edges: Graph["edges"];
  readonly places: Layout["places"];
  readonly sought: string;
  /** All that shows, as text, to tell whether anything changed. */
  readonly drawn: string;
}

/** The parts of the graph on a canvas element. It draws at most once a frame, and only when asked to. */
function canvasOf(canvas: HTMLCanvasElement, legend: HTMLElement, onCount: (shown: number | undefined) => void) {
  let scene: Scene | undefined;
  let colors: Colors | undefined;
  let view: View | undefined;
  let mode: "open" | "all" | "placed" = "open";
  let frame = 0;
  let reported: number | undefined;

  const phone = () => matchMedia("(max-width:760px)").matches;
  const screen = () => ({ width: canvas.clientWidth, height: canvas.clientHeight });
  const fitted = (): View => fit(bounds([...(scene?.places.values() ?? [])]), screen(), MARGIN);
  const initial = (): View =>
    openView({
      keys: scene?.priority ?? [],
      places: scene?.places ?? new Map(),
      edges: scene?.edges ?? [],
      screen: screen(),
      margin: MARGIN,
      narrow: phone(),
    });
  /** A canvas takes no `var()` and no `light-dark()`, so the browser resolves them first. */
  function readColors(): Colors {
    const resolved = (name: string) => {
      canvas.style.color = `var(${name})`;
      return getComputedStyle(canvas).color;
    };
    const tone = (name: keyof typeof LEGEND) => {
      const { color, backgroundColor } = getComputedStyle(legend.querySelector(`.${name}`) as Element);
      return { ink: color, tint: backgroundColor };
    };
    return {
      ink: resolved("--ink"),
      border: resolved("--border"),
      track: resolved("--track"),
      purple: resolved("--purple"),
      tones: {
        green: tone("green"),
        blue: tone("blue"),
        orange: tone("orange"),
        red: tone("red"),
        grey: tone("grey"),
      },
    };
  }
  function paint() {
    frame = 0;
    const size = screen();
    // A hidden page has no size.
    if (!scene || !size.width || !size.height) return;
    const ratio = devicePixelRatio;
    const width = Math.round(size.width * ratio);
    const height = Math.round(size.height * ratio);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    colors ??= readColors();
    if (mode === "open") view = initial();
    else if (mode === "all") view = fitted();
    const { places, edges, cards } = scene;
    const lines = scene.lines.flatMap(({ edge, path }, i) => {
      const to = places.get(edge.to);
      const { holds, circle } = edges[i] ?? edge;
      return to ? { path: new Path2D(path), to: { x: to.x, y: to.y + to.height / 2 }, holds, circle } : [];
    });
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);
    draw(ctx, { cards, lines, view: view as View, screen: size, colors });
    const count = phone() ? inView(cards, view as View, size) : cards.length;
    const next = count < cards.length ? count : undefined;
    if (next !== reported) {
      reported = next;
      onCount(next);
    }
  }
  const schedule = () => {
    frame ||= requestAnimationFrame(paint);
  };
  /** A move or zoom by the owner. From then on the view stays where it was put. */
  function change(next: (view: View) => View) {
    if (!view) return;
    const updated = next(view);
    if (updated.scale === view.scale && updated.offset.x === view.offset.x && updated.offset.y === view.offset.y)
      return;
    view = updated;
    mode = "placed";
    schedule();
  }
  return {
    schedule,
    change,
    screen,
    /** A new answer that says the same draws nothing. New search or filters open a fresh view. */
    show(next: Scene) {
      const changed = next.drawn !== scene?.drawn;
      // The view may be far from where the cards now are.
      if (next.sought !== scene?.sought) mode = "open";
      scene = next;
      if (changed) schedule();
    },
    repaint() {
      colors = undefined;
      schedule();
    },
    fitAll() {
      mode = "all";
      schedule();
    },
    zoomBy(factor: number) {
      const { width, height } = screen();
      change((view) => zoom(view, factor, { x: width / 2, y: height / 2 }));
    },
    cardAt(at: Point) {
      if (!view) return;
      const { x, y } = toGraph(view, at);
      return scene?.cards.find((c) => x >= c.x && x <= c.x + c.width && y >= c.y && y <= c.y + c.height)?.key;
    },
    stop: () => cancelAnimationFrame(frame),
  };
}

/** Moving, pinching, the wheel and clicks. React's `onWheel` couldn't stop the page from zooming. */
function listen(
  canvas: HTMLCanvasElement,
  graph: ReturnType<typeof canvasOf>,
  /** What a click at a point does. Nothing where it opens nothing. */
  clickAt: (at: Point) => (() => void) | undefined,
) {
  const pointers = new Map<number, Point>();
  let travelled = 0;
  let pinched = 1;
  const stop = new AbortController();
  const on = <K extends keyof HTMLElementEventMap>(type: K, handle: (event: HTMLElementEventMap[K]) => void) =>
    canvas.addEventListener(type, handle, { passive: false, signal: stop.signal });
  const at = ({ clientX, clientY }: { clientX: number; clientY: number }): Point => {
    const { left, top } = canvas.getBoundingClientRect();
    return { x: clientX - left, y: clientY - top };
  };
  /** The middle of all pointers and their mean distance from it. */
  function held() {
    const all = [...pointers.values()];
    const x = all.reduce((sum, p) => sum + p.x, 0) / all.length;
    const y = all.reduce((sum, p) => sum + p.y, 0) / all.length;
    return { x, y, spread: all.reduce((sum, p) => sum + Math.hypot(p.x - x, p.y - y), 0) / all.length };
  }

  on("wheel", (event) => {
    event.preventDefault();
    graph.change((view) => wheel(view, event, at(event), graph.screen()));
  });
  on("pointerdown", (event) => {
    if (event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    travelled = pointers.size ? CLICK : 0;
    pointers.set(event.pointerId, at(event));
  });
  on("pointermove", (event) => {
    const point = at(event);
    if (!pointers.has(event.pointerId)) {
      canvas.style.cursor = clickAt(point) ? "pointer" : "";
      return;
    }
    const before = held();
    const last = pointers.get(event.pointerId) as Point;
    pointers.set(event.pointerId, point);
    travelled += Math.hypot(point.x - last.x, point.y - last.y);
    // A shaky click moves nothing.
    if (travelled < CLICK) return;
    const now = held();
    graph.change((view) => {
      const moved = move(view, { x: now.x - before.x, y: now.y - before.y });
      return before.spread ? zoom(moved, now.spread / before.spread, now) : moved;
    });
  });
  on("pointerup", (event) => {
    if (!pointers.delete(event.pointerId) || pointers.size || travelled >= CLICK) return;
    clickAt(at(event))?.();
  });
  on("pointercancel", (event) => pointers.delete(event.pointerId));
  // Safari says a pinch on a trackpad with these events and not with a wheel. With fingers on it, pointers say it.
  for (const type of ["gesturestart", "gesturechange"])
    on(type as "wheel", (event) => {
      event.preventDefault();
      const { scale } = event as unknown as { scale: number };
      if (type === "gesturechange" && !pointers.size) graph.change((view) => zoom(view, scale / pinched, at(event)));
      pinched = scale;
    });
  return () => stop.abort();
}

export default function GraphView({
  rows,
  shown,
  sought,
  tickets,
  answered,
  open,
}: {
  rows: readonly LaneRow[];
  /** The rows that search and filters leave. Absent without them. */
  shown: readonly LaneRow[] | undefined;
  /** The search and filters, as text. New ones bring everything into view. */
  sought: string;
  tickets: Parameters<typeof graphOf>[1];
  /** Whether no list of the tracker is awaited any more: it came, or it failed. */
  answered: boolean;
  open: (itemId: string) => void;
}) {
  const { nodes, edges } = graphOf(rows, tickets, shown);
  const { places, lines } = layoutOf({ nodes, edges });
  const cards = nodes.flatMap(({ key, title, row, presentation }): PlacedCard | [] => {
    const place = places.get(key);
    const steps = segmentsOf(row?.card?.path)?.parts.map(({ part, current }) =>
      current && row?.agentWork?.state === "working" ? "current" : part.state,
    );
    return place
      ? {
          ...place,
          key,
          ...(title !== undefined && { title }),
          ...(presentation && { presentation }),
          ...(steps && { steps }),
        }
      : [];
  });
  const priority = focusOrder(nodes).map(({ key }) => key);
  const drawn = JSON.stringify([sought, cards, edges, answered]);

  const [shownCount, setShownCount] = useState<number>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const legend = useRef<HTMLUListElement>(null);
  const graph = useRef<ReturnType<typeof canvasOf>>(null);
  // The listeners live as long as the canvas, and read the latest cards here.
  const opens = useRef<(key: string) => (() => void) | undefined>(undefined);
  opens.current = (key) => {
    const itemId = nodes.find((node) => node.key === key)?.row?.card?.itemId;
    return itemId === undefined ? undefined : () => open(itemId);
  };

  useEffect(() => {
    const element = canvas.current as HTMLCanvasElement;
    const made = canvasOf(element, legend.current as HTMLUListElement, setShownCount);
    graph.current = made;
    const unlisten = listen(element, made, (at) => {
      const key = made.cardAt(at);
      return key === undefined ? undefined : opens.current?.(key);
    });
    const size = new ResizeObserver(made.schedule);
    size.observe(element);
    const theme = new MutationObserver(made.repaint);
    theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    document.fonts.ready.then(made.schedule);
    return () => {
      unlisten();
      size.disconnect();
      theme.disconnect();
      made.stop();
    };
  }, []);
  useEffect(() => graph.current?.show({ cards, priority, lines, edges, places, sought, drawn }));

  return (
    <div className="graph">
      <div className="row wrap">
        <ul className="graphLegend row wrap small" ref={legend}>
          {Object.entries(LEGEND).map(([tone, name]) => (
            <li key={tone} className="row">
              <i className={tone} />
              {name}
            </li>
          ))}
        </ul>
        <span className="grow" />
        {shownCount !== undefined && shownCount < cards.length && (
          <span className="small" role="status">
            {shownCount} of {cards.length} shown
          </span>
        )}
        <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => graph.current?.zoomBy(STEP)}>
          +
        </button>
        <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => graph.current?.zoomBy(1 / STEP)}>
          −
        </button>
        <button type="button" onClick={() => graph.current?.fitAll()}>
          <Icon name="expand" />
          Show everything
        </button>
      </div>
      {!tickets && answered && <Notice>The links between the tickets are unknown.</Notice>}
      <div className="graphArea surface">
        <canvas ref={canvas} role="img" aria-label="Graph of the tickets. The list shows the same tickets." />
        {!cards.length && (
          <p>Delivered tickets are shown only where another ticket waits for them. The list shows all of them.</p>
        )}
      </div>
    </div>
  );
}
