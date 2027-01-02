import { sayingOf } from "../../checkpoints.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import { stageName } from "../../path.ts";
import type { ProjectsSnapshot } from "../../projects-store.ts";
import { hashOf } from "../../routes.ts";
import { isLate } from "../../silence.ts";
import { clock, itemOf, unknownTrackerState } from "../../view.ts";
import { phaseName } from "../agents/phase.ts";
import { names, rowPresentation } from "../board/model.ts";
import { Blockers } from "../board/Queue.tsx";
import { LoadingPage } from "../Loading.tsx";
import { boardRoute, type ListRoute, overview } from "../navigation.ts";
import { AgentLink, Decisions } from "../overview/Overview.tsx";
import { Section } from "../overview/Section.tsx";
import { COMING, noDeliveries, noneNextUp } from "../overview/summary.ts";
import { TicketCard } from "../overview/TicketCard.tsx";
import type { Options } from "../shell/Scope.tsx";
import { Count, countReason } from "../ui/Count.tsx";
import { Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import { type Answer, type ProjectLaneRow, together, unopened } from "./boards.ts";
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
  const inbox = page.page === "inbox";
  const agents = page.page === "agents";
  const { answers } = useBoards({ ...props, withQueue: !inbox && !agents });
  const silent = isLate(snapshot.silentSince, now);
  const limited = snapshot.list?.state === "older";
  const closed = unopened(snapshot.list);
  // Nobody serves these, so there is nothing to wait for.
  for (const { id } of closed) answers.set(id, { since: 0 });
  const all = together([...choices, ...closed], answers, now, limited, page.choices.oldest === "1");
  const { known, needs, gaps } = all;
  const stopping = known.some(({ data }) => rowsOf(data, "stopping").length);

  function projectCards(items: readonly ProjectLaneRow[], list = false) {
    return (
      <div className={list ? "surface rows" : "cards"}>
        {items.map(({ project, row, rows }) => {
          const data = known.find((p) => p.project.id === project.id)?.data;
          if (!data) return null;
          return (
            <TicketCard
              key={JSON.stringify([project.id, row.id])}
              {...{ data, project, list }}
              card={row.card}
              work={row.agentWork}
              ticket={row.key}
              title={row.title}
              priority={list ? row.priority : undefined}
              {...(!row.card && {
                badge: rowPresentation(row),
                href: project.url + hashOf({ ...boardRoute, choices: { lane: row.lane } }),
              })}
              base={overview}
            >
              <Blockers row={row} rows={rows} base={overview} plain />
            </TicketCard>
          );
        })}
      </div>
    );
  }

  function progressSection() {
    const rows = known.flatMap(({ data, groups, project }) =>
      groups.progress.map((row) => (
        <TicketCard
          key={JSON.stringify([project.id, row.id])}
          {...{ data, project }}
          card={row.card}
          work={row.agentWork}
          ticket={row.key}
          title={row.title}
          {...(!row.card && {
            badge: rowPresentation(row),
            href: project.url + hashOf({ ...boardRoute, choices: { lane: row.lane } }),
          })}
          base={overview}
        >
          <Blockers row={row} rows={groups.rows} base={overview} plain />
        </TicketCard>
      )),
    );
    return (
      <>
        <Section title={names.progress} count={all.progressCount} />
        {rows.length ? (
          <div className="cards">{rows}</div>
        ) : (
          <p>
            {all.progressCount === COMING ? (
              <Skeleton />
            ) : all.progressCount === "0" ? (
              "No active runs"
            ) : (
              "Active work is unknown."
            )}
          </p>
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
              {row.title && <strong>{row.title}</strong>}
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
            headingCount={inbox ? undefined : all.attentionCount}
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
              {progressSection()}
              <Section title={names.queue} count={all.nextUpCount} />
              {all.fullNotice && <p className="muted small">{all.fullNotice}</p>}
              {all.nextUpShown.length ? (
                projectCards(all.nextUpShown, true)
              ) : all.nextUpCount === COMING ? (
                <Skeleton shape="rows" />
              ) : (
                <p>{noneNextUp(all.nextUpCount)}</p>
              )}
              <Section title={names.blocked} count={all.blockedCount} />
              {all.blockedShown.length ? (
                projectCards(all.blockedShown, true)
              ) : all.blockedCount === COMING ? (
                <Skeleton shape="rows" />
              ) : (
                <p>{all.blockedCount === "0" ? "Nothing waiting for another ticket." : "Queue unavailable."}</p>
              )}
              <Section title={names.taken_over} count={all.takenOverCount} />
              {all.takenOverAll.length > 0 ? (
                <>
                  <Notice>{unknownTrackerState}</Notice>
                  {projectCards(all.takenOverAll)}
                </>
              ) : (
                <p>None taken over.</p>
              )}
              <Section title={names.delivered} count={all.doneCount} />
              {all.doneShown.length ? (
                <>
                  {projectCards(all.doneShown, true)}
                  <p className="muted small">Costs are unknown here. Open a project to see them.</p>
                </>
              ) : (
                <p>{noDeliveries(all.deliveriesComplete)}</p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
