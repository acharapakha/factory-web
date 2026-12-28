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

/** Each row as its old and its new number. */
const numbers = (lines: readonly string[]) => readDiff(lines).rows.map((row) => [row.old, row.new]);
/** The lines that only repeat the name of their file. */
const repeated = (lines: readonly string[]) => readDiff(lines).rows.flatMap((row) => (row.repeated ? [row.text] : []));
const none = [undefined, undefined];

test("a kept line has both numbers, a removed one only the old and an added one only the new", () => {
  const lines = [begins("x"), "@@ -12,2 +12,3 @@ function f() {", " kept", "-old", "+new", "+more"];
  assert.deepEqual(numbers(lines), [none, none, [12, 12], [13, undefined], [undefined, 13], [undefined, 14]]);
});

test("every @@ starts its own numbers, also with one line and with hidden characters", () => {
  const lines = [begins("x"), "@@ -1 +1 @@", "-a", "+b", "!@@ -40,2 +50,2 @@ \\t", "! c\\t", "!-d\\t", "!+e\\t"];
  assert.deepEqual(numbers(lines).slice(2), [
    [1, undefined],
    [undefined, 1],
    none,
    [40, 50],
    [41, undefined],
    [undefined, 51],
  ]);
});

test("lines of Git among the code and before it have no number", () => {
  const lines = [
    begins("x"),
    "index 1..2 100644",
    "@@ -1 +1 @@",
    "-a",
    "\\ No newline at end of file",
    "+b",
    begins("y"),
    "old mode 100644",
  ];
  assert.deepEqual(numbers(lines), [none, none, none, [1, undefined], none, [undefined, 1], none, none]);
});

test("an added or removed line that looks like a name is code and gets a number", () => {
  const lines = [begins("x"), "@@ -3 +3 @@", "--- a/x", "+++ b/x"];
  assert.deepEqual(numbers(lines).slice(2), [
    [3, undefined],
    [undefined, 3],
  ]);
  assert.deepEqual(repeated(lines), [begins("x")]);
});

test("the lines that hold nothing but the name count as repeated, and every line stays in its order", () => {
  const lines = [begins("x y"), "index 1..2 100644", "--- a/x y", "+++ b/x y", "@@ -1 +1 @@", "-a", "+b"];
  assert.deepEqual(repeated(lines), [lines[0], lines[2], lines[3]]);
  assert.deepEqual(
    readDiff(lines).rows.map(({ text }) => text),
    lines,
  );
});

test("lines that say more than the name are no repetition", () => {
  const lines = [
    begins("x"),
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/x",
    "diff --git a/old b/new",
    "similarity index 90%",
    "rename from old",
    "rename to new",
    "--- a/old",
    "+++ b/new",
    `!${begins("h\\t")}`,
    "!--- a/h\\t",
    "!+++ b/h\\t",
  ];
  assert.deepEqual(repeated(lines), [begins("x"), "+++ b/x"]);
});

test("a second part repeats the name only right below its own file", () => {
  assert.deepEqual(repeated([begins("x"), "deleted file mode 100644", begins("x")]), [begins("x"), begins("x")]);
  // Below the header of another file, the line is all that says whose part follows.
  assert.deepEqual(repeated([begins("x"), begins("y"), begins("x"), "--- a/x"]), [begins("x"), begins("y")]);
  // The second part of y is below the second part of x, so its line stays, too.
  const turns = [begins("x"), begins("y"), begins("x"), "--- a/x", begins("y"), "--- a/y", "+++ b/y"];
  assert.deepEqual(repeated(turns), [begins("x"), begins("y")]);
});

test("a name that begins or ends with a space keeps its lines of Git, which show where it does", () => {
  for (const name of ["pkg/py.typed ", " x", " "]) {
    const lines = [begins(name), `--- a/${name}`, `+++ b/${name}`, begins(name)];
    assert.deepEqual(repeated(lines), [], `"${name}"`);
  }
  const normal = [begins("pkg/py.typed"), "--- a/pkg/py.typed", "+++ b/pkg/py.typed", begins("pkg/py.typed")];
  assert.deepEqual(repeated(normal), normal);
});
