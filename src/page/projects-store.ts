// Keeps the list of projects up to date and sends the presses about them. It runs beside the board's own controller,
// because the list belongs to the factory and not to the project that the page shows.
import type { AddProject, ChooseVersion, ControlProject, Outcome, Press, SettingsAction } from "../actions.ts";
import type { Version } from "../new-version.ts";
import type { ProjectList, ProjectRow } from "../projects.ts";
import { newId } from "./ids.ts";
import type { Answer } from "./next/all/boards.ts";
import {
  type Adding,
  addingAlone,
  addingAnswered,
  addingListed,
  type Controlling,
  canAdd,
  canAsk,
  controlAnswered,
} from "./project-presses.ts";
import { oldAt, outdated, unready, unsent } from "./project-words.ts";
import { askAgainMs, isLate, type Restart } from "./silence.ts";
import {
  type FactorySource,
  isRefusal,
  type Problem,
  type ReadQuery,
  type ReadResult,
  type Refusal,
  refusalIn,
} from "./source.ts";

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
  readonly settings?: SettingsPress;
  /** These projects need a list asked for after the command succeeded or its answer was uncertain. */
  readonly awaitingList: readonly string[];
}
export interface SettingsPress {
  readonly commandId: string;
  readonly kind: SettingsAction["kind"];
  readonly projectId: string;
  readonly outcome?: Outcome;
  readonly savedLabel?: string | undefined;
  readonly section?: "models" | "environment" | "tracker";
  /** Display only while the project’s settings are being checked or its board is returning. */
  readonly previous?: ProjectRow | undefined;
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
  adding: { state: "none" },
  control: { state: "none" },
  choosing: { state: "none" },
};

/** What the board's controller has to hear, because it has the same session and shows one of the projects. */
export interface Hearer {
  /** Tells of a refusal. The board throws away everything kept, and calls what `onRefusal` was given. */
  readonly refused: (problem: Refusal) => void;
  readonly onRefusal: (throwAway: (problem: Refusal) => void) => void;
  readonly setProjects: (list: ProjectList | undefined) => void;
  readonly setRestart: (restart: Restart | undefined) => void;
  /** Something else has changed what the board says. */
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

export function createProjectsStore(
  source: Pick<FactorySource, "read" | "act" | "kept" | "cached" | "hasSession">,
  board: Hearer,
) {
  let onSettingsSaved: (() => void) | undefined;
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

  function set(change: Partial<ProjectsSnapshot>) {
    now = { ...now, ...change };
    board.setRestart(restartOf(now));
    clearTimeout(expiry);
    if (now.control.state === "asking" && now.at !== undefined) expiry = setTimeout(judge, oldAt(now.at) - Date.now());
    for (const listener of listeners) listener();
  }

  /**
   * Nothing of the projects stays once anything is refused. With a new board this starts anew. What the factory said of
   * its own update outlives a refusal for as long as an update takes, unless the session is over.
   */
  function clear(update = false, adding = EMPTY.adding, settings?: SettingsPress) {
    session.abort();
    session = new AbortController();
    clearTimeout(timer);
    clearTimeout(receiptTimer);
    reading?.abort();
    leaveReceipt();
    kept.clear();
    if (!settings) onSettingsSaved = undefined;
    const { version, versionAt, updating, problem, silentSince } = now;
    const stays = update && version && versionAt && updating !== undefined && !isLate(updating, Date.now());
    now = {
      ...EMPTY,
      adding,
      ...(settings && { settings }),
      ...(stays && {
        version: { ...version, waitingFor: [] },
        versionAt,
        versionUnread: true,
        updating,
      }),
      // How long the list has been missing is nothing of a project, and tells when to say so.
      ...(update && problem && { problem }),
      ...(update && silentSince !== undefined && { silentSince }),
    };
    board.setProjects(undefined);
    set({});
  }
  board.onRefusal((problem) => {
    // While the login is refused nothing is kept here, and the question about the update goes on.
    if (mode === "refused" && problem !== "signed_out") return;
    // A request is the owner's own. That a project is missing says nothing about it, but a refused login ends it.
    // The launcher can temporarily close a project while applying the owner's request.
    const settings = problem === "no_project" && now.settings?.kind === "change_project" ? now.settings : undefined;
    clear(
      problem !== "signed_out",
      problem === "no_project" ? addingAlone(now.adding) : EMPTY.adding,
      settings && (settings.outcome ? settings : { ...settings, outcome: { state: "unknown" } }),
    );
    if (mode === "page" && problem !== "signed_out") timer = setTimeout(poll, 0);
  });

  /** Every read of this store. Undefined when nobody waits for the answer any more. */
  async function ask<Q extends ReadQuery>(
    query: Q,
    own: AbortSignal,
  ): Promise<ReadResult<Q["kind"], Problem> | undefined> {
    const within = AbortSignal.any([own, AbortSignal.timeout(READ_WITHIN_MS)]);
    const answer = await source.read(query, within).catch(() => ({ ok: false, problem: "offline" }) as const);
    if (own.aborted) return undefined;
    if (answer.ok) return answer;
    const { problem } = answer;
    if (isRefusal(problem)) board.refused(problem);
    return problem === "signed_out" ? undefined : { ok: false, problem };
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
      // While the login is refused only the update itself is asked for.
      version: mode === "page" ? version : { ...version, waitingFor: [] },
      versionAt: at,
      ...(["waiting", "due", "updating"].includes(version.state) && { updating: Date.now() }),
      ...(settled && { choosing: { state: "none" } }),
    };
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
      now = mode === "page" ? { ...rest, list, at: answer.at } : rest;
      if (version) versionRead(version, answer.at);
      else if (version === null) now = { ...now, ...(now.version && { versionUnread: true }) };
      else {
        const { version: _, versionAt: __, versionUnread: ___, updating: ____, ...others } = now;
        now = others;
      }
      // An answer without a list names no project either.
      const adding = addingListed(now.adding, list.state === "listed" ? list.rows : []);
      let settings = now.settings;
      const projectId = settings?.projectId;
      if (settings?.previous && list.state === "listed" && !list.rows.some((row) => row.projectId === projectId))
        settings = { ...settings, previous: undefined };
      const commandId = settings?.commandId;
      // A project label can outlive the request. Settle only from a row that carries this command ID.
      const changed =
        settings?.kind === "change_project" &&
        (settings.outcome?.state === "accepted" || settings.outcome?.state === "unknown") &&
        list.state === "listed" &&
        list.rows.find(
          (row) =>
            row.requestId === commandId &&
            ((row.projectId === projectId && row.changeOf === undefined) ||
              (row.changeOf === projectId && row.state === "refused")),
        );
      if (changed) {
        if (changed.state !== "refused") onSettingsSaved?.();
        onSettingsSaved = undefined;
      }
      set({
        adding,
        ...(list.state === "listed" && { awaitingList: [] }),
        ...(settings && {
          settings: changed
            ? {
                ...settings,
                outcome:
                  changed.state === "refused"
                    ? { state: "refused", code: changed.problem?.code ?? "project_refused" }
                    : { state: "done" },
              }
            : settings,
        }),
      });
      board.setProjects(now.list);
      if (changed) board.refresh();
    } else {
      const problem = answer.ok ? "no_answer" : answer.problem;
      const { silentSince = Date.now() } = now;
      if (answer.ok && answer.value.version) versionRead(answer.value.version, answer.at);
      else now = { ...now, ...(now.version && { versionUnread: true }) };
      set({ problem, silentSince });
    }
    judge();
    clearTimeout(timer);
    // While the login is refused nothing is shown that could flicker.
    const refusedNow = mode === "page" && !answer.ok && isRefusal(answer.problem);
    timer = setTimeout(poll, refusedNow ? askAgainMs(restartOf(now), Date.now()) : PAGE_EVERY_MS);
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
    const problem = refusalIn(outcome);
    if (!problem) return outcome;
    board.refused(problem);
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
    run(next: Mode, beforeBoard = false) {
      if (next === "page" && beforeBoard && source.hasSession?.() === false) return;
      if (next === mode) return;
      mode = next;
      if (mode !== "page") clear(mode === "refused");
      else if (!now.list) {
        const cached = source.cached?.(PROJECTS);
        const saved = cached ? undefined : source.kept?.(PROJECTS);
        // The list in memory stands as it was read. One saved for offline use is old.
        if (cached && cached.value.state !== "unread") {
          const { version: _, ...list } = cached.value;
          set({ list, at: cached.at });
          board.setProjects(list);
        }
        if (saved && saved.value.state !== "unread") {
          set({ list: saved.value, at: saved.at, problem: "offline", silentSince: Date.now() });
          board.setProjects(saved.value);
          if (saved.value.state === "listed")
            for (const { projectId } of saved.value.rows) {
              if (!projectId) continue;
              const answer = source.kept?.({ kind: "board", projectId });
              if (answer) kept.set(projectId, { board: answer.value, since: Date.now() });
            }
        }
      }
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
    async saveSettings(action: SettingsAction, previous?: ProjectRow, savedLabel?: string, onSaved?: () => void) {
      if (mode !== "page" || (now.settings && !now.settings.outcome)) return;
      const { kind, projectId } = action;
      const commandId = newId();
      onSettingsSaved = onSaved;
      const section =
        action.kind === "change_project"
          ? ({
              section: action.modelSelection !== undefined ? "models" : action.environment ? "environment" : "tracker",
            } as const)
          : {};
      set({ settings: { kind, projectId, commandId, previous, savedLabel, ...section } });
      const outcome = await send({ commandId, action });
      const current = now.settings;
      if (
        !outcome ||
        current?.commandId !== commandId ||
        current.outcome?.state === "done" ||
        current.outcome?.state === "refused"
      )
        return;
      if (outcome.state === "done") onSettingsSaved?.();
      if (outcome.state === "done" || outcome.state === "refused") onSettingsSaved = undefined;
      set({ settings: { ...current, outcome } });
      void poll();
      board.refresh();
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
