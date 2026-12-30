// Keeps the list of projects up to date and sends the presses about them. It runs beside the board's own controller,
// because the list belongs to the factory and not to the project that the page shows.
import type { AddProject, ControlProject, Lifecycle, Outcome, Press, Starts } from "../actions.ts";
import type { ProjectList } from "../projects.ts";
import {
  type Adding,
  addingAnswered,
  addingListed,
  type Controlling,
  canAdd,
  canAsk,
  controlAnswered,
} from "./project-presses.ts";
import { oldAt, outdated, unready, unsent } from "./project-words.ts";
import type { FactorySource, Problem, ReadQuery } from "./source.ts";

export interface ProjectsSnapshot {
  readonly list?: ProjectList;
  /** When the list was read. */
  readonly at?: string;
  /** Why there is no newer list. The one here is then the last that arrived. */
  readonly problem?: Problem;
  readonly adding: Adding;
  readonly control: Controlling;
  /** These projects need a list asked for after the command succeeded. */
  readonly awaitingList: readonly string[];
}
export type Mode = "off" | "page";
export type ProjectsStore = ReturnType<typeof createProjectsStore>;

const PAGE_EVERY_MS = 5_000;
const RECEIPT_EVERY_MS = 5_000;
const READ_WITHIN_MS = 35_000;
/** Longer than the board's server gives the factory. */
const ACT_WITHIN_MS = 60_000;

/** The factory wants a UUID. This works in every browser that shows the page, also at an address it calls not secure. */
function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const variant = "89ab"[Number.parseInt(hex.charAt(16), 16) % 4];
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20)}`;
}

const PROJECTS = { kind: "projects" } as const;
const EMPTY: ProjectsSnapshot = { awaitingList: [], adding: { state: "none" }, control: { state: "none" } };

/** What the board's controller has to hear, because it has the same login and shows one of the projects. */
export interface Hearer {
  /** The login or the session is no longer good. The controller shows that and ends the rest. */
  readonly refusedElsewhere: (problem: "signed_out" | "login_refused", query: ReadQuery) => void;
  readonly setProjects: (list: ProjectList | undefined) => void;
  /** A project stopped or started. */
  readonly refresh: () => void;
  readonly startsChanged: () => void;
}

export function createProjectsStore(source: Pick<FactorySource, "read" | "act">, board: Hearer) {
  let mode: Mode = "off";
  let visible = true;
  let now = EMPTY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let reading: AbortController | undefined;
  let receiptTimer: ReturnType<typeof setTimeout> | undefined;
  /** The question about a receipt that is under way. There is one at a time. */
  let asked: AbortController | undefined;
  /** Ends with the session. What comes back later is for nobody. */
  let session = new AbortController();
  const listeners = new Set<() => void>();

  function set(change: Partial<ProjectsSnapshot>) {
    now = { ...now, ...change };
    clearTimeout(expiry);
    if (now.control.state === "asking" && now.at !== undefined) expiry = setTimeout(judge, oldAt(now.at) - Date.now());
    for (const listener of listeners) listener();
  }

  /** Nothing of the factory stays once the login or the session is refused. With a new board this starts anew. */
  function clear() {
    session.abort();
    session = new AbortController();
    clearTimeout(timer);
    clearTimeout(receiptTimer);
    reading?.abort();
    leaveReceipt();
    now = EMPTY;
    board.setProjects(undefined);
    set({});
  }
  function lose(problem: "signed_out" | "login_refused", query: ReadQuery) {
    clear();
    board.refusedElsewhere(problem, query);
  }

  /** A question is about what the list said. Once that is old or different, no answer to it may be sent. */
  function judge() {
    const { control } = now;
    if (control.state !== "asking") return;
    const why = outdated(control.action, now, Date.now());
    if (why) set({ control: { state: "outdated", name: control.name, why } });
  }

  async function poll() {
    clearTimeout(timer);
    reading?.abort();
    if (mode === "off" || !visible) return;
    const own = new AbortController();
    reading = own;
    const signal = AbortSignal.any([own.signal, AbortSignal.timeout(READ_WITHIN_MS)]);
    const answer = await source.read(PROJECTS, signal).catch(() => ({ ok: false, problem: "offline" }) as const);
    if (own.signal.aborted) return;
    if (answer.ok) {
      // A late timer must not let a new list renew a question that already expired.
      judge();
      const { problem: _, ...rest } = now;
      const list = answer.value;
      now = { ...rest, list, at: answer.at };
      board.setProjects(list);
      set(list.state === "listed" ? { awaitingList: [], adding: addingListed(now.adding, list.rows) } : {});
    } else if (answer.problem === "login_refused" || answer.problem === "signed_out")
      return lose(answer.problem, PROJECTS);
    else set({ problem: answer.problem });
    judge();
    timer = setTimeout(poll, PAGE_EVERY_MS);
  }

  /** Whoever stops waiting for one press must not hold up the receipt of the next. */
  function leaveReceipt() {
    asked?.abort();
    asked = undefined;
  }

  /**
   * Asks until the receipt settles the press, whatever the list says meanwhile. Without a receipt it stays unknown: it can
   * still be on its way.
   */
  async function readReceipt() {
    clearTimeout(receiptTimer);
    if (asked || mode === "off" || !visible || now.control.state !== "unknown") return;
    const { commandId, action } = now.control.press;
    const own = new AbortController();
    asked = own;
    const query = { kind: "receipt", commandId, projectId: action.projectId } as const;
    const within = AbortSignal.any([own.signal, AbortSignal.timeout(READ_WITHIN_MS)]);
    const answer = await source.read(query, within).catch(() => undefined);
    if (own.signal.aborted) return;
    asked = undefined;
    if (answer?.ok) controlled(commandId, answer.value);
    else if (answer?.problem === "login_refused" || answer?.problem === "signed_out")
      return lose(answer.problem, query);
    clearTimeout(receiptTimer);
    receiptTimer = setTimeout(readReceipt, RECEIPT_EVERY_MS);
  }

  function controlled(commandId: string, outcome: Outcome) {
    const before = now.control;
    const control = controlAnswered(before, commandId, outcome);
    if (control !== before && outcome.state === "done" && "press" in before) {
      const { action } = before.press;
      if ("revision" in action) {
        set({ control, awaitingList: [...now.awaitingList, action.projectId] });
        board.refresh();
      } else {
        board.startsChanged();
        set({ control });
      }
    } else set({ control });
    if (control.state === before.state) return;
    void poll();
  }

  /** Undefined when nobody waits for it any more. */
  async function send(press: Press): Promise<Outcome | undefined> {
    const { signal } = session;
    const outcome = await source
      .act(press, AbortSignal.any([signal, AbortSignal.timeout(ACT_WITHIN_MS)]))
      .catch((): Outcome => ({ state: "unknown" }));
    if (signal.aborted) return undefined;
    if (outcome.state !== "refused" || outcome.code !== "signed_out") return outcome;
    lose("signed_out", PROJECTS);
    return undefined;
  }
  /** The page draws the age of the list only now and then, so it is judged here again. */
  async function sendAddition(press: Press<AddProject>, doubt: boolean) {
    const why = unready(now, Date.now());
    if (why) return set({ adding: { state: doubt ? "unknown" : "refused", press, why: unsent(why) } });
    set({ adding: { state: "sending", press, doubt } });
    const outcome = await send(press);
    if (!outcome) return;
    const answered = addingAnswered(now.adding, press.commandId, outcome);
    // A list that came before the answer can have the request already.
    set({ adding: now.list?.state === "listed" ? addingListed(answered, now.list.rows) : answered });
    void poll();
  }
  async function sendControl(press: Press<ControlProject>, name: string) {
    set({ control: { state: "sending", press, name } });
    const outcome = await send(press);
    if (!outcome) return;
    controlled(press.commandId, outcome);
    void readReceipt();
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => now,
    run(next: Mode) {
      if (next === mode) return;
      mode = next;
      if (mode === "off") return clear();
      void poll();
      void readReceipt();
    },
    setVisible(next: boolean) {
      if (next === visible) return;
      visible = next;
      judge();
      void poll();
      void readReceipt();
    },
    add(action: AddProject) {
      if (canAdd(now.adding)) void sendAddition({ commandId: newId(), action }, false);
    },
    addAgain() {
      if (now.adding.state === "unknown") void sendAddition(now.adding.press, true);
    },
    leaveAddition() {
      if (now.adding.state !== "sending") set({ adding: { state: "none" } });
    },
    changeStarts(action: Starts, name: string) {
      if (!canAsk(now.control)) return;
      const press = { commandId: newId(), action };
      const why = outdated(action, now, Date.now());
      if (why)
        return set({
          control: {
            state: "refused",
            press,
            name,
            why: why === "old" ? unsent(why) : { state: "refused", code: "not_sent" },
          },
        });
      void sendControl(press, name);
    },
    ask(action: Lifecycle, name: string) {
      if (canAsk(now.control) && !now.awaitingList.includes(action.projectId))
        set({ control: { state: "asking", action, name } });
    },
    /** Ends a question, exactly once: a second answer finds none. */
    answer(yes: boolean) {
      if (yes) judge();
      if (now.control.state !== "asking") return;
      const { action, name } = now.control;
      if (!yes) return set({ control: { state: "none" } });
      void sendControl({ commandId: newId(), action }, name);
    },
    leaveControl() {
      if (now.control.state === "unknown") leaveReceipt();
      if (now.control.state === "unknown" || canAsk(now.control)) set({ control: { state: "none" } });
    },
  };
}
