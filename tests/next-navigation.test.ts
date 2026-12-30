import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";
import type { BoardController } from "../src/page/controller.ts";

// The hook runs here without a browser: its effect runs at once, and the test holds back each frame.
const REACT = "export const useState=(start)=>[start(),()=>{}];export const useLayoutEffect=(run)=>{run()};";
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "react" && context.parentURL?.endsWith("/next/navigation.ts")
      ? { url: `data:text/javascript,${REACT}`, shortCircuit: true }
      : next(specifier, context),
});

type Listener = (event: { target: unknown }) => void;
const listeners = new Map<string, Set<Listener>>();
const emit = (type: string, target?: unknown) => {
  for (const listener of [...(listeners.get(type) ?? [])]) listener({ target });
};
const frames = new Map<number, () => void>();
let frameId = 0;
let focused: unknown;
let rows: unknown[] = [];
const element = (href = "") => {
  const node = {
    isConnected: true,
    offsetWidth: 1,
    getAttribute: () => href,
    scrollIntoView: () => {},
    focus: () => {
      focused = node;
      emit("focusin", node);
    },
  };
  return node;
};
const heading = element();
const location = { hash: "" };
const history: { state: unknown } = { state: null };
Object.assign(globalThis, {
  location,
  history,
  window: {
    addEventListener: (type: string, listener: Listener) =>
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)),
    removeEventListener: (type: string, listener: Listener) => listeners.get(type)?.delete(listener),
  },
  document: { querySelector: () => heading, querySelectorAll: () => rows },
  requestAnimationFrame: (frame: () => void) => {
    frames.set(++frameId, frame);
    return frameId;
  },
  cancelAnimationFrame: (id: number) => frames.delete(id),
  scrollTo: () => {},
});

const { useNavigation: startNavigation } = await import("../src/page/next/navigation.ts");

function start(hash: string) {
  location.hash = hash;
  startNavigation({ setItemId: () => {} } as unknown as BoardController);
}
function go(hash: string, state: unknown = null) {
  location.hash = hash;
  history.state = state;
  emit("popstate");
}
function openOverview() {
  start("#board");
  go("#overview");
}
/** A ticket opened from the board's first row, and closed again. */
function closeTicket() {
  rows = [element("#ticket/TICKET-12"), element("#ticket/other")];
  history.state = { list: "#board", origin: "#ticket/TICKET-12", index: 0 };
  start("#ticket/TICKET-12");
  go("#board");
}
const runFrames = () => {
  const due = [...frames.values()];
  frames.clear();
  for (const frame of due) frame();
};

beforeEach(() => {
  listeners.clear();
  frames.clear();
  focused = undefined;
  rows = [];
  history.state = null;
});

// Why: on a busy machine the key comes before the frame, and the heading left the next key nowhere to go.
test("a row chosen before the heading's focus keeps the focus", () => {
  openOverview();
  const row = element();
  row.focus();
  runFrames();
  assert.equal(focused, row);
});

// Why: a screen reader reads the new page from its heading.
test("without a key the heading gets the focus", () => {
  openOverview();
  runFrames();
  assert.equal(focused, heading);
});

// Why: what was chosen and then removed again holds no focus to protect.
test("the heading gets the focus when the chosen row is gone", () => {
  openOverview();
  const row = element();
  row.focus();
  row.isConnected = false;
  runFrames();
  assert.equal(focused, heading);
});

// Why: Tab from the sidebar link that opened the page moves on in the sidebar, outside the new page.
test("a focus moved in the sidebar is not taken by the heading", () => {
  openOverview();
  const link = element();
  link.focus();
  runFrames();
  assert.equal(focused, link);
});

// Why: the late frame of a closed ticket would focus a row of the next page, and that would pass for a choice.
test("a frame overtaken by another page does nothing", () => {
  closeTicket();
  go("#inbox");
  runFrames();
  assert.equal(focused, heading);
});

// Why: closing a ticket restores its row, unless another row was chosen while the frame was late.
test("after a ticket closes, a newly chosen row goes before the saved one", () => {
  closeTicket();
  (rows[1] as ReturnType<typeof element>).focus();
  runFrames();
  assert.equal(focused, rows[1]);
});

// Why: restoring the row between focus and Enter reopens the peek instead of expanding the summary.
test("a summary focused after a peek closes keeps focus through the return frame", () => {
  const opener = element("#board?peek=last");
  rows = [opener];
  start("#board");
  go("#board?peek=last", { origin: "#board?peek=last", index: 0 });
  go("#board");
  const summary = element();
  summary.focus();
  runFrames();
  assert.equal(focused, summary);
});

test("after a ticket closes without a choice, the saved row gets the focus", () => {
  closeTicket();
  runFrames();
  assert.equal(focused, rows[0]);
});
