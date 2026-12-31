import { projectLook } from "@acharapakha/factory-client/words";
import type { ProjectList } from "../../../projects.ts";
import type { Board } from "../../../reads.ts";
import { BOARD_EVERY_MS, type BoardController, type Clock, realClock, type TimerHandle } from "../../controller.ts";
import { compareDecisions } from "../../decisions.ts";
import { canOpen } from "../../project-words.ts";
import { isLate, lostParts } from "../../silence.ts";
import { isFresh } from "../../view.ts";
import { COMING, summary } from "../overview/summary.ts";

export interface Answer {
  /** The last one that arrived. */
  readonly board?: Board;
  /** The last one of a project that is refused, until it is clear whether only a restart refuses it. See `shownOf`. */
  readonly withheld?: Board;
  /** Since when no newer one comes. */
  readonly since?: number;
}
export type Answers = ReadonlyMap<string, Answer>;

/** A refused project stays hidden unless the page's own board is refused as well: then the factory restarts. */
export const shownOf = (answers: Answers, ownRefused: boolean) =>
  new Map(
    [...answers].map(([id, { withheld, ...answer }]): [string, Answer] => [
      id,
      withheld && ownRefused ? { ...answer, board: withheld } : answer,
    ]),
  );

// The selected project's regular board poll occupies the fourth place.
// Queue each returning project behind the ones that haven't answered yet.
export function watchBoards(
  read: BoardController["readProject"],
  publish: (answers: Answers) => void,
  clock: Clock = realClock,
  /** What was read before. Whoever keeps it finds it again after another page. */
  answers = new Map<string, Answer>(),
) {
  let idle = true;
  const ready = new Map<string, boolean>();
  const active = new Map<string, () => void>();
  const timers = new Map<string, TimerHandle>();
  function pump() {
    for (const [id, manual] of ready) {
      if (active.size >= 3) break;
      ready.delete(id);
      active.set(
        id,
        read(
          id,
          (result) => {
            active.delete(id);
            const { board, withheld, since = clock.now() } = answers.get(id) ?? {};
            const last = board ?? withheld;
            const next = result.ok && result.value.projectId === id ? result.value : undefined;
            const lost = next && lostParts(last, next) && !isLate(since, clock.now());
            // A refusal is an answer, too: nothing of that project may stay on the page.
            if (!result.ok && (result.problem === "login_refused" || result.problem === "no_project"))
              answers.set(id, { since: 0 });
            else if (next) answers.set(id, lost ? { ...(last && { board: last }), since } : { board: next });
            else answers.set(id, { ...answers.get(id), since });
            timers.set(
              id,
              clock.setTimeout(() => retry(id, false), BOARD_EVERY_MS),
            );
            publish(new Map(answers));
            pump();
          },
          manual,
          () => {
            const { board, withheld = board, since = clock.now() } = answers.get(id) ?? {};
            answers.set(id, { ...(withheld && { withheld }), since });
            publish(new Map(answers));
          },
        ),
      );
    }
  }
  function follow(ids: readonly string[], paused = false) {
    const wanted = new Set(ids);
    for (const id of ready.keys()) if (paused || !wanted.has(id)) ready.delete(id);
    for (const [id, cancel] of active)
      if (paused || !wanted.has(id)) {
        cancel();
        active.delete(id);
      }
    for (const [id, timer] of timers)
      if (paused || !wanted.has(id)) {
        clock.clearTimeout(timer);
        timers.delete(id);
      }
    const size = answers.size;
    for (const id of answers.keys()) if (!wanted.has(id)) answers.delete(id);
    if (size !== answers.size) publish(new Map(answers));
    if (paused) {
      idle = true;
      return;
    }
    if (idle) {
      // Meanwhile nobody asked, so a silence begins with this question. Its answer stays an old one until then.
      for (const [id, answer] of answers) if (answer.since) answers.set(id, { ...answer, since: clock.now() });
      idle = false;
    }
    for (const id of wanted) if (!active.has(id) && !timers.has(id) && !ready.has(id)) ready.set(id, false);
    pump();
  }
  function retry(id: string, manual = true) {
    const timer = timers.get(id);
    if (timer === undefined) return;
    clock.clearTimeout(timer);
    timers.delete(id);
    ready.set(id, manual);
    pump();
  }
  return { follow, retry };
}

// Keep the identity of every project through counting. Item, approval and run IDs are local.
interface Project {
  id: string;
  name: string;
  href: string;
}
/** The factory has these projects but serves nothing of them yet, so what goes on in them is unknown. */
export function unopened(list: ProjectList | undefined): Project[] {
  if (list?.state !== "listed") return [];
  const open = new Set(list.rows.flatMap((row) => (canOpen(row) ? [row.projectId] : [])));
  return list.rows.flatMap((row) =>
    row.projectId && row.state !== "refused" && !open.has(row.projectId)
      ? [{ id: row.projectId, name: `${row.name} · ${projectLook(row.state)}`, href: "#settings/projects" }]
      : [],
  );
}
export function together(
  choices: readonly Project[],
  answers: Answers,
  now: number,
  partialList: boolean,
  oldest = false,
) {
  const unique = new Map(choices.map((p) => [p.id, p]));
  const projects = [...unique.values()].map((choice) => {
    const { id } = choice;
    const project = { ...choice, url: `/?project=${encodeURIComponent(id)}` };
    const { board, since } = answers.get(id) ?? {};
    if (board?.projectId !== id)
      return isLate(since, now) ? { project, problem: "Unavailable" } : { project, loading: true };
    return { project, data: summary(board, now, isFresh({ board, problem: since }, now), oldest), board };
  });
  const known = projects.flatMap((p) => (p.data ? [p] : []));
  const loading = projects.some((p) => p.loading);
  const missing = !projects.length || known.length !== projects.length;
  function sum(key: "agents" | "total" | "active") {
    const counts = known.map(({ data }) => data[key]);
    if (loading) return COMING;
    return missing || partialList || counts.includes("?") ? "?" : String(counts.reduce((n, c) => n + Number(c), 0));
  }
  const totals = { agents: sum("agents"), total: sum("total"), active: sum("active") };
  const today = known.reduce((n, { data }) => n + data.today.length, 0);
  const needs = known
    .flatMap(({ data, project }) =>
      data.needs.flatMap((n, i) => {
        const row = data.rows[i];
        return row ? [{ need: { ...n, project }, row }] : [];
      }),
    )
    .sort((a, b) => compareDecisions(a.row, b.row, oldest))
    .map((entry) => entry.need);
  // Old answers count, too. The page then says since when the oldest of them stands.
  const [oldestRead] = known.flatMap(({ data }) => (data.fresh ? [] : [data.asOf])).toSorted();
  return {
    projects,
    known,
    asOf: oldestRead,
    needs,
    ...totals,
    gaps: Object.values(totals).includes("?"),
    deliveries: String(today),
    deliveriesComplete: !missing && !partialList && known.every(({ data }) => data.deliveriesComplete),
  };
}
