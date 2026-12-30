import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Command,
  type Context,
  type Key,
  type Prefix,
  type Scope,
  shortcutOf,
  shortcutsFor,
} from "../src/page/shortcuts.ts";

const COMMANDS: readonly Command[] = [
  "go-overview",
  "go-inbox",
  "go-board",
  "go-agents",
  "go-analytics",
  "go-system",
  "go-settings",
  "next-row",
  "previous-row",
  "inspect",
  "next-column",
  "previous-column",
  "next-file",
  "previous-file",
  "filter-board",
  "help",
  "commands",
  "tab-activity",
  "tab-live",
  "tab-changes",
  "tab-metrics",
  "tab-chat",
  "instruct",
  "back",
  "approve",
  "send-back",
  "submit",
  "dismiss",
];
const SCOPES: readonly Scope[] = ["page", "rows", "columns", "ticket", "peek", "files", "editor", "modal"];
const NAVIGATION = [
  ["O", "go-overview"],
  ["I", "go-inbox"],
  ["B", "go-board"],
  ["A", "go-agents"],
  ["N", "go-analytics"],
  ["Y", "go-system"],
  ["S", "go-settings"],
] as const;

const at = (scope: Scope, extra: Partial<Context> = {}): Context => ({ scope, allowed: new Set(COMMANDS), ...extra });
const without = (scope: Scope, ...commands: Command[]): Context =>
  at(scope, { allowed: new Set(COMMANDS.filter((command) => !commands.includes(command))) });
const key = (name: string, extra: Partial<Key> = {}): Key => ({
  key: name,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  isComposing: false,
  defaultPrevented: false,
  ...extra,
});
const press = (name: string, context: Context, extra: Partial<Key> = {}, prefix?: Prefix, now = 0) =>
  shortcutOf(key(name, extra), context, prefix, now);
const command = (name: string, context: Context, extra: Partial<Key> = {}) => press(name, context, extra).command;
const NOTHING = { preventDefault: false };
const CONSUMED = { preventDefault: true };

function waiting(context: Context = at("ticket"), now = 0): Prefix {
  const { prefix, ...rest } = press("g", context, {}, undefined, now);
  assert.deepEqual(rest, CONSUMED);
  assert.ok(prefix);
  return prefix;
}

test("all seven sequences navigate before expiry", () => {
  for (const scope of ["page", "rows", "columns", "ticket", "peek", "files"] as const)
    for (const [letter, expected] of NAVIGATION) {
      const prefix = waiting(at(scope), 100);
      assert.deepEqual(prefix, { scope, expiresAt: 1500 });
      for (const name of [letter, letter.toLowerCase()])
        assert.deepEqual(press(name, at(scope), {}, prefix, 1499), { command: expected, preventDefault: true });
    }
});

test("no sequence navigates after expiry or a change of scope", () => {
  for (const [letter, navigation] of NAVIGATION) {
    const prefix = waiting(at("ticket"));
    for (const now of [1400, 9000]) assert.notEqual(press(letter, at("ticket"), {}, prefix, now).command, navigation);
    for (const scope of SCOPES.filter((each) => each !== "ticket"))
      assert.notEqual(press(letter, at(scope), {}, prefix, 1).command, navigation);
  }
});

test("the next key is consumed once and never falls through to a decision", () => {
  const context = at("ticket");
  assert.deepEqual(press("a", context, {}, waiting(), 1), { command: "go-agents", preventDefault: true });
  assert.deepEqual(press("s", context, {}, waiting(), 1), { command: "go-settings", preventDefault: true });
  assert.deepEqual(press("a", without("ticket", "go-agents"), {}, waiting(), 1), CONSUMED);
  for (const name of ["x", "j", "t", "1", "g", "/", "Enter"])
    assert.deepEqual(press(name, context, {}, waiting(), 1), CONSUMED, name);
  assert.deepEqual(press("Escape", context, {}, waiting(), 1), CONSUMED);
  assert.deepEqual(press("Tab", context, {}, waiting(), 1), NOTHING);
});

test("editing and handled events cancel a sequence, while a repeat or a lone modifier keeps it", () => {
  const prefix = waiting();
  assert.deepEqual(press("a", at("ticket", { target: "editor" }), {}, prefix, 1), NOTHING);
  for (const extra of [{ isComposing: true }, { defaultPrevented: true }, { altKey: true }, { shiftKey: true }])
    assert.deepEqual(press("a", at("ticket"), extra, prefix, 1), NOTHING);
  assert.deepEqual(press("g", at("ticket"), { repeat: true }, prefix, 1), { prefix, preventDefault: false });
  assert.deepEqual(press("Shift", at("ticket"), { shiftKey: true }, prefix, 1), { prefix, preventDefault: false });
  assert.deepEqual(press("k", at("ticket"), { metaKey: true }, prefix, 1), {
    command: "commands",
    preventDefault: true,
  });
});

test("G waits only where some navigation is available", () => {
  const none = without("page", ...NAVIGATION.map(([, each]) => each));
  assert.deepEqual(press("g", none), NOTHING);
  assert.deepEqual(press("g", at("modal")), NOTHING);
  assert.deepEqual(press("g", at("editor")), NOTHING);
});

test("rows, columns, files, a full ticket, a peek, an editor and a confirmation are distinct", () => {
  const names = ["j", "k", "Enter", "h", "l", "a", "s", "1", "u", "Escape"];
  const found = (scope: Scope) => names.map((name) => command(name, at(scope)) ?? "-").join(" ");
  const ticket = "- - - - - approve send-back tab-activity back dismiss";
  assert.equal(found("page"), "- - - - - - - - - dismiss");
  assert.equal(found("rows"), "next-row previous-row inspect - - - - - - dismiss");
  assert.equal(found("columns"), "next-row previous-row inspect previous-column next-column - - - - dismiss");
  assert.equal(found("files"), "- - - previous-file next-file approve send-back tab-activity back dismiss");
  assert.equal(found("ticket"), ticket);
  assert.equal(found("peek"), ticket);
  assert.equal(found("editor"), "- - - - - - - - - dismiss");
  // A confirmation above a peek is the modal scope, and takes nothing from the peek.
  assert.equal(found("modal"), "- - - - - - - - - dismiss");
  for (const binding of shortcutsFor(at("peek"))) assert.equal(binding.scope, "peek");
  assert.deepEqual(
    shortcutsFor(at("modal")).map((binding) => binding.command),
    ["submit", "dismiss"],
  );
});

test("the other keys name their commands", () => {
  const context = at("ticket");
  assert.equal(command("/", context), "filter-board");
  assert.equal(command("?", context, { shiftKey: true }), "help");
  assert.equal(command("2", context), "tab-live");
  assert.equal(command("t", context), "tab-live");
  assert.equal(command("3", context), "tab-changes");
  assert.equal(command("4", context), "tab-metrics");
  assert.equal(command("5", context), "tab-chat");
  assert.equal(command("i", context), "instruct");
  for (const extra of [{ ctrlKey: true }, { metaKey: true }]) assert.equal(command("k", context, extra), "commands");
});

test("Escape goes to one place, and only if that place enabled it", () => {
  for (const scope of SCOPES) {
    assert.deepEqual(press("Escape", at(scope)), { command: "dismiss", preventDefault: true });
    assert.deepEqual(press("Escape", without(scope, "dismiss")), NOTHING);
  }
  assert.deepEqual(
    shortcutsFor(at("ticket", { target: "editor" })).map(({ scope, command }) => [scope, command]),
    [
      ["editor", "submit"],
      ["editor", "dismiss"],
    ],
  );
});

test("composition, repeats, handled events and unrelated modifiers do nothing", () => {
  const ignored: Partial<Key>[] = [
    { isComposing: true },
    { repeat: true },
    { defaultPrevented: true },
    { altKey: true },
    { ctrlKey: true, altKey: true },
    { ctrlKey: true, metaKey: true },
    { metaKey: true, shiftKey: true },
  ];
  for (const scope of SCOPES)
    for (const name of ["g", "a", "j", "k", "?", "Enter", "Escape"])
      for (const extra of ignored) assert.deepEqual(press(name, at(scope), extra), NOTHING, `${scope} ${name}`);
  for (const name of ["a", "s", "g", "j", "Enter", "Escape"]) {
    assert.deepEqual(press(name, at("ticket"), { shiftKey: true }), NOTHING, name);
    if (name !== "Escape") assert.deepEqual(press(name, at("ticket"), { ctrlKey: true, shiftKey: true }), NOTHING);
  }
  assert.deepEqual(press("a", at("ticket"), { metaKey: true }), NOTHING);
  assert.deepEqual(press("x", at("ticket")), NOTHING);
});

test("typing in an editor is left alone, and native controls keep Enter and Space", () => {
  for (const scope of SCOPES)
    for (const context of [at(scope, { target: "editor" }), at("editor")])
      for (const name of ["g", "a", "s", "j", "1", "i", "t", "u", "/", "?", "Enter", " "])
        assert.deepEqual(press(name, context), NOTHING, name);
  assert.deepEqual(press("k", at("editor"), { metaKey: true }), NOTHING);
  const control = at("rows", { target: "control" });
  for (const name of ["Enter", " "]) assert.deepEqual(press(name, control), NOTHING);
  for (const extra of [{ metaKey: true }, { ctrlKey: true }])
    assert.deepEqual(press("Enter", at("ticket", { target: "control" }), extra), NOTHING);
  assert.equal(command("j", control), "next-row");
  assert.ok(!shortcutsFor(control).some((binding) => binding.keys.endsWith("Enter")));
});

test("both command modifiers submit the eligible form, which is never an approval", () => {
  for (const extra of [{ ctrlKey: true }, { metaKey: true }])
    for (const context of [at("editor"), at("modal"), at("ticket", { target: "editor" })]) {
      assert.deepEqual(press("Enter", context, extra), { command: "submit", preventDefault: true });
      const none = { ...context, allowed: without("page", "submit").allowed };
      assert.deepEqual(press("Enter", none, extra), NOTHING);
    }
});

test("what is unavailable has neither a command nor a hint", () => {
  const cases = [
    ["approve", "a"],
    ["send-back", "s"],
    ["tab-activity", "1"],
    ["tab-live", "2"],
    ["tab-live", "t"],
    ["tab-changes", "3"],
    ["tab-metrics", "4"],
    ["tab-chat", "5"],
    ["instruct", "i"],
  ] as const;
  for (const [unavailable, name] of cases) {
    const context = without("ticket", unavailable);
    assert.deepEqual(press(name, context), NOTHING, name);
    assert.ok(!shortcutsFor(context).some((binding) => binding.command === unavailable));
  }
  assert.deepEqual(shortcutsFor(at("ticket", { allowed: new Set() })), []);
});

test("every hint of a place is a key that works there", () => {
  for (const scope of SCOPES)
    for (const { keys, command: expected } of shortcutsFor(at(scope))) {
      const [first = "", second] = keys.split(" ");
      const prefix = second === undefined ? undefined : waiting(at(scope));
      const name = second ?? first;
      const chord = name.startsWith("Mod+");
      assert.equal(press(chord ? name.slice(4) : name, at(scope), { ctrlKey: chord }, prefix, 1).command, expected);
    }
});

// Why: the same punctuation can require Shift on another layout.
test("slash and question mark work on both layouts", () => {
  for (const shiftKey of [true, false]) {
    assert.equal(command("/", at("columns"), { shiftKey }), "filter-board");
    assert.equal(command("?", at("page"), { shiftKey }), "help");
  }
});
