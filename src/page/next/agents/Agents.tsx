import { useId, useLayoutEffect, useMemo, useState } from "react";
import type { Board } from "../../../reads.ts";
import { type AgentRow, agentsOf } from "../../agents.ts";
import { sayingOf } from "../../checkpoints.ts";
import { type BoardController, type BoardSnapshot, type Live, RUN_OVER } from "../../controller.ts";
import { stageName } from "../../path.ts";
import { isOld } from "../../project-words.ts";
import type { ProjectsSnapshot } from "../../projects-store.ts";
import { hashOf } from "../../routes.ts";
import { type AutomatedWait, type HeldItem, PREPARING, type RunRow, WORKING } from "../../runs.ts";
import { type Card, itemOf, looks } from "../../view.ts";
import type { Summary } from "../overview/summary.ts";
import { starts } from "../settings/facts.ts";
import { type RunAction, RunButtons, RunDialog } from "../ticket/Dock.tsx";
import { StopAgent } from "../ticket/Stop.tsx";
import { Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Results } from "../ui/Results.tsx";
import { activityList, activityText, signalAge } from "./activity.ts";
import "./agents.css";

interface Props {
  board: Board;
  data: Summary;
  state: BoardSnapshot;
  controller: BoardController;
  snapshot: ProjectsSnapshot;
  covered: boolean;
  name: string;
}

function useActivity({ controller, data: { runs }, covered }: Props) {
  const [answers, publish] = useState<ReadonlyMap<string, Live>>(new Map());
  const follow = useMemo(() => activityList(controller.readActivity, publish), [controller]);
  useLayoutEffect(() => {
    const ids = runs.running.map((run) => run.runId);
    function update() {
      if (covered || document.hidden || !runs.fresh) {
        follow([]);
        // Keep the role and turn behind a peek. No previous read can describe the present on return.
        publish((previous) => {
          if (![...previous.values()].some((value) => value.state === "read" && !value.old)) return previous;
          return new Map(
            [...previous].map(([id, value]) => [id, value.state === "read" ? { ...value, old: true } : value]),
          );
        });
      } else follow(ids);
    }
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, [runs, covered, follow]);
  useLayoutEffect(() => () => follow([]), [follow]);
  return answers;
}

function peek(name: string, running = false) {
  return hashOf({ kind: "page", page: "agents", choices: {}, peek: { name, tab: running ? 1 : 0 } });
}

const phases = new Map(
  Object.entries({
    in_turn: "In turn",
    idle: "Between turns",
    recovering: "Recovering",
    attached: "Attached",
    awaiting_input: "Waiting for input",
    awaiting_approval: "Waiting for approval",
    stopped: "Stopped",
    stopping: "Stopping",
    completed: "Completed",
    failed: "Failed",
    cancelled: "Cancelled",
    superseded: "Superseded",
    suspended: "Suspended",
  }),
);

type Row = RunRow | AutomatedWait | HeldItem;
type Question = {
  card: Card;
  asked: RunAction;
  runId: string | null | undefined;
  list: "running" | "waiting" | "automated" | "held";
};
type Ask = (action: RunAction) => void;

function runIdOf(row: Row) {
  return "runId" in row ? row.runId : "kind" in row ? null : undefined;
}

function Worker({
  ask,
  run,
  live,
  silent,
  card,
  props,
}: {
  ask: Ask;
  run: AgentRow;
  silent: boolean;
  live: Live | undefined;
  card: Card;
  props: Props;
}) {
  const {
    board,
    data: { fresh },
  } = props;
  const info = useId();
  const { ticket, title, stage, runId, itemId, signal } = run;
  const activity = fresh && "role" in signal ? signal : undefined;
  const current = activity?.state === "read" ? activity.phase : run.phase;
  const over = RUN_OVER.includes(current);
  const measured =
    activity?.state === "read" && !over && activity.ageMs !== undefined ? signalAge(activity.ageMs) : undefined;
  const phase = PREPARING.includes(current) ? "Preparing" : (phases.get(current) ?? "Phase unknown");
  const role = activity?.role;
  const part = stage && stageName(stage);
  const step = fresh && !over && sayingOf(board, runId);
  return (
    <div className={silent ? "worker silent" : "worker"}>
      <a className="worktitle" href={peek(itemId, true)} aria-describedby={`${info} ${info}-activity`}>
        <span className="row wrap">
          <Icon name="agents" />
          {role ? role.charAt(0).toUpperCase() + role.slice(1) : "Agent"}
          <span className="key">{ticket}</span>
        </span>
        {title && <strong>{title}</strong>}
        {step && (
          <span className="muted">
            Agent · <bdi>“{step}”</bdi>
          </span>
        )}
      </a>
      <div className="timing small" id={info}>
        <b>
          {part && `${part} · `}
          {phase}
        </b>
        {activity?.turn != null && <p>Turn {activity.turn}</p>}
        {silent ? (
          <span className="orange">Silent{measured && ` · ${measured} since signal`}</span>
        ) : measured ? (
          <span className="green">Signal {measured} ago</span>
        ) : activity?.state === "read" && !over && activity.turn !== null && activity.freshness !== "finished" ? (
          <p>Signal time unknown</p>
        ) : null}
      </div>
      <div
        id={`${info}-activity`}
        className={!fresh || signal.state === "old" || live?.state === "unreadable" ? "snippet unavailable" : "snippet"}
      >
        {activityText(live, fresh)}
      </div>
      <div className="row wrap">
        {board.operations?.includes("StopWork") && WORKING.includes(current) && (
          <StopAgent {...props} {...{ itemId, run, fresh }} />
        )}
        <RunButtons ask={ask} {...props} {...{ itemId, card, fresh, runId }} />
      </div>
      {card.path && (
        <span aria-hidden="true" className="progress">
          {card.path.parts.map((p) => (
            <i key={p.name} className={p.state === "now" ? "current" : p.state} />
          ))}
        </span>
      )}
    </div>
  );
}

const automated = { checks: "Checks", code_host: "Code host", run_slot: "Free place" };
function Wait({ row, card, props, ask }: { row: Row; ask: Ask; card: Card; props: Props }) {
  const { ticket, title, itemId } = row;
  const label =
    "kind" in row
      ? automated[row.kind]
      : "phase" in row
        ? ["awaiting_input", "awaiting_approval", "stopped"].includes(row.phase)
          ? phases.get(row.phase)
          : "Paused"
        : looks[card.state].word;
  return (
    <div className="wait">
      <a href={peek(itemId)} className="row wrap grow">
        <span className="pi">
          <Icon name="cube" />
        </span>
        <span className="key">{ticket}</span>
        <span className="grow">
          {title && <strong>{title}</strong>}
          <span className="sub">{card.says}</span>
        </span>
        <span className={`pill ${"kind" in row ? "teal" : "orange"}`}>
          <i />
          {label}
        </span>
      </a>
      <RunButtons ask={ask} {...props} {...{ itemId, card }} fresh={props.data.fresh} runId={runIdOf(row)} />
    </div>
  );
}

export default function Agents(props: Props) {
  const {
    data: { agents, runs, fresh, now },
    board,
    controller,
    state,
    covered,
    snapshot,
    name,
  } = props;
  useLayoutEffect(() => controller.dropReadOutcomes, [controller]);
  const [question, ask] = useState<Question>();
  const live = useActivity(props);
  const { rows: workers, stale } = agentsOf(runs, live);
  const stopping = runs.other.filter((run) => run.phase === "stopping" && run.taskState === "running");
  const { admission } = board;
  const policyKnown =
    fresh && !!snapshot.list && !isOld(snapshot, state.now) && !snapshot.awaitingList.includes(board.projectId);
  const results = Object.fromEntries(
    Object.entries(state.sent).filter(
      ([, p]) => p.action.kind === "stop" || p.action.kind === "cancel" || p.action.kind === "resume",
    ),
  );
  const groups = [
    ["Automated waits", "automated"],
    ["Waiting for someone", "waiting"],
    ["Held work", "held"],
  ] as const;
  const cards = useMemo(() => {
    const ids = new Set([...runs.running, ...runs.automated, ...runs.waiting, ...runs.held].map((row) => row.itemId));
    return new Map([...ids].map((id) => [id, itemOf(board, id, now, fresh).card]));
  }, [board, runs, now, fresh]);
  const current =
    question &&
    runs[question.list].some((row) => row.itemId === question.card.itemId && runIdOf(row) === question.runId)
      ? cards.get(question.card.itemId)
      : undefined;
  return (
    <div className="agents">
      {question && (
        <RunDialog
          {...{ controller, state, fresh, current }}
          card={question.card}
          asked={question.asked}
          close={() => ask(undefined)}
        />
      )}
      {!covered &&
        [...new Set(Object.values(results).map((p) => p.about))].map((itemId) => (
          <div key={itemId} className="outcome">
            <strong>{board.items.find((row) => row.status.itemId === itemId)?.ticket.key ?? itemId}</strong>
            <Results {...{ controller, itemId, fresh }} state={{ ...state, sent: results }} />
          </div>
        ))}
      <div className="section">
        <h2>{fresh ? "Running agents" : "Last reported agents"}</h2>
        <span className="count">{agents}</span>
        {stale.known > 0 && (
          <span className="pill orange">
            {stale.known}
            {stale.complete ? "" : "+"} silent
          </span>
        )}
        <span className="grow" />
        <time dateTime={board.asOf} className="small">
          {new Date(board.asOf).toLocaleTimeString("en-GB", { timeZone: "UTC" })} UTC
        </time>
      </div>
      {!runs.complete && fresh && (
        <Notice>The list may be incomplete. Some open tickets or assignments are unknown.</Notice>
      )}
      {!!workers.length && !board.operations?.includes("StopWork") && (
        <Notice>To stop an agent, use the terminal.</Notice>
      )}
      {stopping.map((run) => (
        <a className="link" key={run.runId} href={peek(run.itemId)}>
          Stopping · {run.ticket} · {run.runId}
        </a>
      ))}
      {workers.length ? (
        <div className="surface workers">
          {workers.map((run, index) => {
            const card = cards.get(run.itemId);
            return (
              card && (
                <Worker
                  key={run.runId}
                  ask={(asked) => ask({ asked, card, list: "running", runId: run.runId })}
                  silent={index < stale.known}
                  {...{ run, card, props }}
                  live={live.get(run.runId)}
                />
              )
            );
          })}
        </div>
      ) : stopping.length ? null : (
        <div className="surface idle">
          <span className="pi">
            <Icon name="agents" size={24} />
          </span>
          <strong>{runs.complete ? "No agents working" : "Whether agents are working is unknown."}</strong>
        </div>
      )}
      {groups.map(
        ([title, list]) =>
          runs[list].length > 0 && (
            <section key={title}>
              <div className="section">
                <h2>{title}</h2>
                <span className="count">{runs[list].length}</span>
              </div>
              <div className="surface rows">
                {runs[list].map((row) => {
                  const card = cards.get(row.itemId);
                  return (
                    card && (
                      <Wait
                        ask={(asked) => ask({ asked, card, list, runId: runIdOf(row) })}
                        key={"runId" in row ? row.runId : row.itemId}
                        {...{ row, card, props }}
                      />
                    )
                  );
                })}
              </div>
            </section>
          ),
      )}
      <div className="section">
        <h2>Capacity</h2>
      </div>
      <div className="surface pad row wrap capacity">
        <span className="pi">
          <Icon name="cube" />
        </span>
        <strong className="grow">{name}</strong>
        <span>{agents === "?" ? "Agent count unknown" : `${agents} running`}</span>
        <span>
          {fresh && admission
            ? `${admission.activeItemIds.length} / ${admission.maxOpen} tickets open`
            : "Open tickets and limit unknown"}
        </span>
        <span className="muted">{policyKnown ? starts(state.project?.state, admission) : "New starts unknown"}</span>
      </div>
    </div>
  );
}
