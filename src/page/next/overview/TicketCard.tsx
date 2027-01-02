import { type ReactNode, useId, useState } from "react";
import type { Visits } from "../../../reads.ts";
import type { BoardSnapshot } from "../../controller.ts";
import { hashOf } from "../../routes.ts";
import { segmentsOf } from "../../segments.ts";
import {
  type AgentWork,
  age,
  type Card,
  ENDED,
  isPaused,
  retryText,
  type StatusPresentation,
  waitingForAgent,
} from "../../view.ts";
import type { ListRoute } from "../navigation.ts";
import { AgentWorkStatus, UNKNOWN_WORK } from "../ticket/AgentWork.tsx";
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
  badge?: StatusPresentation;
  priority?: string | undefined;
  href?: string | undefined;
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
  href,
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
  // Once a ticket has ended, only its page tells of an earlier return.
  const again = path?.again && !(card && ENDED.includes(card.state));
  const stage = path?.parts.find((part) => part.current)?.part.name;
  const waiting = waitingForAgent(work);
  // The factory goes on by itself, so one line is enough. The ticket and the tooltip hold the rest.
  const retry = work?.state === "idle" && work.retryAt && retryText(work.retryAt);
  // With task records left out, only a wait that the factory names is certain. That one has a next line.
  const unknownWait = work?.state === "unknown" && card?.state === "waiting" && card.next;
  const wait =
    card && ["waiting", "working"].includes(card.state) && !isPaused(card) && (work?.state === "idle" || unknownWait)
      ? [retry, card.says].filter(Boolean).join(" ")
      : undefined;
  const delay = !wait && !retry && card?.state === "waiting" && card.next;
  const note = card?.saying ? `Agent · “${card.saying}”` : (card?.note ?? (!waiting && !wait && !delay && card?.says));
  const steps = path?.parts
    .map(({ part, word, visits }) => `${part.name} · ${word}${visitText(visits, path.read)}`)
    .join("\n");
  const presentation = card?.presentation ?? badge;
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
  const name = <strong className="grow">{title || card?.title || ticket || card?.ticket}</strong>;
  const pill = presentation && (
    <span className={`pill ${presentation.tone}`}>
      <i />
      {presentation.word}
    </span>
  );
  const rank = priority && <Priority value={priority} />;
  const board = base.page === "board";
  const at = card && (card.state === "delivered" || list ? card.at : card.startedAt);
  const time = at && (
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
          {again
            ? "Returned"
            : (card.pullRequest?.label ??
              (!board && work?.state === "working" && data.working.has(card.itemId) ? (
                <>
                  <Icon name="agents" size={15} />
                  {data.preparing.has(card.itemId) ? "Preparing" : stage}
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
            wait,
            unknownWait && UNKNOWN_WORK,
            wait && card.next && card.next !== retry && `Next · ${card.next}`,
            steps ?? "Path unknown",
            again && "Returned for another pass.",
            path?.partial && "What follows is unknown.",
          ]
            .filter(Boolean)
            .join("\n")}
        />
      )}
    </>
  );
  const cls = list ? "ticketrow" : "card surface";
  const contents = (
    <>
      {face}
      {list && card?.state === "taken_over" && <span className="agentWork muted">{card.says}</span>}
      {decision && <span className="agentWork">{decision}</span>}
      {wait && !decision && <span className="agentWork wait">{wait}</span>}
      {work && !wait && !(decision && work.state === "idle") && <AgentWorkStatus work={work} />}
      {delay && (
        <span className="agentWork">
          {work?.state !== "idle" && `${card.says} `}
          Next · {delay}
        </span>
      )}
      {project && children}
    </>
  );
  const destination = card ? (project?.url ?? "") + hashOf({ ...base, peek: { name: card.itemId, tab: 0 } }) : href;
  const link = destination && (
    <a
      className={board ? "face" : project ? cls : "attempt"}
      href={destination}
      aria-describedby={!card || list ? undefined : id}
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
