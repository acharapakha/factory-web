import { sayingOf } from "../../checkpoints.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import { stageName } from "../../path.ts";
import type { ProjectsSnapshot } from "../../projects-store.ts";
import { hashOf } from "../../routes.ts";
import { isLate } from "../../silence.ts";
import { clock, itemOf, looks, unknownTrackerState } from "../../view.ts";
import { phaseName } from "../agents/phase.ts";
import { LoadingPage } from "../Loading.tsx";
import { type ListRoute, overview } from "../navigation.ts";
import { AgentLink, Decisions, Section } from "../overview/Overview.tsx";
import { COMING, noDeliveries } from "../overview/summary.ts";
import { TicketCard } from "../overview/TicketCard.tsx";
import type { Options } from "../shell/Scope.tsx";
import { Count, countReason } from "../ui/Count.tsx";
import { Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import { type Answer, refusedOnes, together, unopened } from "./boards.ts";
import { useBoards } from "./useBoards.ts";
import "./all.css";

interface Props {
  controller: BoardController;
  state: BoardSnapshot;
  snapshot: ProjectsSnapshot;
  choices: Options;
  current: string;
  page: ListRoute;
  kept: Map<string, Answer>;
}

type Data = ReturnType<typeof together>["known"][number]["data"];
type Group = "running" | "stopping" | "waiting" | "automated" | "held";
function rowsOf({ runs }: Data, group: Group) {
  return group === "stopping"
    ? runs.other.filter((run) => run.phase === "stopping" && run.taskState === "running")
    : runs[group];
}

type Counts = Pick<ReturnType<typeof together>, "active" | "agents" | "total" | "deliveries">;
function totalsReason(data: Counts) {
  return countReason(data.active, data.agents, data.total, data.deliveries);
}

function Counts({ data }: { data: Counts }) {
  return (
    <span className="row small">
      <span>
        <Count inline="total" value={data.active} /> in progress
      </span>
      <span>
        <Count inline="total" value={data.agents} /> {data.agents === "1" ? "agent" : "agents"} at work
      </span>
      <span>
        <Count inline="total" value={data.total} /> {data.total === "1" ? "needs" : "need"} you
      </span>
      <span>
        <Count inline="total" value={data.deliveries} /> delivered today
      </span>
    </span>
  );
}

export default function AllProjects(props: Props) {
  const {
    choices,
    page,
    snapshot,
    state: { now },
  } = props;
  const { answers } = useBoards(props);
  const silent = isLate(snapshot.silentSince, now);
  const limited = snapshot.list?.state === "older";
  const closed = [...unopened(snapshot.list), ...refusedOnes(snapshot.refused)];
  // Nobody serves these, so there is nothing to wait for.
  for (const { id } of closed) answers.set(id, { since: 0 });
  const all = together([...choices, ...closed], answers, now, limited, page.choices.oldest === "1");
  const { known, needs, gaps } = all;
  const stopping = known.some(({ data }) => rowsOf(data, "stopping").length);
  const inbox = page.page === "inbox";
  const agents = page.page === "agents";

  function attempts(kind: "work" | "today" | "unknown" | "failed" | "takenOver", title: string, total?: string) {
    const list = kind === "today" || kind === "failed";
    const rows = known.flatMap(({ data, project }) =>
      data[kind].map((card) => (
        <TicketCard
          key={JSON.stringify([project.id, card.itemId])}
          {...{ card, data, project, list }}
          base={overview}
        />
      )),
    );
    if (!rows.length && !total) return null;
    return (
      <>
        <Section title={title} {...(total && { count: total })} />
        {kind === "takenOver" && <Notice>{unknownTrackerState}</Notice>}
        {rows.length ? (
          <div className={list ? "surface rows" : "cards"}>{rows}</div>
        ) : (
          <p>
            {total === COMING ? (
              <Skeleton />
            ) : list ? (
              noDeliveries(all.deliveriesComplete)
            ) : total === "0" ? (
              "No active runs"
            ) : (
              "Active work is unknown."
            )}
          </p>
        )}
        {kind === "today" && rows.length > 0 && (
          <p className="muted small">Costs are unknown here. Open a project to see them.</p>
        )}
      </>
    );
  }

  function runs(group: Group, title: string) {
    const running = group === "running";
    const rows = known.flatMap(({ data, project, board }) =>
      rowsOf(data, group).map((row) => {
        const run = "runId" in row ? row.runId : undefined;
        const step = running && sayingOf(board, run);
        const phase = "phase" in row ? phaseName(row.phase) : undefined;
        const status = itemOf(board, row.itemId, data.now).card?.presentation;
        const href =
          project.url +
          hashOf({ kind: "page", page: "agents", choices: {}, peek: { name: row.itemId, tab: running ? 1 : 0 } });
        return (
          <a key={JSON.stringify([project.id, row.itemId, run])} href={href} className="row wrap">
            <span className="pi">
              <Icon name="agents" />
            </span>
            <span className="grow">
              <span className="row wrap">
                <span className="purple">{project.name}</span>
                <span className="key">{row.ticket}</span>
                {run && <span className="muted small">{run}</span>}
              </span>
              <strong>{row.title || "Title unknown"}</strong>
              {step && (
                <span className="sub">
                  Agent · <bdi>“{step}”</bdi>
                </span>
              )}
            </span>
            {phase && (
              <span className="small">{[row.stage && stageName(row.stage), phase].filter(Boolean).join(" · ")}</span>
            )}
            {status && (
              <span className={`pill ${status.tone}`}>
                <i />
                {status.word}
              </span>
            )}
          </a>
        );
      }),
    );
    if (!rows.length && !running) return null;
    return (
      <>
        <Section title={title} {...(running && { count: all.agents })} />
        {rows.length ? (
          <div className="surface rows">{rows}</div>
        ) : (
          <p>
            {all.agents === COMING ? (
              <Skeleton />
            ) : all.agents === "0" ? (
              stopping ? (
                "No other active runs"
              ) : (
                "No active runs"
              )
            ) : (
              "Agent count unknown"
            )}
          </p>
        )}
      </>
    );
  }
  if (!choices.length)
    return !silent && !snapshot.list ? (
      <LoadingPage page={page} />
    ) : (
      <Notice>Project list unavailable. Totals unknown.</Notice>
    );
  return (
    <div className={all.asOf ? "old" : undefined}>
      {limited && <Notice>This factory only lists projects available to this login. Totals may be incomplete.</Notice>}
      <div className="surface rows projectTotals">
        <div className="row wrap">
          <strong className="grow">
            All projects{all.asOf && <span className="small"> · As of {clock(all.asOf)}</span>}
          </strong>
          <Counts data={all} />
          <span className="visuallyHidden">{totalsReason(all)}</span>
        </div>
        {all.projects.map(({ project, data, problem, loading }) => (
          <a key={project.id} href={project.href} className="row wrap" aria-description={data && totalsReason(data)}>
            <span className="pi">
              <Icon name="cube" />
            </span>
            <span className="grow">
              {project.name}
              {data && !data.fresh && <span className="small"> · As of {clock(data.asOf)}</span>}
              {data?.incomplete && <span className="sub orange">Incomplete information about {data.incomplete}</span>}
            </span>
            {data ? <Counts data={data} /> : loading ? <Skeleton /> : <span className="orange">{problem}</span>}
            <Icon name="right" size={14} />
          </a>
        ))}
      </div>
      {gaps && <p className="muted small">Only projects that could be read count.</p>}
      {agents ? (
        <>
          {runs("running", "Running agents")}
          {runs("stopping", "Stopping")}
          {runs("automated", "Automated waits")}
          {runs("waiting", "Waiting for someone")}
          {runs("held", "Held work")}
        </>
      ) : (
        <>
          <Decisions
            base={page}
            inbox={inbox}
            data={{
              needs,
              total: all.total,
              fresh: !all.asOf,
              asOf: all.asOf ?? "",
              incomplete: "",
              missingTasks: all.known.flatMap(({ data, project }) =>
                data.missingTasks.map((ticket) => `${ticket} (${project.name})`),
              ),
              now,
            }}
          />
          {!inbox && (
            <>
              <AgentLink agents={all.agents} href="#agents?all=1" />
              {attempts("work", "In progress", all.active)}
              {attempts("unknown", "State unknown")}
              {attempts("failed", "Failed today")}
              {attempts("takenOver", looks.taken_over.word)}
              {attempts("today", "Delivered today", all.deliveries)}
            </>
          )}
        </>
      )}
    </div>
  );
}
