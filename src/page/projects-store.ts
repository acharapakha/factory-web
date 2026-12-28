// Keeps the list of projects up to date. It runs beside the board's own controller, because the list belongs to the
// factory and not to the project that the page shows. That one is fixed by the page's address (see `live-source.ts`).
import type { ProjectList } from "../projects.ts";
import type { FactorySource, Problem } from "./source.ts";

export interface ProjectsSnapshot {
  readonly list?: ProjectList;
  /** When the list was read. */
  readonly at?: string;
  /** Why there is no newer list. The one here is then the last that arrived. */
  readonly problem?: Problem;
}
/** `name`: only the name of the shown project is needed. `off`: nobody is signed in. */
export type Mode = "off" | "name" | "page";
export type ProjectsStore = ReturnType<typeof createProjectsStore>;

const PAGE_EVERY_MS = 5_000;
const NAME_EVERY_MS = 60_000;
const READ_WITHIN_MS = 35_000;

/** `refused` hears that the login or the session is no longer good. The board's controller shows that and ends the rest. */
export function createProjectsStore(
  source: Pick<FactorySource, "read">,
  refused: (problem: "signed_out" | "login_refused") => void,
) {
  let mode: Mode = "off";
  let visible = true;
  let now: ProjectsSnapshot = {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reading: AbortController | undefined;
  const listeners = new Set<() => void>();

  function set(next: ProjectsSnapshot) {
    now = next;
    for (const listener of listeners) listener();
  }

  async function poll() {
    clearTimeout(timer);
    reading?.abort();
    if (mode === "off" || !visible) return;
    const own = new AbortController();
    reading = own;
    const signal = AbortSignal.any([own.signal, AbortSignal.timeout(READ_WITHIN_MS)]);
    const answer = await source
      .read({ kind: "projects" }, signal)
      .catch(() => ({ ok: false, problem: "offline" }) as const);
    if (own.signal.aborted) return;
    if (answer.ok) set({ list: answer.value, at: answer.at });
    else if (answer.problem === "login_refused" || answer.problem === "signed_out") {
      // Nothing of the factory stays. Once its board can be read again, this starts anew.
      set({});
      return refused(answer.problem);
    } else set({ ...now, problem: answer.problem });
    const soon = mode === "page" || !answer.ok;
    timer = setTimeout(poll, soon ? PAGE_EVERY_MS : NAME_EVERY_MS);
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
      if (mode === "off") set({});
      void poll();
    },
    setVisible(next: boolean) {
      if (next === visible) return;
      visible = next;
      void poll();
    },
  };
}
