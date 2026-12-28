// The tickets of the board and the arrows between them, as data for a graph. Pure.
import type { TicketQueue } from "../../../queue-read.ts";
import type { Group, Lane, LaneRow } from "../../lanes.ts";

type Ticket = NonNullable<TicketQueue["answer"]>["list"]["tickets"][number];

/** `owner`: waits for the owner. */
export type NodeState = "ready" | "working" | "owner" | "blocked" | "failed" | "unknown" | "delivered";

export interface GraphNode {
  readonly key: string;
  readonly title?: string;
  readonly state: NodeState;
  /** Absent for a blocker that isn't among the rows. */
  readonly row?: LaneRow;
}

export interface GraphEdge {
  /** The key of the ticket that blocks. */
  readonly from: string;
  /** The key of the ticket that waits. */
  readonly to: string;
  /** Whether the waiting ticket is blocked now. */
  readonly holds: boolean;
  readonly circle: boolean;
}

export interface Graph {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  /** `unknown`: the tracker gave no answer, so nobody can tell which arrows there are. */
  readonly links: "known" | "unknown";
}

/** Of several rows of one ticket, the one in the first of these lanes stands for it. */
const FIRST: readonly Lane[] = ["attention", "progress", "queue", "delivered"];

/** The groups of the work that the factory has under way. No blocker changes their state. */
const UNDER_WAY: Partial<Record<Group, NodeState>> = {
  approval: "owner",
  needs_you: "owner",
  stuck: "owner",
  working: "working",
  waiting: "working",
  delivered: "delivered",
};

function stateOf({ group, tracker }: LaneRow, blocked: boolean): NodeState {
  const underWay = UNDER_WAY[group];
  if (underWay) return underWay;
  if (blocked) return "blocked";
  if (group === "failed") return "failed";
  // `was_ready` comes from an old answer, so it doesn't say that the ticket is ready.
  return group === "ready" || (group === "cancelled" && tracker?.state === "ready") ? "ready" : "unknown";
}

/**
 * `tickets` is the tracker's list for the project of the rows, undefined without an answer. The rows alone don't do: a
 * ticket that is worked on usually has no tracker card there, so what it waits for is only in the list.
 *
 * `shown` are the rows that search and filters leave. Only their tickets are in the graph, each with one of these rows.
 * The arrows and circles are still those of all tickets. A delivered ticket is there if it is among them, or if an open
 * ticket waits for it.
 */
export function graphOf(
  rows: readonly LaneRow[],
  tickets: readonly Ticket[] | undefined,
  shown?: readonly LaneRow[],
): Graph {
  const sought = shown && new Set(shown.map(({ key }) => key));
  const eligible = shown ? rows.filter((row) => !sought?.has(row.key) || shown.includes(row)) : rows;
  const listed = new Map(tickets?.map((ticket) => [ticket.key, ticket]));
  const rowOfKey = new Map<string, LaneRow>();
  for (const row of eligible.toSorted((a, b) => FIRST.indexOf(a.lane) - FIRST.indexOf(b.lane)))
    if (!rowOfKey.has(row.key)) rowOfKey.set(row.key, row);

  // What each open ticket waits for, each blocker once, with the state that the tracker gives it.
  const before = new Map<string, ReadonlyMap<string, Ticket["dependsOn"][number]["state"]>>();
  for (const { key, lane } of rowOfKey.values()) {
    if (lane === "delivered") continue;
    const open = listed.get(key)?.dependsOn.filter(({ state }) => state !== "closed") ?? [];
    before.set(key, new Map(open.map((each) => [each.key, each.state])));
  }
  const named = new Set([...before.values()].flatMap((blockers) => [...blockers.keys()]));

  /** Whether `key` waits for `other`, directly or through others. Only an open dependency can be part of a circle. */
  function waitsFor(key: string, other: string): boolean {
    const found = new Set([key]);
    // A set also yields what is added while it is walked.
    for (const each of found)
      for (const [blocker, state] of before.get(each) ?? []) {
        if (state !== "open") continue;
        if (blocker === other) return true;
        found.add(blocker);
      }
    return false;
  }

  const nodeOf = (key: string, state: NodeState, title: string | undefined): GraphNode => ({
    key,
    ...(title !== undefined && { title }),
    state,
  });
  const nodes: GraphNode[] = eligible.flatMap((row) => {
    const { key, title, lane } = row;
    if (rowOfKey.get(key) !== row || (lane === "delivered" && !named.has(key) && !sought?.has(key))) return [];
    return { ...nodeOf(key, stateOf(row, !!before.get(key)?.size), title), row };
  });
  for (const key of named) {
    if (rowOfKey.has(key)) continue;
    const ticket = listed.get(key);
    nodes.push(nodeOf(key, ticket?.state === "started" ? "working" : "unknown", ticket?.title));
  }

  const stateOfKey = new Map(nodes.map(({ key, state }) => [key, state]));
  const edges = [...before].flatMap(([to, blockers]) =>
    [...blockers].map(([from, state]) => ({
      from,
      to,
      holds: stateOfKey.get(to) === "blocked",
      circle: state === "open" && (from === to || waitsFor(from, to)),
    })),
  );
  const links = tickets ? "known" : "unknown";
  if (!sought) return { nodes, edges, links };
  const left = nodes.filter(({ key }) => sought.has(key));
  const present = new Set(left.map(({ key }) => key));
  return { nodes: left, edges: edges.filter(({ from, to }) => present.has(from) && present.has(to)), links };
}
