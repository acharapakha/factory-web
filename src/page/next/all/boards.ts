import { projectLook } from "@acharapakha/factory-client/words";
import type { ProjectList } from "../../../projects.ts";
import type { Board } from "../../../reads.ts";
import {
  BOARD_EVERY_MS,
  type BoardController,
  type Clock,
  type QueueState,
  realClock,
  type TimerHandle,
} from "../../controller.ts";
import { compareDecisions } from "../../decisions.ts";
import type { LaneRow } from "../../lanes.ts";
import { canOpen } from "../../project-words.ts";
import { isLate, lostParts } from "../../silence.ts";
import { isRefusal } from "../../source.ts";
import { isFresh } from "../../view.ts";
import { FULL_PLACES_NOTICE } from "../board/model.ts";
import { COMING, OVERVIEW_LIMIT, overviewGroups, readyFirst, summary } from "../overview/summary.ts";

export interface Answer {
  /** The last one that arrived. */
  readonly board?: Board;
  /** The last tracker queue read for this project, when asked. */
  readonly queue?: QueueState;
  /** Since when no newer one comes. */
  readonly since?: number;
}
export type Answers = ReadonlyMap<string, Answer>;

// The selected project's regular board poll occupies the fourth place.
// Queue each returning project behind the ones that haven't answered yet.
export function watchBoards(
  read: BoardController["readProject"],
  publish: (answers: Answers) => void,
  clock: Clock = realClock,
  /** What was read before. Whoever keeps it finds it again after another page. */
  answers = new Map<string, Answer>(),
  readQueue?: BoardController["readProjectQueue"],
) {
  let idle = true;
  let wantQueue = false;
  const ready = new Map<string, boolean>();
  const active = new Map<string, () => void>();
  const timers = new Map<string, TimerHandle>();
  function pump() {
    for (const [id, manual] of ready) {
      if (active.size >= 3) break;
      ready.delete(id);
      const askQueue = wantQueue && !!readQueue;
      let left = askQueue ? 2 : 1;
      const done = () => {
        if (--left > 0) return;
        active.delete(id);
        timers.set(
          id,
          clock.setTimeout(() => retry(id, false), BOARD_EVERY_MS),
        );
        publish(new Map(answers));
        pump();
      };
      const cancelBoard = read(
        id,
        (result) => {
          const previous = answers.get(id);
          const { board: last, since = clock.now(), queue } = previous ?? {};
          const next = result.ok && result.value.projectId === id ? result.value : undefined;
          const lost = next && lostParts(last, next) && !isLate(since, clock.now());
          const savedQueue = queue ? { queue } : {};
          if (next)
            answers.set(
              id,
              lost ? { ...(last && { board: last }), since, ...savedQueue } : { board: next, ...savedQueue },
            );
          // For a refused project there is nothing to wait for. Its last answer went with the refusal.
          else
            answers.set(id, {
              ...previous,
              since: !result.ok && isRefusal(result.problem) ? 0 : since,
            });
          done();
        },
        manual,
      );
      const cancelQueue = askQueue
        ? readQueue(id, (result) => {
            const current = answers.get(id) ?? {};
            const previous = current.queue;
            const next = result.ok && result.value.projectId === id ? result.value : undefined;
            const queue: QueueState = next
              ? { queue: next, readAt: clock.now(), failed: false, refreshing: false }
              : {
                  ...(previous?.queue && { queue: previous.queue }),
                  ...(previous?.readAt !== undefined && { readAt: previous.readAt }),
                  failed: true,
                  refreshing: false,
                };
            answers.set(id, { ...current, queue });
            done();
          })
        : undefined;
      active.set(id, () => {
        cancelBoard();
        cancelQueue?.();
      });
    }
  }
  function follow(ids: readonly string[], paused = false, withQueue = false) {
    const queueAdded = withQueue && !wantQueue;
    wantQueue = withQueue;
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
    if (queueAdded) {
      for (const id of wanted) {
        const timer = timers.get(id);
        if (!answers.get(id)?.queue && timer !== undefined) {
          clock.clearTimeout(timer);
          timers.delete(id);
        }
      }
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
function interleave<T>(lists: readonly (readonly T[])[]): T[] {
  const result: T[] = [];
  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i++) {
    for (const list of lists) {
      const item = list[i];
      if (item !== undefined) result.push(item);
    }
  }
  return result;
}

export interface ProjectLaneRow {
  readonly project: Project & { readonly url: string };
  readonly row: LaneRow;
  readonly rows: readonly LaneRow[];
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
    const { board, queue, since } = answers.get(id) ?? {};
    if (board?.projectId !== id)
      return isLate(since, now) ? { project, problem: "Unavailable" } : { project, loading: true };
    const data = summary(board, now, isFresh({ board, problem: since }, now), oldest);
    const groups = overviewGroups(board, queue ?? { failed: false, refreshing: false }, data);
    return { project, data, groups, board };
  });
  const known = projects.flatMap((p) => (p.data ? [p] : []));
  const loading = projects.some((p) => p.loading);
  const missing = !projects.length || known.length !== projects.length;
  function sum(key: "agents" | "total" | "active") {
    const counts = known.map(({ data }) => data[key]);
    if (loading) return COMING;
    return missing || partialList || counts.includes("?") ? "?" : String(counts.reduce((n, c) => n + Number(c), 0));
  }
  function sumGroup(key: "attentionCount" | "progressCount" | "nextUpCount" | "blockedCount") {
    const counts = known.map(({ groups }) => groups[key]);
    if (loading || counts.includes(COMING)) return COMING;
    const queueGap =
      (key === "nextUpCount" || key === "blockedCount") && known.some(({ groups }) => groups.incompleteQueue);
    return missing || partialList || counts.includes("?") || queueGap
      ? "?"
      : String(counts.reduce((n, c) => n + Number(c), 0));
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
  const rowsOf = (key: "nextUp" | "blocked" | "takenOver" | "done"): ProjectLaneRow[] =>
    interleave(
      known.map(({ project, groups }) =>
        groups[key].map((row): ProjectLaneRow => ({ project, row, rows: groups.rows })),
      ),
    );
  const nextUpAll = readyFirst(rowsOf("nextUp"), ({ row }) => row);
  const blockedAll = rowsOf("blocked");
  const takenOverAll = rowsOf("takenOver");
  const doneAll = rowsOf("done");
  const nextUpShown = nextUpAll.slice(0, OVERVIEW_LIMIT);
  const blockedShown = blockedAll.slice(0, OVERVIEW_LIMIT);
  const doneShown = doneAll.slice(0, OVERVIEW_LIMIT);
  const withReady = known.filter(({ groups }) => groups.nextUp.some((r) => r.group === "ready"));
  const fullProjects = withReady.filter(({ groups }) => !!groups.fullNotice);
  const fullNotice =
    fullProjects.length === 0
      ? undefined
      : fullProjects.length === withReady.length
        ? FULL_PLACES_NOTICE
        : `${fullProjects.map(({ project }) => project.name).join(", ")}: ${FULL_PLACES_NOTICE}`;
  // Old answers count, too. The page then says since when the oldest of them stands.
  const [oldestRead] = known.flatMap(({ data }) => (data.fresh ? [] : [data.asOf])).toSorted();
  return {
    projects,
    known,
    asOf: oldestRead,
    needs,
    ...totals,
    attentionCount: sumGroup("attentionCount"),
    progressCount: sumGroup("progressCount"),
    nextUpCount: sumGroup("nextUpCount"),
    blockedCount: sumGroup("blockedCount"),
    takenOverCount: String(takenOverAll.length),
    doneCount: String(doneAll.length),
    nextUpShown,
    blockedShown,
    takenOverAll,
    doneShown,
    fullNotice,
    gaps: Object.values(totals).includes("?"),
    deliveries: String(today),
    deliveriesComplete: !missing && !partialList && known.every(({ data }) => data.deliveriesComplete),
  };
}
