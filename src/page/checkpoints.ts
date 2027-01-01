// What the agents of a ticket said they were doing, by stage. Pure, so it can be tested without a browser.
import type { Board, Visits } from "../reads.ts";
import type { CheckpointsRead } from "./checkpoint-reads.ts";
import { stageName } from "./path.ts";

type Checkpoint = Visits[number]["checkpoints"][number];
export interface Visit {
  readonly key: string;
  readonly name: string;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  /** The oldest first. */
  readonly steps: readonly Checkpoint[];
}
export interface CheckpointsView {
  readonly earlier: readonly Visit[];
  /** Absent when no agent had anything to tell yet. */
  readonly last?: Visit;
  /** Whether the newest step is that of the run at work. Otherwise it is only what was said last. */
  readonly now: boolean;
  /** Whether the factory gave no new answer since. */
  readonly old: boolean;
}

/** Nothing unless the factory gave an answer. `run` is the run at work, as far as anyone knows it now. */
export function checkpointsOf(read: CheckpointsRead, run: string | undefined): CheckpointsView | undefined {
  if (read.state !== "read") return undefined;
  const visits = read.visits.map(({ traversalId, stageId, startedAt, endedAt, checkpoints }) => ({
    key: traversalId,
    name: stageId === null ? "Unknown part" : (stageName(stageId) ?? `Step “${stageId}”`),
    startedAt,
    endedAt,
    steps: checkpoints,
  }));
  const last = visits.at(-1);
  const now =
    run !== undefined && !read.over && !read.old && last?.endedAt === null && last.steps.at(-1)?.runId === run;
  return { earlier: visits.slice(0, -1), ...(last && { last }), now, old: read.old };
}

/** What the agent at work said last, for the ticket's card. */
export const sayingOf = ({ checkpoints }: Board, run: string | undefined): string | undefined =>
  run === undefined ? undefined : checkpoints?.find(({ runId }) => runId === run)?.now;
