// Keeps the list of projects up to date and sends the presses about them. It runs beside the board's own controller,
// because the list belongs to the factory and not to the project that the page shows.
import type { AddProject, ChooseVersion, ControlProject, Outcome, Press } from "../actions.ts";
import type { Version } from "../new-version.ts";
import type { ProjectList } from "../projects.ts";
import { newId } from "./ids.ts";
import type { Answer } from "./next/all/boards.ts";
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
import { isLate, type Restart } from "./silence.ts";
import type { FactorySource, Problem, ReadQuery, ReadResult, Refusal } from "./source.ts";

export interface ProjectsSnapshot {
  readonly list?: ProjectList;
  /** When the list was read. */
  readonly at?: string;
  /** Why there is no newer list. The one here is then the last that arrived. */
  readonly problem?: Problem;
  /** Since when there is none. */
  readonly silentSince?: number;
  /** The last answer about a newer version of the factory, and when it came. */
  readonly version?: Version;
  readonly versionAt?: string;
  /** The last question brought no newer answer, or nobody asked while the page was out of sight. */
  readonly versionUnread?: true;
  /** When the factory last said that it updates itself, now or once it is idle. */
  readonly updating?: number;
  readonly choosing: Choosing;
  readonly adding: Adding;
  readonly control: Controlling;
  /** These projects need a list asked for after the command succeeded or its answer was uncertain. */
  readonly awaitingList: readonly string[];
  /** The factory has these projects and refuses them, so nothing else of them is here. */
  readonly refused: readonly string[];
}
type Choice = Press<ChooseVersion>;
/** A choice about the update. That it has begun only an answer of the factory says. */
export type Choosing =
  | { readonly state: "none" }
  | { readonly state: "sending"; readonly press: Choice }
  | { readonly state: "refused"; readonly press: Choice; readonly code: string }
  /** `from` is what the factory said before. Once it says something else, the lost answer no longer matters. */
  | { readonly state: "unknown"; readonly press: Choice; readonly from: string | undefined };
/** `refused`: the login is refused. Only whether a scheduled update has begun is asked then. */
export type Mode = "off" | "page" | "refused";
export type ProjectsStore = ReturnType<typeof createProjectsStore>;

const PAGE_EVERY_MS = 5_000;
const RECEIPT_EVERY_MS = 5_000;
const READ_WITHIN_MS = 35_000;
/** Longer than the board's server gives the factory. */
const ACT_WITHIN_MS = 60_000;

const PROJECTS = { kind: "projects" } as const;
const EMPTY: ProjectsSnapshot = {
  awaitingList: [],
  refused: [],
  adding: { state: "none" },
  control: { state: "none" },
  choosing: { state: "none" },
};

/** What the board's controller has to hear, because it has the same session and shows one of the projects. */
export interface Hearer {
  /** The session is over. The controller shows that and ends the rest. */
  readonly signedOut: () => void;
  readonly setProjects: (list: ProjectList | undefined) => void;
  /** If the page shows this project, its board goes at once, too. */
  readonly projectRefused: (projectId: string, problem: Refusal) => void;
  readonly setRestart: (restart: Restart | undefined) => void;
  /** Something else has changed what the board says, or may no longer be read. */
  readonly refresh: () => void;
}

/** An old answer about the update is shown with its time, and nothing can be chosen from it. */
export const isVersionOld = ({ versionUnread, versionAt }: ProjectsSnapshot, now: number): boolean =>
  versionUnread === true || (versionAt !== undefined && now >= oldAt(versionAt));

/** The factory says so before it goes. An update that waits or is only due has begun once the factory is silent. */
const restartOf = ({ version, updating, problem, versionUnread }: ProjectsSnapshot): Restart | undefined =>
  updating === undefined
    ? undefined
    : { toldAt: updating, begun: version?.state === "updating" || (problem !== undefined && versionUnread === true) };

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
  /** The last boards of the other projects. They outlive the view that asked for them. */
  const kept = new Map<string, Answer>();
  /** True once the board of the project was read again. The next list then shows it. */
  const refused = new Map<string, boolean>();
  let askingRefused = false;

  /** Whatever answer brings it, nothing of a refused project gets into the snapshot. */
  function withoutRefused(given: ProjectsSnapshot): ProjectsSnapshot {
    if (!refused.size) return given;
    const { list, version, adding } = given;
    const shows = (id: string | undefined) => id === undefined || !refused.has(id);
    let listed: readonly (string | undefined)[] = [];
    let rest = list;
    if (list?.state === "listed") {
      listed = list.rows.map(({ projectId }) => projectId);
      rest = { ...list, rows: list.rows.filter((row) => shows(row.projectId) && shows(row.changeOf)) };
    } else if (list?.state === "older") {
      listed = list.projectIds;
      rest = { ...list, projectIds: list.projectIds.filter(shows) };
    }
    return {
      ...given,
      ...(rest && { list: rest }),
      ...(version && {
        version: { ...version, waitingFor: version.waitingFor.filter(({ projectId }) => shows(projectId)) },
      }),
      ...("row" in adding && !shows(adding.row?.projectId) && { adding: { state: "none" } }),
      refused: [...refused.keys()].filter((id) => given.refused.includes(id) || listed.includes(id)),
    };
  }

  function set(change: Partial<ProjectsSnapshot>) {
    now = withoutRefused({ ...now, ...change });
    board.setRestart(restartOf(now));
    clearTimeout(expiry);
    if (now.control.state === "asking" && now.at !== undefined) expiry = setTimeout(judge, oldAt(now.at) - Date.now());
    for (const listener of listeners) listener();
  }

  /**
   * Nothing of the projects stays once the login or the session is refused. With a new board this starts anew. What the
   * factory said of its own update outlives a refused login for as long as an update takes.
   */
  function clear(update = false) {
    session.abort();
    session = new AbortController();
    clearTimeout(timer);
    clearTimeout(receiptTimer);
    reading?.abort();
    leaveReceipt();
    kept.clear();
    const { version, versionAt, updating, problem } = now;
    const stays = update && version && versionAt && updating !== undefined && !isLate(updating, Date.now());
    now = {
      ...EMPTY,
      ...(stays && {
        version: { ...version, waitingFor: [] },
        versionAt,
        versionUnread: true,
        updating,
        ...(problem && { problem }),
      }),
    };
    board.setProjects(undefined);
    set({});
  }
  function lose() {
    clear();
    board.signedOut();
  }

  /**
   * The one place that drops a project the factory refuses: its board, also the one of the page, its name, the links to
   * its tickets and a question about it go at once, with an update or without. They come back only after its board was
   * read again.
   */
  function refuse(projectId: string, problem: Refusal) {
    const again = refused.get(projectId) === false;
    refused.set(projectId, false);
    kept.delete(projectId);
    board.projectRefused(projectId, problem);
    const { control } = now;
    const about = "press" in control ? control.press.action : "action" in control ? control.action : undefined;
    // An outdated question no longer says which project it was about. Of one refused before there can be none.
    const goes = (control.state === "outdated" && !again) || about?.projectId === projectId;
    if (goes) leaveReceipt();
    set(goes ? { control: { state: "none" } } : {});
    board.setProjects(now.list);
  }

  /**
   * Every read of this store. Any of them can be the first to hear that the session is over or a project refused, so
   * both are carried out here. Undefined when nobody waits for the answer any more.
   */
  async function ask<Q extends ReadQuery>(
    query: Q,
    own: AbortSignal,
  ): Promise<ReadResult<Q["kind"], Problem> | undefined> {
    const within = AbortSignal.any([own, AbortSignal.timeout(READ_WITHIN_MS)]);
    const answer = await source.read(query, within).catch(() => ({ ok: false, problem: "offline" }) as const);
    if (own.aborted) return undefined;
    if (answer.ok) return answer;
    const { problem } = answer;
    if (problem === "signed_out") {
      lose();
      return undefined;
    }
    const projectId = "projectId" in query ? query.projectId : undefined;
    if (projectId !== undefined && (problem === "login_refused" || problem === "no_project"))
      refuse(projectId, problem);
    return { ok: false, problem };
  }

  /** A question is about what the list said. Once that is old or different, no answer to it may be sent. */
  function judge() {
    const { control } = now;
    if (control.state !== "asking") return;
    const why = outdated(control.action, now, Date.now());
    if (why) set({ control: { state: "outdated", name: control.name, why } });
  }

  /** The first answer after an update can already be the usual one. The page still has to say what runs now. */
  function versionRead(given: Version, at: string) {
    const { updating, versionUnread: _, ...rest } = now;
    const last = now.version;
    const same = last?.running === given.running;
    // A scheduled update can also be given up. Then the same version goes on.
    const back = updating !== undefined && (last?.state === "updating" || !same);
    const version: Version =
      given.state === "current" && (back || (last?.state === "updated" && same))
        ? { ...given, state: "updated" }
        : given;
    const settled = now.choosing.state === "unknown" && now.choosing.from !== version.state;
    now = {
      ...rest,
      version,
      versionAt: at,
      ...(["waiting", "due", "updating"].includes(version.state) && { updating: Date.now() }),
      ...(settled && { choosing: { state: "none" } }),
    };
  }

  /** Asks for the boards of the refused projects, one after the other. Only an answer brings a project back. */
  async function askRefused() {
    if (askingRefused) return;
    askingRefused = true;
    const { signal } = session;
    let back = false;
    for (const projectId of now.refused) {
      if (signal.aborted || mode !== "page" || !visible) break;
      const answer = await ask({ kind: "board", projectId }, signal);
      if (!answer?.ok || answer.value.projectId !== projectId) continue;
      refused.set(projectId, true);
      back = true;
    }
    askingRefused = false;
    if (back) void poll();
  }

  async function poll() {
    clearTimeout(timer);
    reading?.abort();
    if (mode === "off" || !visible || (mode === "refused" && restartOf(now)?.begun !== false)) return;
    const own = new AbortController();
    reading = own;
    const answer = await ask(PROJECTS, own.signal);
    if (!answer) return;
    if (answer.ok && answer.value.state !== "unread") {
      // A late timer must not let a new list renew a question that already expired.
      judge();
      const { problem: _, silentSince: __, ...rest } = now;
      const { version, ...list } = answer.value;
      for (const [id, readAgain] of refused) if (readAgain) refused.delete(id);
      now = { ...rest, list, at: answer.at, refused: [] };
      if (version) versionRead(version, answer.at);
      else if (version === null) now = { ...now, ...(now.version && { versionUnread: true }) };
      else {
        const { version: _, versionAt: __, versionUnread: ___, updating: ____, ...others } = now;
        now = others;
      }
      set(list.state === "listed" ? { awaitingList: [], adding: addingListed(now.adding, list.rows) } : {});
      board.setProjects(now.list);
      void askRefused();
    } else {
      const problem = answer.ok ? "no_answer" : answer.problem;
      const { silentSince = Date.now() } = now;
      if (problem === "login_refused") {
        // Nothing of the list may stay. Whether the login is refused, too, only the page's own board tells.
        clear(true);
        board.refresh();
      }
      if (answer.ok && answer.value.version) versionRead(answer.value.version, answer.at);
      else now = { ...now, ...(now.version && { versionUnread: true }) };
      set({ problem, silentSince });
    }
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
    const answer = await ask(query, own.signal);
    if (!answer) return;
    asked = undefined;
    if (answer.ok) controlled(commandId, answer.value);
    clearTimeout(receiptTimer);
    receiptTimer = setTimeout(readReceipt, RECEIPT_EVERY_MS);
  }

  function controlled(commandId: string, outcome: Outcome) {
    const before = now.control;
    const control = controlAnswered(before, commandId, outcome);
    if (
      control !== before &&
      "press" in before &&
      (outcome.state === "done" || (before.state === "sending" && control.state === "unknown"))
    ) {
      const { projectId } = before.press.action;
      set({ control, awaitingList: [...new Set([...now.awaitingList, projectId])] });
      if (outcome.state === "done") board.refresh();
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
    lose();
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
    kept,
    retry: poll,
    refuse,
    run(next: Mode) {
      if (next === mode) return;
      mode = next;
      if (mode !== "page") clear(mode === "refused");
      void poll();
      void readReceipt();
    },
    setVisible(next: boolean) {
      if (next === visible) return;
      visible = next;
      // Out of sight nobody asked, so a silence begins with the next question.
      const { silentSince: _, ...rest } = now;
      now = rest;
      set(next && now.version ? { versionUnread: true } : {});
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
    /** The same choice again after a lost answer is the same press, so the factory carries it out once. */
    async choose(choice: ChooseVersion["choice"]) {
      const { choosing, version } = now;
      if (choosing.state === "sending" || !version?.mayChoose || isVersionOld(now, Date.now())) return;
      const again = choosing.state === "unknown" && choosing.press.action.choice === choice;
      const press = again
        ? choosing.press
        : { commandId: newId(), action: { kind: "choose_version" as const, choice } };
      set({ choosing: { state: "sending", press } });
      const outcome = await send(press);
      if (!outcome) return;
      if (outcome.state === "refused") set({ choosing: { state: "refused", press, code: outcome.code } });
      else if (outcome.state === "done" && outcome.version) {
        versionRead(outcome.version, new Date().toISOString());
        set({ choosing: { state: "none" } });
      } else set({ choosing: { state: "unknown", press, from: version.state } });
      // A list that was asked for before the choice must not take its place.
      void poll();
    },
    ask(action: ControlProject, name: string) {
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
