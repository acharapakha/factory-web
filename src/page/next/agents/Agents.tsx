import { useId, useLayoutEffect, useMemo, useState } from "react";
import type { Board } from "../../../reads.ts";
import { type AgentRow, agentsOf, withLiveSignals } from "../../agents.ts";
import { sayingOf } from "../../checkpoints.ts";
import { type BoardController, type BoardSnapshot, type Live, RUN_OVER } from "../../controller.ts";
import { lasted } from "../../live.ts";
import { stageName } from "../../path.ts";
import type { ProjectsSnapshot } from "../../projects-store.ts";
import { hashOf } from "../../routes.ts";
import { withoutSaid } from "../../run-state.ts";
import { type AutomatedWait, type HeldItem, type RunRow, WORKING } from "../../runs.ts";
import { isLate } from "../../silence.ts";
import { type Card, capacity, clock, itemOf } from "../../view.ts";
import { count, type Summary } from "../overview/summary.ts";
import { starts } from "../settings/facts.ts";
import { type RunAction, RunButtons, RunDialog } from "../ticket/Dock.tsx";
import { StopAgent } from "../ticket/Stop.tsx";
import { Count } from "../ui/Count.tsx";
import { Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Results } from "../ui/Results.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import { activityList, activityText, asRead } from "./activity.ts";
import { phaseName } from "./phase.ts";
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

function seedActivity(activity: Map<string, Live>, controller: BoardController, runs: Props["data"]["runs"]) {
  let added = false;
  for (const { runId } of runs.running) {
    if (activity.has(runId)) continue;
    const saved = controller.kept?.({ kind: "activity", runId })?.value;
    if (saved?.runId === runId) {
      activity.set(runId, { state: "read", activity: withoutSaid(saved), old: true });
      added = true;
    }
  }
  return added;
}

function useActivity({ controller, data: { runs, fresh }, covered }: Props) {
  const [activity] = useState(() => new Map<string, Live>());
  const [answers, publish] = useState<ReadonlyMap<string, Live>>(() => {
    seedActivity(activity, controller, runs);
    return new Map(activity);
  });
  // When the whole factory is away, the page has to know it at once.
  const follow = useMemo(
    () => activityList(controller.readActivity, publish, undefined, controller.refresh, activity),
    [controller, activity],
  );
  useLayoutEffect(() => {
    if (seedActivity(activity, controller, runs)) publish(new Map(activity));
    const ids = runs.running.map((run) => run.runId);
    function update() {
      follow(ids, covered || document.hidden || !fresh);
    }
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, [activity, controller, runs, fresh, covered, follow]);
  useLayoutEffect(() => () => follow([...activity.keys()], true), [follow, activity]);
  return useMemo(() => (fresh ? answers : asRead(answers)), [answers, fresh]);
}

function peek(name: string, running = false) {
  return hashOf({ kind: "page", page: "agents", choices: {}, peek: { name, tab: running ? 1 : 0 } });
}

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
  const activity = "role" in signal ? signal : undefined;
  const current = activity?.state === "read" ? activity.phase : run.phase;
  const over = RUN_OVER.includes(current);
  const measured =
    activity?.state === "read" && !over && activity.ageMs !== undefined ? lasted(activity.ageMs) : undefined;
  const phase = phaseName(current);
  const role = activity?.role;
  const part = stage && stageName(stage);
  const step = !over && sayingOf(board, runId);
  const { word, tone } = card.presentation;
  return (
    <div className={card.agentWork?.state === "quiet" && tone === "orange" ? "worker silent" : "worker"}>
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
        <p>
          <span className={`pill ${tone}`}>
            <i />
            {word}
          </span>
        </p>
        {activity?.turn != null && <p>Turn {activity.turn}</p>}
        {silent ? (
          <span className="muted">Signal overdue{measured && ` · ${measured} since signal`}</span>
        ) : measured ? (
          <span className="green">Signal {measured} ago</span>
        ) : activity?.state === "read" && !over && activity.turn !== null && activity.freshness !== "finished" ? (
          <p>Signal time unknown</p>
        ) : null}
      </div>
      <div
        id={`${info}-activity`}
        className={
          live?.state === "unreadable" ? "snippet unavailable" : signal.state === "old" ? "snippet old" : "snippet"
        }
      >
        {(() => {
          const text = activityText(live);
          return text ? (
            <>
              <span>{text}</span>
              {signal.state === "old" && <p className="small">As of {clock(signal.asOf)}</p>}
            </>
          ) : (
            <Skeleton />
          );
        })()}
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

function Wait({ row, card, props, ask }: { row: Row; ask: Ask; card: Card; props: Props }) {
  const { ticket, title, itemId } = row;
  const { word, tone } = card.presentation;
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
        <span className={`pill ${tone}`}>
          <i />
          {word}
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
  const silent = count(stale.known, !stale.complete);
  const stopping = runs.other.filter((run) => run.phase === "stopping" && run.taskState === "running");
  const { admission } = board;
  const policyKnown = !!snapshot.list && !snapshot.awaitingList.includes(board.projectId);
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
    const synced = fresh ? withLiveSignals(board, live) : board;
    const ids = new Set([...runs.running, ...runs.automated, ...runs.waiting, ...runs.held].map((row) => row.itemId));
    return new Map([...ids].map((id) => [id, itemOf(synced, id, now).card]));
  }, [board, fresh, live, runs, now]);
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
        <Count value={agents} />
        {stale.known > 0 && (
          <span className="pill grey">
            Overdue signals · <Count inline="text" value={silent} />
          </span>
        )}
        <span className="grow" />
        <time dateTime={board.asOf} className="small">
          {new Date(board.asOf).toLocaleTimeString("en-GB")}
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
                <Count value={list === "automated" ? count(runs.automated.length, !runs.complete) : props.data[list]} />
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
        <span>
          Running · <Count inline="text" value={agents} />
        </span>
        <span>
          {admission ? (
            capacity(admission)
          ) : (
            <>
              Open tickets and limit <Count inline="text" value="?" />
            </>
          )}
        </span>
        <span className="muted">
          {policyKnown ? (
            starts(state.project?.state, admission)
          ) : snapshot.list || isLate(snapshot.silentSince, state.now) ? (
            "New starts unknown"
          ) : (
            <Skeleton />
          )}
        </span>
      </div>
    </div>
  );
}
