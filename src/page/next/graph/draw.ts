// Draws the placed cards and arrows of the graph on a canvas. The caller brings all colours.
import type { PartState } from "../../path.ts";
import { labels } from "../board/model.ts";
import type { NodeState } from "./model.ts";
import { type Point, type Size, toScreen, type View } from "./view.ts";

/** A card at its place in the graph. */
export interface PlacedCard extends Point, Size {
  readonly key: string;
  readonly title?: string;
  readonly state: NodeState;
  readonly paused?: boolean;
  /** The parts of the attempt, as the bar on the board shows them. Absent without an attempt. */
  readonly steps?: readonly (PartState | "current")[];
}

/** An arrow of the graph. Its path arrives level from the left at `to`, where the head is. */
export interface Line {
  readonly path: Path2D;
  readonly to: Point;
  readonly holds: boolean;
  readonly circle: boolean;
}

type Tone = "green" | "blue" | "amber" | "red" | "grey";

export interface Colors {
  readonly ink: string;
  readonly border: string;
  readonly track: string;
  readonly purple: string;
  /** `ink` for stripes, words and arrows, `tint` to fill a card. */
  readonly tones: Readonly<Record<Tone, { readonly ink: string; readonly tint: string }>>;
}

const TONES: Record<NodeState, Tone> = {
  ready: "green",
  working: "blue",
  taken_over: "blue",
  waiting: "grey",
  code_host: "grey",
  owner: "amber",
  blocked: "red",
  failed: "red",
  delivered: "grey",
  unknown: "grey",
};

/** Below this scale the text of a card is too small to read. */
const READABLE = 0.45;
const FONT = "Inter, sans-serif";
const STRIPE = 4;
const PADDING = 12;
const RADIUS = 8;
const HEAD = 8;
/** The least height of a card with a title. */
const TITLED = 72;

/** The title in at most two lines of this width. What doesn't fit ends with "…". */
function linesOf(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const fits = (line: string) => ctx.measureText(line).width <= width;
  let rest = text.trim();
  if (fits(rest)) return [rest];
  let end = rest.length;
  while (end > 1 && !fits(rest.slice(0, end))) end--;
  // Break at a space, or within a word that alone is wider than a line.
  const space = rest.lastIndexOf(" ", end);
  const first = rest.slice(0, space > 0 ? space : end);
  rest = rest.slice(first.length).trim();
  if (fits(rest)) return [first, rest];
  while (rest && !fits(`${rest}…`)) rest = rest.slice(0, -1);
  return [first, `${rest.trimEnd()}…`];
}

function drawArrow(ctx: CanvasRenderingContext2D, { path, to, holds, circle }: Line, { tones }: Colors) {
  const color = tones[holds || circle ? "red" : "grey"].ink;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke(path);
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - HEAD, to.y - HEAD / 2);
  ctx.lineTo(to.x - HEAD, to.y + HEAD / 2);
  ctx.closePath();
  ctx.fill();
}

function drawCard(ctx: CanvasRenderingContext2D, card: PlacedCard, colors: Colors, readable: boolean) {
  const { x, y, width, height, key, state, steps } = card;
  const tone = colors.tones[TONES[state]];
  const left = x + STRIPE + PADDING;
  const room = width - STRIPE - 2 * PADDING;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, RADIUS);
  ctx.fillStyle = tone.tint;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = 1;
  ctx.stroke();
  // The stripe follows the round corners.
  ctx.clip();
  ctx.fillStyle = tone.ink;
  ctx.fillRect(x, y, STRIPE, height);
  ctx.restore();

  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  if (!readable) {
    ctx.fillStyle = colors.ink;
    ctx.font = `600 32px ${FONT}`;
    ctx.fillText(key, left, y + height / 2, room);
    return;
  }

  ctx.font = `600 12px ${FONT}`;
  const word = card.paused
    ? "Paused"
    : state === "code_host"
      ? "Waiting for code host"
      : labels[state === "owner" ? "needs_you" : state];
  const wordWidth = ctx.measureText(word).width;
  ctx.fillStyle = colors.tones.grey.ink;
  ctx.fillText(key, left, y + 18, room - wordWidth - PADDING);
  ctx.fillStyle = tone.ink;
  ctx.fillText(word, left + room - wordWidth, y + 18);

  // The card of a ticket that isn't loaded has no room for one.
  if (height >= TITLED) {
    ctx.font = `600 13px ${FONT}`;
    ctx.fillStyle = colors.ink;
    linesOf(ctx, card.title || "Title unknown", room).forEach((line, index) => {
      ctx.fillText(line, left, y + 42 + index * 19);
    });
  }

  if (!steps) return;
  const gap = 2;
  const part = (room - gap * (steps.length - 1)) / steps.length;
  const bar = (color: string, at: number, length: number) => {
    ctx.fillStyle = color;
    ctx.fillRect(at, y + height - 11, length, 3);
  };
  steps.forEach((step, index) => {
    const at = left + index * (part + gap);
    if (step === "not_reached") return;
    if (step === "done") bar(colors.purple, at, part);
    else if (step === "expected" || step === "unknown" || step === "now") bar(colors.track, at, part);
    else if (step === "current") {
      // Half filled: under way.
      bar(colors.track, at, part);
      bar(colors.purple, at, part / 2);
    } else bar(colors.tones.amber.ink, at, part);
  });
}

/** `screen` is the size of the visible part. What was on the canvas before stays, so the caller clears it. */
export function draw(
  ctx: CanvasRenderingContext2D,
  {
    cards,
    lines,
    view,
    screen,
    colors,
  }: {
    readonly cards: readonly PlacedCard[];
    readonly lines: readonly Line[];
    readonly view: View;
    readonly screen: Size;
    readonly colors: Colors;
  },
) {
  ctx.save();
  ctx.translate(view.offset.x, view.offset.y);
  ctx.scale(view.scale, view.scale);
  for (const line of lines) drawArrow(ctx, line, colors);
  for (const card of cards) {
    const from = toScreen(view, card);
    const to = toScreen(view, { x: card.x + card.width, y: card.y + card.height });
    if (to.x > 0 && to.y > 0 && from.x < screen.width && from.y < screen.height)
      drawCard(ctx, card, colors, view.scale >= READABLE);
  }
  ctx.restore();
}
