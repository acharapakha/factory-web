import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { sessions } from "../src/sessions.ts";

// Written out here, so that a wrong time in the program can't change them too.
const FIVE_MINUTES = 300_000;
const THIRTY_DAYS = 2_592_000_000;
const NO_CODE = { ok: false, problem: "no_code" };

function setup(t: TestContext) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "board-expiry-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const time = { now: Date.parse("2030-01-01T00:00:00Z") };
  const open = () => sessions(folder, () => time.now);
  return { time, open, known: open() };
}

test("a sign-in code works for five minutes and no longer", (t) => {
  const { time, known } = setup(t);
  const early = known.newCode();
  time.now += FIVE_MINUTES - 1;
  assert.equal(known.enter(early).ok, true);
  const late = known.newCode();
  time.now += FIVE_MINUTES;
  assert.deepEqual(known.enter(late), NO_CODE);
});

// Why: a wrong try stores the code anew, so it could start its five minutes again.
test("a wrong try doesn't make a code last longer", (t) => {
  const { time, known } = setup(t);
  const code = known.newCode();
  time.now += 240_000;
  assert.deepEqual(known.enter("wrong"), { ok: false, problem: "wrong_code" });
  time.now += FIVE_MINUTES - 240_000;
  assert.deepEqual(known.enter(code), NO_CODE);
});

test("a browser stays signed in for thirty days, and asking doesn't make it longer", (t) => {
  const { time, open, known } = setup(t);
  const code = known.newCode();
  // The thirty days begin with the sign-in, not with the code.
  time.now += 240_000;
  const entry = known.enter(code);
  assert.ok(entry.ok);
  time.now += THIRTY_DAYS - 1;
  assert.equal(known.knows(entry.session, entry.key), true);
  assert.equal(open().knows(entry.session, entry.key), true);
  time.now += 1;
  assert.equal(known.knows(entry.session, entry.key), false);
  assert.equal(open().knows(entry.session, entry.key), false);
});
