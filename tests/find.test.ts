import assert from "node:assert/strict";
import { test } from "node:test";
import { type Found, findIn, hitAfter, moveHit } from "../src/page/find.ts";

const said = (...texts: readonly string[]) => texts.map((text, key) => ({ key, text, cut: false }));
/** The hits of each message in brackets. */
const marked = ({ pieces }: Found) =>
  [...pieces.values()].map((parts) => parts.map(({ text, id }) => (id ? `[${text}]` : text)).join(""));
/** One hit in each of these messages. */
const window = (...keys: readonly number[]) =>
  findIn(
    keys.map((key) => ({ key, text: "TICKET-12", cut: false })),
    "ticket",
  );

test("case makes no difference, and the text keeps its own case and line breaks", () => {
  const found = findIn(said("Read TICKET-12,\nthen read it again.", "No match"), "read");
  assert.deepEqual(marked(found), ["[Read] TICKET-12,\nthen [read] it again.", "No match"]);
  assert.equal(found.hits.length, 2);
});

test("the query is plain text", () => {
  assert.deepEqual(marked(findIn(said("a.* and ab"), ".*")), ["a[.*] and ab"]);
  assert.deepEqual(marked(findIn(said("<b>bold</b>"), "<b>")), ["[<b>]bold</b>"]);
  const signs = "\\^$.*+?()[]{}|-/";
  assert.deepEqual(marked(findIn(said(`x${signs}y`), signs)), [`x[${signs}]y`]);
});

test("spaces around the query don't count", () => {
  assert.deepEqual(marked(findIn(said("run the tests"), "  the \t")), ["run [the] tests"]);
});

test("an empty query leaves each message whole", () => {
  for (const query of ["", "   "]) {
    const found = findIn(said("one\ntwo", ""), query);
    assert.deepEqual(found.hits, []);
    assert.deepEqual([...found.pieces.values()], [[{ text: "one\ntwo" }], [{ text: "" }]]);
  }
});

// Why: a position in a lower-cased copy would be off after a letter such as this one.
test("letters whose lower case has another length don't move the hits", () => {
  const text = "İİ Test 😀 test";
  const found = findIn(said(text), "test");
  assert.deepEqual(marked(found), ["İİ [Test] 😀 [test]"]);
  assert.deepEqual(marked(findIn(said(text), "İ")), ["[İ][İ] Test 😀 test"]);
});

test("hits don't overlap and no piece is empty", () => {
  const found = findIn(said("aaaa", ""), "aa");
  assert.deepEqual(marked(found), ["[aa][aa]", ""]);
  assert.deepEqual(
    [...found.pieces.values()].map((parts) => parts.map(({ text }) => text)),
    [["aa", "aa"], [""]],
  );
});

test("a hit keeps its id when messages come or go and text is added", () => {
  const [first, second] = said("go", "go on, go");
  assert.ok(first && second);
  const before = findIn([first, second], "go").hits;
  assert.equal(new Set(before).size, 3);
  const later = [
    { ...second, text: `${second.text} and go` },
    { key: 2, text: "go", cut: false },
  ];
  assert.deepEqual(findIn(later, "go").hits.slice(0, 2), before.slice(1));
});

test("the current hit stays while it is there", () => {
  const before = window(1, 2);
  const [current] = before.hits;
  assert.equal(hitAfter(before, window(1, 2, 3), current), current);
});

test("a hit that left gives way to the first later one that is still there", () => {
  const before = window(1, 2, 3, 4);
  const now = window(3, 4, 5);
  assert.equal(hitAfter(before, now, before.hits[0]), now.hits[0]);
});

test("without a later one, or without a current hit, the newest is shown", () => {
  const before = window(1, 2);
  const now = window(3, 4);
  assert.equal(hitAfter(before, now, before.hits[0]), now.hits[1]);
  assert.equal(hitAfter(undefined, now, undefined), now.hits[1]);
  assert.equal(hitAfter(undefined, now, before.hits[0]), now.hits[1]);
  assert.equal(hitAfter(before, window(), before.hits[0]), undefined);
});

test("moving goes round at both ends", () => {
  const found = window(1, 2, 3);
  const [first, second, third] = found.hits;
  assert.equal(moveHit(found, first, 1), second);
  assert.equal(moveHit(found, third, 1), first);
  assert.equal(moveHit(found, first, -1), third);
});

test("moving from nowhere starts at an end", () => {
  const found = window(1, 2);
  for (const current of [undefined, "gone"]) {
    assert.equal(moveHit(found, current, 1), found.hits[0]);
    assert.equal(moveHit(found, current, -1), found.hits[1]);
    assert.equal(moveHit(window(), current, 1), undefined);
    assert.equal(moveHit(window(), current, -1), undefined);
  }
});
