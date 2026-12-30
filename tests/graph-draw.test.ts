import assert from "node:assert/strict";
import { test } from "node:test";
import { type Colors, draw, type Line, type PlacedCard } from "../src/page/next/graph/draw.ts";

const tone = (name: string) => ({ ink: `${name}-ink`, tint: `${name}-tint` });
const colors: Colors = {
  ink: "ink",
  border: "border",
  track: "track",
  purple: "purple",
  tones: { green: tone("green"), blue: tone("blue"), orange: tone("orange"), red: tone("red"), grey: tone("grey") },
};
const screen = { width: 800, height: 600 };

/** What is drawn: each text and each filled or stroked shape, with its colour. A letter is 10 wide. */
function record(cards: PlacedCard[], lines: Line[] = [], scale = 1) {
  const texts: { text: string; color: string }[] = [];
  const fills: string[] = [];
  const strokes: string[] = [];
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    measureText: (text: string) => ({ width: text.length * 10 }),
    fillText(text: string) {
      texts.push({ text, color: this.fillStyle });
    },
    fill() {
      fills.push(this.fillStyle);
    },
    fillRect() {
      fills.push(this.fillStyle);
    },
    stroke() {
      strokes.push(this.strokeStyle);
    },
    save() {},
    restore() {},
    translate() {},
    scale() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    roundRect() {},
    clip() {},
  };
  draw(ctx as unknown as CanvasRenderingContext2D, {
    cards,
    lines,
    view: { scale, offset: { x: 0, y: 0 } },
    screen,
    colors,
  });
  return { texts, fills, strokes, words: texts.map(({ text }) => text) };
}

const card = (extra: Partial<PlacedCard> = {}): PlacedCard => ({
  x: 0,
  y: 0,
  width: 228,
  height: 96,
  key: "TICKET-12",
  title: "Short",
  presentation: { word: "Ready", tone: "green" },
  ...extra,
});

test("a long title takes two lines and then ends with an ellipsis", () => {
  // A line has room for 20 letters.
  const { words } = record([card({ title: "one two three four five six seven eight nine ten eleven" })]);
  assert.deepEqual(words, ["TICKET-12", "Ready", "one two three four", "five six seven eigh…"]);
  assert.deepEqual(record([card({ title: "x".repeat(50) })]).words.slice(2), ["x".repeat(20), `${"x".repeat(19)}…`]);
  assert.deepEqual(record([card({ title: "one two three four five" })]).words.slice(2), ["one two three four", "five"]);
});

test("each state has its colour on the stripe, the tint and the word", () => {
  const states = [
    ["Ready", "green"],
    ["Working", "blue"],
    ["Waiting for checks", "grey"],
    ["Check failed", "red"],
    ["Silent", "orange"],
    ["Stopped", "orange"],
  ] as const;
  for (const [word, tone] of states) {
    const { fills, texts } = record([card({ presentation: { word, tone } })]);
    assert.deepEqual(fills, [`${tone}-tint`, `${tone}-ink`], word);
    assert.deepEqual(texts[1], { text: word, color: `${tone}-ink` });
  }
});

test("the steps of an attempt make a bar", () => {
  const { fills } = record([card({ steps: ["done", "current", "expected", "stuck", "not_reached"] })]);
  assert.deepEqual(fills.slice(2), ["purple", "track", "purple", "track", "orange-ink"]);
});

test("an arrow is red while it holds up or is in a circle, and grey otherwise", () => {
  const line = (holds: boolean, circle: boolean): Line => ({
    path: {} as Path2D,
    to: { x: 100, y: 0 },
    holds,
    circle,
  });
  const { strokes, fills } = record([], [line(true, false), line(false, true), line(false, false)]);
  const expected = ["red-ink", "red-ink", "grey-ink"];
  assert.deepEqual(strokes, expected);
  assert.deepEqual(fills, expected);
});

test("a low card has no title", () => {
  assert.deepEqual(record([card({ height: 44 })]).words, ["TICKET-12", "Ready"]);
});

test("at a small scale a card keeps its key and state visible", () => {
  const { words, fills } = record([card({ steps: ["done"] })], [], 0.44);
  assert.deepEqual(words, ["TICKET-12", "Ready"]);
  assert.deepEqual(fills, ["green-tint", "green-ink"]);
  assert.equal(record([card()], [], 0.45).words.length, 3);
});

test("a card outside the visible part isn't drawn", () => {
  const outside = [card({ x: 800 }), card({ x: -228 }), card({ y: 600 }), card({ y: -96 })];
  assert.deepEqual(record(outside).words, []);
  assert.deepEqual(record(outside).fills, []);
  assert.equal(record([card({ x: 799 })]).words.length, 3);
  // Zoomed out, what was beyond the edge is visible.
  assert.deepEqual(record([card({ x: 800 })], [], 0.5).words, ["TICKET-12", "Ready", "Short"]);
});

test("a blocker outside the board rows has a neutral fill and no state label or stripe", () => {
  const { presentation: _, ...node } = card({ height: 44 });
  for (const scale of [1, 0.44]) {
    const { words, fills } = record([node], [], scale);
    assert.deepEqual(words, ["TICKET-12"]);
    assert.deepEqual(fills, ["grey-tint"]);
  }
});
