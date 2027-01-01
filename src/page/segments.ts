// The segments of a ticket's bar: each part of its path, with what was recorded of the visits to it.
// Pure, so it can be tested without a browser.
import type { Visits } from "../reads.ts";
import type { CheckpointsRead } from "./checkpoint-reads.ts";
import { type Part, type PartState, type Path, pathLine, stageName, wordOf } from "./path.ts";

type Pass = Visits[number];

export interface Segment {
  readonly part: Part;
  readonly word: string;
  /** Whether the ticket is in this part now, as far as a fresh answer says. */
  readonly current: boolean;
  /**
   * In the order of entry, and none of them need be the present one. Absent without a read, and for a part that has no
   * visit of its own. An empty list proves no skip.
   */
  readonly visits?: Visits;
  /** The time of all visits to a finished part. Absent unless each of them tells it. */
  readonly tookMs?: number;
}
export interface Segments {
  readonly parts: readonly Segment[];
  readonly again: boolean;
  readonly partial: boolean;
  readonly fresh: boolean;
  /** The path in one line. */
  readonly line: string;
  /** Whether there are visits, and whether they are only those of an earlier answer. */
  readonly read: "none" | "read" | "old";
  /** Visits that belong to no single part. */
  readonly unassigned: Visits;
}

/** The stages that are one part each. Shipping is several parts, and its visit can't be divided among them. */
const OWN_PART = new Set(["implement", "review", "brief", "investigate"].map(stageName));
const CURRENT: ReadonlySet<PartState> = new Set<PartState>(["now", "needs_you", "stuck"]);

const isOf = ({ name }: Part, { stageId }: Pass) =>
  stageId !== null &&
  // A path that is partial names its one part after the stage itself.
  (name === `Step “${stageId}”` || (OWN_PART.has(name) && name === stageName(stageId)));

function lengthOf({ startedAt, endedAt }: Pass): number | undefined {
  if (startedAt === null || endedAt === null) return undefined;
  const length = Date.parse(endedAt) - Date.parse(startedAt);
  // An invalid time gives NaN, which isn't at least 0 either.
  return length >= 0 ? length : undefined;
}

function totalOf(visits: Visits): number | undefined {
  let total = 0;
  for (const visit of visits) {
    const length = lengthOf(visit);
    if (length === undefined) return undefined;
    total += length;
  }
  return visits.length > 0 ? total : undefined;
}

export function segmentsOf(path: Path | undefined, read: CheckpointsRead = { state: "none" }): Segments | undefined {
  if (!path) return undefined;
  const { again, partial, fresh } = path;
  const passes = read.state === "read" ? read.visits : undefined;
  const parts = path.parts.map((part): Segment => {
    const visits =
      passes && (partial || OWN_PART.has(part.name)) ? passes.filter((pass) => isOf(part, pass)) : undefined;
    const tookMs = visits && part.state === "done" ? totalOf(visits) : undefined;
    return {
      part,
      word: wordOf(part, fresh),
      current: fresh && CURRENT.has(part.state),
      ...(visits && { visits }),
      ...(tookMs !== undefined && { tookMs }),
    };
  });
  return {
    parts,
    again,
    partial,
    fresh,
    line: pathLine(path),
    read: read.state === "read" ? (read.old ? "old" : "read") : "none",
    unassigned: passes?.filter((pass) => !path.parts.some((part) => isOf(part, pass))) ?? [],
  };
}
