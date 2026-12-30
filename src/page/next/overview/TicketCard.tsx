import { type ReactNode, useId, useState } from "react";
import type { Visits } from "../../../reads.ts";
import type { BoardSnapshot } from "../../controller.ts";
import { hashOf } from "../../routes.ts";
import { segmentsOf } from "../../segments.ts";
import { type AgentWork, age, agentBadge, type Card, looks, waitingForAgent } from "../../view.ts";
import type { ListRoute } from "../navigation.ts";
import { AgentWorkStatus } from "../ticket/AgentWork.tsx";
import { Tooltip } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import type { Summary } from "./summary.ts";
import { visitText } from "./visits.ts";

export function Priority({ value }: { value: string }) {
  return <span className="small priority">{value === "none" ? "No priority" : value}</span>;
}

interface Props {
  base: ListRoute;
  project?: { name: string; url: string };
  data: Summary;
  state?: BoardSnapshot;
  list?: boolean;
  card?: Card | undefined;
  decision?: string;
  work?: AgentWork | undefined;
  /** Since when an open approval or question waits. The card says it instead of when the work started. */
  waitsSince?: string | undefined;
  ticket?: string;
  title?: string | undefined;
  badge?: string;
  priority?: string | undefined;
  children?: ReactNode;
}

export function TicketCard({
  base,
  project,
  data,
  state,
  list,
  card,
  decision,
  work = card?.agentWork,
  waitsSince,
  ticket,
  title,
  badge,
  priority,
  children,
}: Props) {
  const id = useId();
  // Keep the visits already seen in the peek for as long as this card stays mounted.
  const read = state?.itemId === card?.itemId ? state?.checkpoints : undefined;
  const [last, remember] = useState<Visits>();
  if (read?.state === "read" && last !== read.visits) remember(read.visits);
  const path = segmentsOf(
    card?.path,
    read?.state === "read" ? read : last ? { state: "read", visits: last, old: true } : undefined,
  );
  const stage = path?.parts.find((p) => p.current)?.part.name;
  const waiting = waitingForAgent(work);
  const delay = card?.state === "waiting" && !(work?.state === "idle" && work.retryAt) && card.next;
  const note = card?.saying ? `Agent · “${card.saying}”` : (card?.note ?? (!waiting && !delay && card?.says));
  const steps = path?.parts
    .map(({ part, word, visits }) => `${part.name} · ${word}${visitText(visits, path.read)}`)
    .join("\n");
  const label =
    badge === "Critical approval" || badge === "Approval (risk unknown)"
      ? badge
      : ((card && agentBadge(card)) ??
        badge ??
        (card && (stage && (card.state === "working" || card.state === "waiting") ? stage : looks[card.state].word)));
  const color =
    card?.state === "failed" || label === "Critical approval"
      ? "red"
      : waiting
        ? "orange"
        : card?.state === "taken_over"
          ? "blue"
          : card?.state === "delivered" || label === "Ready"
            ? "green"
            : card?.state !== "working" || work?.state === "unknown"
              ? "orange"
              : stage === "Review"
                ? "purple"
                : stage === "Write"
                  ? "blue"
                  : "teal";
  const key = (
    <>
      <span className="pi">
        <Icon name="cube" size={15} />
      </span>
      <span className="key">
        {project && `${project.name} · `}
        {ticket ?? card?.ticket}
      </span>
    </>
  );
  const name = <strong className="grow">{title || card?.title || "Title unknown"}</strong>;
  const pill = (
    <span className={`pill ${color}`} data-stage={badge || waiting ? undefined : stage}>
      <i />
      {label}
    </span>
  );
  const rank = priority && <Priority value={priority} />;
  const board = base.page === "board";
  const at = card && (card.state === "delivered" || list ? card.at : card.startedAt);
  const time = data.fresh && at && (
    <time className="small" dateTime={at}>
      {age(at, data.now)}
    </time>
  );
  const face = list ? (
    <>
      {key}
      {name}
      {rank}
      {pill}
      {time}
    </>
  ) : (
    <>
      <span className="row identity">
        {key}
        <span className="grow" />
        {pill}
      </span>
      {name}
      {!decision && note && card?.state !== "delivered" && <span className="checkpoint">{note}</span>}
      {card && (
        <span className="row meta wrap">
          {path?.again
            ? "Returned"
            : (card.pullRequest?.label ??
              (!board && work?.state === "working" && data.fresh && data.working.has(card.itemId) ? (
                <>
                  <Icon name="agents" size={15} />
                  {data.preparing.has(card.itemId) ? "Preparing" : looks[card.state].word}
                </>
              ) : null))}
          <span className="grow" />
          {time && (
            <span className="row">
              <Icon name="time" size={13} />
              {waitsSince ? (
                <>
                  Waits{" "}
                  <time className="small" dateTime={waitsSince}>
                    {age(waitsSince, data.now).replace(" ago", "").replace("just now", "under 1 min")}
                  </time>
                </>
              ) : (
                <>
                  {card.state !== "delivered" && "Started "}
                  {time}
                </>
              )}
            </span>
          )}
        </span>
      )}
      {path && (
        <span aria-hidden="true" className="progress">
          {path.parts.map(({ part, current, visits }) => (
            <i
              key={part.name}
              className={current && work?.state === "working" ? "current" : part.state}
              data-repeat={(visits?.length ?? 0) > 1 || undefined}
            />
          ))}
        </span>
      )}
      {card && (
        <Tooltip
          key={path ? "bar" : "no-bar"}
          id={id}
          text={[
            note,
            steps ?? "Path unknown",
            path?.again && "Returned for another pass.",
            path?.partial && "What follows is unknown.",
          ]
            .filter(Boolean)
            .join("\n")}
        />
      )}
    </>
  );
  const cls = `${list ? "ticketrow" : "card surface"}${waiting ? " noAgent" : ""}`;
  const contents = (
    <>
      {face}
      {decision && <span className="agentWork">{decision}</span>}
      {work && !(decision && work.state === "idle") && <AgentWorkStatus work={work} />}
      {delay && (
        <span className="agentWork">
          {work?.state !== "idle" && `${card.says} `}
          Next · {delay}
        </span>
      )}
      {project && children}
    </>
  );
  const link = card && (
    <a
      className={board ? "face" : project ? cls : "attempt"}
      href={(project?.url ?? "") + hashOf({ ...base, peek: { name: card.itemId, tab: 0 } })}
      aria-describedby={list ? undefined : id}
    >
      {contents}
    </a>
  );
  if (project) return link;
  return (
    <div className={cls}>
      {link || <div className="face">{contents}</div>}
      {children}
    </div>
  );
}
