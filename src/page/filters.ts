// Which of the loaded rows the board and its list show: search, status, pages and the selected row. Pure.
import type { Lane, LaneRow, Lanes } from "./lanes.ts";
import { stageName } from "./path.ts";
import { isPaused, OVER } from "./view.ts";

type Status = "all" | Lane | "blocked" | "paused" | "stopped" | "failed" | "cancelled" | "unknown";
export interface Filter {
  readonly query: string;
  readonly status: Status;
}
/** Zero-based. */
export interface Pages extends Readonly<Record<Lane | "list", number>> {
  /** Whether the older deliveries are open. */
  readonly older: boolean;
}
export interface RowPage {
  readonly rows: readonly LaneRow[];
  readonly page: number;
  /** The matches among what was loaded. An incomplete read can't tell how many more there are. */
  readonly total: number;
  /** The first and last row shown, counted from 1. Both are 0 without rows. */
  readonly from: number;
  readonly to: number;
  readonly hasPrevious: boolean;
  readonly hasNext: boolean;
  /** Absent once the selected row is not among the matches. */
  readonly selected?: string;
}
export interface FilteredLanes {
  readonly queue: RowPage;
  readonly progress: RowPage;
  readonly attention: RowPage;
  /** `more` counts the matches that are folded away while the older deliveries are closed. */
  readonly delivered: RowPage & { readonly more: number };
  readonly taken_over: RowPage;
  readonly list: RowPage;
  readonly coverage: Lanes["coverage"];
}

const SIZE = 50;
const RECENT = 3;

/** An item that ends or has ended is not stopped, whatever its last run says. */
function isStopped({ record }: LaneRow): boolean {
  if (!record || OVER.includes(record.status.status)) return false;
  const { tasks } = record.status;
  return (
    record.progress.waitsFor?.kind === "resume" ||
    (tasks.variant === "known" && tasks.items.some(({ run }) => run?.phase === "stopped"))
  );
}

function hasStatus(row: LaneRow, status: Status): boolean {
  switch (status) {
    case "all":
      return true;
    case "blocked":
      return row.tracker !== undefined && (row.tracker.state === "waiting" || row.tracker.blockers.length > 0);
    case "paused":
      return row.record?.status.status === "paused" || isPaused(row.card);
    case "stopped":
      return isStopped(row);
    case "failed":
      return row.group === "failed";
    case "cancelled":
    case "unknown":
      return row.state === status;
    default:
      return row.lane === status;
  }
}

function hasText({ key, title, priority, group, state, itemId, record }: LaneRow, sought: string): boolean {
  const stage = record?.status.stage;
  return [key, title, priority, group, state?.replaceAll("_", " "), itemId, stage && stageName(stage.stageId)].some(
    (value) => value?.toLowerCase().includes(sought),
  );
}

export function filterRows(rows: readonly LaneRow[], { query, status }: Filter): readonly LaneRow[] {
  const sought = query.trim().toLowerCase();
  return rows.filter((row) => hasStatus(row, status) && hasText(row, sought));
}

/** The page with the selected row, when there is one, and otherwise the page asked for. */
export function pageOf(rows: readonly LaneRow[], page: number, selected?: string): RowPage {
  const total = rows.length;
  const found = rows.findIndex(({ id }) => id === selected);
  const asked = Number.isInteger(page) && page >= 0 && page * SIZE < total ? page : 0;
  const shown = found < 0 ? asked : Math.floor(found / SIZE);
  const start = shown * SIZE;
  const slice = rows.slice(start, start + SIZE);
  const to = start + slice.length;
  return {
    rows: slice,
    page: shown,
    total,
    from: total && start + 1,
    to,
    hasPrevious: shown > 0,
    hasNext: to < total,
    ...(found >= 0 && selected !== undefined && { selected }),
  };
}

/** The last deliveries. A selected one that is folded away stays selected. */
function recentOf(rows: readonly LaneRow[], selected?: string): FilteredLanes["delivered"] {
  const recent = rows.slice(0, RECENT);
  return {
    ...pageOf(recent, 0),
    total: rows.length,
    more: rows.length - recent.length,
    ...(selected !== undefined && rows.some(({ id }) => id === selected) && { selected }),
  };
}

export function filteredLanes(lanes: Lanes, filter: Filter, pages: Pages, selected?: string): FilteredLanes {
  const matches = filterRows(lanes.rows, filter);
  const of = (lane: Lane) => matches.filter((row) => row.lane === lane);
  const column = (lane: Lane) => pageOf(of(lane), pages[lane], selected);
  return {
    queue: column("queue"),
    progress: column("progress"),
    attention: column("attention"),
    delivered: pages.older ? { ...column("delivered"), more: 0 } : recentOf(of("delivered"), selected),
    taken_over: column("taken_over"),
    list: pageOf(matches, pages.list, selected),
    coverage: lanes.coverage,
  };
}
