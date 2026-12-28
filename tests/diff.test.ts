import assert from "node:assert/strict";
import { test } from "node:test";
import { readDiff } from "../src/page/diff.ts";

const begins = (name: string) => `diff --git a/${name} b/${name}`;
/** The rows at which a file begins, with its number. */
const starts = (lines: readonly string[]) =>
  readDiff(lines).rows.flatMap(({ file }, row) => (file === undefined ? [] : [[row, file]]));

// Why: Git writes a file that becomes a link as a deleted and a new one. The server counts it once, so the page must too.
test("a file that changes its kind is listed once, with both parts shown", () => {
  const lines = [begins("x"), "deleted file mode 100644", begins("x"), "new file mode 120000"];
  const { rows, files } = readDiff(lines);
  assert.deepEqual(files, ["x"]);
  assert.deepEqual(
    rows.map(({ text }) => text),
    lines,
  );
  assert.deepEqual(starts(lines), [[0, 1]]);
});

test("the numbers of the files have no gap after a repeated one", () => {
  const lines = [begins("x"), begins("x"), begins("y")];
  assert.deepEqual(readDiff(lines).files, ["x", "y"]);
  assert.deepEqual(starts(lines), [
    [0, 1],
    [2, 2],
  ]);
});

test("a marked line repeats like any other, and names with spaces stay apart", () => {
  const marked = `!${begins("x")}`;
  assert.deepEqual(readDiff([marked, marked]).files, ["x"]);
  // The server compares whole lines, so it counts these as two.
  assert.deepEqual(starts([begins("x"), marked, begins("x")]), [
    [0, 1],
    [1, 2],
  ]);
  assert.deepEqual(readDiff([begins("a b"), begins("a c"), begins("a b")]).files, ["a b", "a c"]);
});

test("names after a repeated first line are no added or removed code", () => {
  const { rows } = readDiff([
    begins("x"),
    "@@ -1 +0,0 @@",
    "-old",
    begins("x"),
    "--- a/x",
    "+++ b/x",
    "@@ -0,0 +1 @@",
    "+new",
  ]);
  assert.deepEqual(
    rows.map(({ sign }) => sign),
    [undefined, "@", "-", undefined, undefined, undefined, "@", "+"],
  );
});

// Why: the owner has to know which files they have not seen before they decide elsewhere.
test("the files whose content is not in the change are named", () => {
  const file = (name: string) => [`diff --git a/${name} b/${name}`, "index 1..2 100644"];
  const hidden = "BINARY FILE: Git takes this file as binary. ITS CONTENT IS NOT SHOWN.";
  const { binary } = readDiff([
    ...file("logo.png"),
    hidden,
    ...file("a.ts"),
    "@@ -1 +1 @@",
    "-a",
    "+b",
    ...file("b.ico"),
    hidden,
  ]);
  assert.deepEqual(binary, ["logo.png", "b.ico"]);
});

test("each file counts its added and removed lines, with both parts of one file together", () => {
  const { counts } = readDiff([
    begins("x"),
    "--- a/x",
    "+++ b/x",
    "@@ -1 +1,2 @@",
    "-old",
    "+new",
    "!+hidden\\t",
    begins("y"),
    "deleted file mode 100644",
    begins("x"),
    "@@ -0,0 +1 @@",
    "+more",
  ]);
  assert.deepEqual(counts, [
    { added: 3, removed: 1 },
    { added: 0, removed: 0 },
  ]);
});
