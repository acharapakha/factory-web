import { useLayoutEffect, useMemo, useState } from "react";
import { sayingOf } from "../../checkpoints.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import { stageName } from "../../path.ts";
import { isOld } from "../../project-words.ts";
import type { ProjectsSnapshot } from "../../projects-store.ts";
import { hashOf } from "../../routes.ts";
import { phaseName } from "../agents/phase.ts";
import { type ListRoute, overview } from "../navigation.ts";
import { Decisions, Section } from "../overview/Overview.tsx";
import { TicketCard } from "../overview/TicketCard.tsx";
import type { Options } from "../shell/Scope.tsx";
import { Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { type Answers, together, unopened, watchBoards } from "./boards.ts";
import "./all.css";

interface Props {
  controller: BoardController;
  state: BoardSnapshot;
  snapshot: ProjectsSnapshot;
  choices: Options;
  current: string;
  page: ListRoute;
}

function useBoards({ controller, choices, current, state: { connection } }: Props) {
  const [others, publish] = useState<Answers>(new Map());
  const follow = useMemo(() => watchBoards(controller.readProject, publish), [controller]);
  useLayoutEffect(() => {
    const ids = choices.map((p) => p.id).filter((id) => id !== current);
    function update() {
      follow(document.hidden ? [] : ids);
    }
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, [choices, current, follow]);
  useLayoutEffect(() => () => follow([]), [follow]);
  const answers = new Map(others);
  if (current) answers.set(current, connection.state === "shown" && !connection.problem ? connection.board : null);
  return answers;
}

type Data = ReturnType<typeof together>["known"][number]["data"];
type Group = "running" | "stopping" | "waiting" | "automated" | "held";
function rowsOf({ runs }: Data, group: Group) {
  return group === "stopping"
    ? runs.other.filter((run) => run.phase === "stopping" && run.taskState === "running")
    : runs[group];
}

type Counts = Pick<ReturnType<typeof together>, "agents" | "total" | "deliveries">;
function Counts({ data }: { data: Counts }) {
  return (
    <span className="row small">
      <span>
        <b>{data.agents}</b> at work
      </span>
      <span>
        <b>{data.total}</b> {data.total === "1" ? "needs" : "need"} you
      </span>
      <span>
        <b>{data.deliveries}</b> delivered today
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
  const answers = useBoards(props);
  const old = isOld(snapshot, now);
  const limited = snapshot.list?.state === "older";
  const closed = unopened(snapshot.list);
  for (const { id } of closed) answers.set(id, null);
  const all = together([...choices, ...closed], answers, now, old || limited, page.choices.oldest === "1");
  const { known, needs, gaps } = all;
  const stopping = known.some(({ data }) => rowsOf(data, "stopping").length);
  const inbox = page.page === "inbox";
  const agents = page.page === "agents";

  function attempts(kind: "work" | "today" | "unknown" | "failed", title: string, total?: string) {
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
        {rows.length ? (
          <div className={list ? "surface rows" : "cards"}>{rows}</div>
        ) : (
          <p>
            {total === "0"
              ? list
                ? "Nothing delivered yet."
                : "No active runs"
              : list
                ? "Today’s deliveries are unknown."
                : "Active work is unknown."}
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
        const phase =
          "phase" in row
            ? phaseName(row.phase)
            : "kind" in row
              ? { checks: "Checks", code_host: "Code host", run_slot: "Free place" }[row.kind]
              : "Held";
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
            <span className={running ? "pill teal" : "pill orange"}>
              {[row.stage && stageName(row.stage), phase].filter(Boolean).join(" · ")}
            </span>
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
          <p>{all.agents === "0" ? (stopping ? "No other active runs" : "No active runs") : "Agent count unknown"}</p>
        )}
      </>
    );
  }
  if (!choices.length)
    return (
      <Notice>
        {!snapshot.problem && !snapshot.list ? "Loading projects…" : "Project list unavailable. Totals unknown."}
      </Notice>
    );
  return (
    <>
      {limited && <Notice>This factory only lists projects available to this login. Totals may be incomplete.</Notice>}
      {old && <Notice>Project list out of date. Totals may be incomplete.</Notice>}
      <div className="surface rows projectTotals">
        <div className="row wrap">
          <strong className="grow">All projects</strong>
          <Counts data={all} />
        </div>
        {all.projects.map(({ project, data, problem }) => (
          <a key={project.id} href={project.href} className="row wrap">
            <span className="pi">
              <Icon name="cube" />
            </span>
            <span className="grow">
              {project.name}
              {data?.incomplete && <span className="sub orange">Incomplete information about {data.incomplete}</span>}
            </span>
            {data ? <Counts data={data} /> : <span className="orange">{problem}</span>}
            <Icon name="right" size={14} />
          </a>
        ))}
      </div>
      {gaps && <p className="muted small">Only fresh answers count. A + marks a minimum and ? means unknown.</p>}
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
          <Decisions base={page} inbox={inbox} data={{ needs, total: all.total, fresh: true, incomplete: "", now }} />
          {!inbox && (
            <>
              <div className="pulse">
                <a className="link" href="#agents?all=1">
                  <Icon name="agents" />
                  {all.agents === "?"
                    ? "Agent count unknown"
                    : `${all.agents} ${all.agents === "1" ? "agent" : "agents"}`}
                </a>
              </div>
              {attempts("work", "In progress", all.active)}
              {attempts("unknown", "State unknown")}
              {attempts("failed", "Failed today")}
              {attempts("today", "Delivered today", all.deliveries)}
            </>
          )}
        </>
      )}
    </>
  );
}
