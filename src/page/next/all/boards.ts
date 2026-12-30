import { projectLook } from "@acharapakha/factory-client/words";
import type { ProjectList } from "../../../projects.ts";
import type { Board } from "../../../reads.ts";
import { BOARD_EVERY_MS, type BoardController, type Clock, realClock, type TimerHandle } from "../../controller.ts";
import { compareDecisions } from "../../decisions.ts";
import { canOpen } from "../../project-words.ts";
import { isFresh } from "../../view.ts";
import { count, summary } from "../overview/summary.ts";

export type Answers = ReadonlyMap<string, Board | null>;

// The selected project's regular board poll occupies the fourth place.
// Queue each returning project behind the ones that haven't answered yet.
export function watchBoards(
  read: BoardController["readProject"],
  publish: (answers: Answers) => void,
  clock: Clock = realClock,
) {
  const answers = new Map<string, Board | null>();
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
            answers.set(id, result.ok && result.value.projectId === id ? result.value : null);
            timers.set(
              id,
              clock.setTimeout(() => retry(id, false), BOARD_EVERY_MS),
            );
            publish(new Map(answers));
            pump();
          },
          manual,
        ),
      );
    }
  }
  function follow(ids: readonly string[]) {
    const wanted = new Set(ids);
    for (const id of ready.keys()) if (!wanted.has(id)) ready.delete(id);
    for (const [id, cancel] of active)
      if (!wanted.has(id)) {
        cancel();
        active.delete(id);
      }
    for (const [id, timer] of timers)
      if (!wanted.has(id)) {
        clock.clearTimeout(timer);
        timers.delete(id);
      }
    const size = answers.size;
    for (const id of answers.keys()) if (!wanted.has(id)) answers.delete(id);
    if (size !== answers.size) publish(new Map(answers));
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
/** A count of one project is whole without a sign: "2+" is at least two, and "?" is unknown. */
const isWhole = (count: string) => /^\d+$/.test(count);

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
    const board = answers.get(id);
    if (board === undefined) return { project, problem: "Loading…" };
    if (!board || board.projectId !== id) return { project, problem: "Unavailable" };
    if (!isFresh({ board }, now)) return { project, problem: "Out of date" };
    return { project, data: summary(board, now, true, oldest), board };
  });
  const known = projects.flatMap((p) => (p.data ? [p] : []));
  const partial = partialList || !projects.length || known.length !== projects.length;
  function sum(key: "agents" | "total" | "deliveries" | "active") {
    const counts = known.map(({ data }) => data[key]);
    return count(
      counts.reduce((n, c) => n + (Number.parseInt(c, 10) || 0), 0),
      partial || !counts.every(isWhole),
    );
  }
  const needs = known
    .flatMap(({ data, project }) =>
      data.needs.flatMap((n, i) => {
        const row = data.rows[i];
        return row ? [{ need: { ...n, project }, row }] : [];
      }),
    )
    .sort((a, b) => compareDecisions(a.row, b.row, oldest))
    .map((entry) => entry.need);
  return {
    projects,
    known,
    needs,
    gaps: partial || known.some(({ data: d }) => ![d.agents, d.total, d.deliveries, d.active].every(isWhole)),
    agents: sum("agents"),
    total: sum("total"),
    deliveries: sum("deliveries"),
    active: sum("active"),
  };
}
