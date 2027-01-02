import { lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import type { Board } from "../../../reads.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import { TrackerLink } from "../../parts.tsx";
import { trackerUrl } from "../../queue-rules.ts";
import { hashOf } from "../../routes.ts";
import { age, type Card, clock, looks, unknownTrackerState } from "../../view.ts";
import { trackerOf } from "../board/model.ts";
import { boardRoute, inboxRoute, type ListRoute, navigate } from "../navigation.ts";
import { Count, countReason } from "../ui/Count.tsx";
import { Dialog, Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import { COMING, firstNeeds, type Need, noDeliveries, type Summary } from "./summary.ts";
import { TicketCard } from "./TicketCard.tsx";

const RunControls = lazy(async () => ({ default: (await import("../ticket/Dock.tsx")).RunControls }));
const Results = lazy(async () => ({ default: (await import("../ui/Results.tsx")).Results }));
const Costs = lazy(() => import("./Costs.tsx"));
const WeekNumbers = lazy(async () => ({ default: (await import("./Costs.tsx")).WeekNumbers }));
const WeekGaps = lazy(async () => ({ default: (await import("./Costs.tsx")).WeekGaps }));
const CostNote = lazy(async () => ({ default: (await import("./Costs.tsx")).CostNote }));
const Manual = lazy(() => import("./Manual.tsx"));
function peek(base: ListRoute, name: string, request?: number) {
  return hashOf({
    ...base,
    peek: request
      ? { name, tab: 2, ...(request > 1 && { place: { request, file: "decide" as const } }) }
      : { name, tab: 0 },
  });
}

export function Section({ title, count, children }: { title: string; count?: string; children?: ReactNode }) {
  return (
    <div className="section">
      <h2>{title}</h2>
      {count && <Count value={count} />}
      <span className="grow" />
      {children}
    </div>
  );
}

export function AgentLink({ agents, href }: { agents: string; href: string }) {
  return (
    <div className="pulse">
      <a className="link" href={href} aria-description={countReason(agents)}>
        <Icon name="agents" />
        {agents === "?" ? (
          <span>
            Agent count <Count inline="link" value={agents} />
          </span>
        ) : agents === COMING ? (
          <Skeleton />
        ) : (
          `${agents} ${agents === "1" ? "agent" : "agents"}`
        )}
      </a>
    </div>
  );
}

type Entry = Need & { project?: { url: string; name: string } };
type Inbox = Pick<Summary, "now" | "asOf" | "fresh" | "total" | "incomplete" | "missingTasks"> & { needs: Entry[] };
function DecisionRow({
  need: n,
  controls,
  base,
  data,
  inspect,
}: {
  /** Only the page of the project itself can report its steps. */
  inspect: ((id: string) => void) | undefined;
  need: Entry;
  controls: ReactNode;
  base: ListRoute;
  data: Inbox;
}) {
  const shield = n.kind === "Critical approval" || n.kind === "Approval (risk unknown)";
  const question = n.kind === "Question";
  const color = shield ? "red" : question ? "blue" : "orange";
  const body = (
    <>
      <span className={`tile ${color}`}>
        <Icon
          name={shield ? "shield" : question ? "question" : n.kind === "Approval" ? "approve" : "pause"}
          size={19}
        />
      </span>
      <span className="grow">
        <span className="row">
          {n.project && <span className="purple">{n.project.name}</span>}
          <strong>{controls && n.item ? <a href={peek(base, n.item)}>{n.title}</a> : n.title}</strong>
          {n.ticket && n.ticket !== n.title && <span className="key">{n.ticket}</span>}
        </span>
        <span className="sub">
          <b className={color}>{n.kind}</b>
          {n.reason && (
            <>
              <span>·</span>
              {n.reason}
            </>
          )}
        </span>
      </span>
      {n.at && (
        <time dateTime={n.at} className={data.now - Date.parse(n.at) >= 3600000 ? "orange small" : "muted small"}>
          {age(n.at, data.now)}
        </time>
      )}
    </>
  );
  if (controls)
    return (
      <div className="need">
        {body}
        <div className="stack">{controls}</div>
      </div>
    );
  const step = n.step;
  if (step && inspect)
    return (
      <button type="button" className="need" onClick={() => inspect(step)}>
        {body}
        <span className="button">
          Read step
          <Icon name="right" size={13} />
        </span>
      </button>
    );
  return n.item || n.project ? (
    <a
      className="need"
      href={
        (n.project?.url ?? "") + (n.item ? peek(n.project ? inboxRoute : base, n.item, n.request) : hashOf(inboxRoute))
      }
    >
      {body}
      <span className="button">
        {!n.item ? "Open inbox" : n.request ? "Review diff" : n.kind === "Direction" ? "Read brief" : "Open ticket"}
        <Icon name="right" size={13} />
      </span>
    </a>
  ) : (
    <div className="need">{body}</div>
  );
}

export function Decisions({
  data,
  base,
  inbox,
  controls,
  inspect,
  children,
}: {
  data: Inbox;
  base: ListRoute;
  inbox: boolean;
  controls?: (card: Card) => ReactNode;
  inspect?: (id: string) => void;
  children?: ReactNode;
}) {
  const { needs, total, missingTasks } = data;
  const scope = base.choices.all === "1" ? { all: "1" } : {};
  const kind = base.choices.kind ?? "";
  const oldest = base.choices.oldest === "1";
  function filter(kind: string, byAge = oldest) {
    navigate(hashOf({ ...inboxRoute, choices: { ...scope, ...(kind && { kind }), ...(byAge && { oldest: "1" }) } }));
  }
  const kinds = Map.groupBy(needs, (n) => n.kind);
  if (kind && !kinds.has(kind)) kinds.set(kind, []);
  const showFilters = needs.length > 5 || needs.some((n) => n.at && data.now - Date.parse(n.at) >= 3600000);
  const { first, more } = firstNeeds(needs);
  const shown = inbox ? (kinds.get(kind) ?? needs) : first;
  return (
    <>
      <Section title="Needs you" count={inbox && missingTasks.length ? `${shown.length} shown` : total}>
        {inbox ? (
          shown.some((n) => n.item || n.step || n.project) && (
            <span className="muted small">J K move · Enter inspect</span>
          )
        ) : (
          <a className="link" href={hashOf({ ...inboxRoute, choices: scope })}>
            {more ? `View ${total === "?" ? "at least " : ""}${more} more` : "View inbox"}
            <Icon name="arrow" size={14} />
          </a>
        )}
      </Section>
      {children}
      {missingTasks.length > 0 && <Notice>Tasks may be missing for {missingTasks.join(", ")}.</Notice>}
      {data.incomplete && (
        <Notice>Incomplete information about {data.incomplete}. More decisions may be waiting.</Notice>
      )}
      {inbox && (showFilters || kind || oldest) && (
        <div className="row wrap tools">
          <select aria-label="Decision type" value={kind} onChange={(e) => filter(e.target.value)}>
            <option value="">All decisions</option>
            {Array.from(kinds, ([k, rows]) => (
              <option key={k} value={k}>
                {k} · {rows.length}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => filter(kind, !oldest)}>
            {oldest ? "Critical first" : "Oldest first"}
          </button>
        </div>
      )}
      {shown.length ? (
        <div className="surface rows">
          {shown.map((n) => (
            <DecisionRow
              key={JSON.stringify([n.project?.url, n.id])}
              data={data}
              base={base}
              need={n}
              controls={n.card && controls?.(n.card)}
              inspect={inspect}
            />
          ))}
        </div>
      ) : kind ? (
        <p>{total === "?" ? "No matches in the answers available." : "No matching decisions."}</p>
      ) : total === COMING ? (
        <Skeleton shape="rows" />
      ) : total === "0" && !data.fresh ? (
        <p className="emptyDecisions">Nothing needed you at {clock(data.asOf)}.</p>
      ) : total === "0" ? (
        <p className="green emptyDecisions">✓ All caught up</p>
      ) : (
        missingTasks.length === 0 && <p>Whether you’re needed is unknown.</p>
      )}
    </>
  );
}

export function runControls(card: Card, state: BoardSnapshot, controller: BoardController, fresh: boolean) {
  if (!card.resume && !card.cancel) return null;
  return (
    <Suspense
      fallback={
        <div className="row wrap">
          {card.resume && (
            <button type="button" className="primary" disabled>
              Resume
            </button>
          )}
          {card.cancel && (
            <button type="button" className="red" disabled>
              Cancel run
            </button>
          )}
        </div>
      }
    >
      <RunControls {...{ controller, state, fresh, card }} itemId={card.itemId} />
    </Suspense>
  );
}

export function RunResults({
  board,
  state,
  controller,
  fresh,
}: {
  board: Board;
  state: BoardSnapshot;
  controller: BoardController;
  fresh: boolean;
}) {
  if (state.itemId) return null;
  const results = Object.fromEntries(
    Object.entries(state.sent).filter(([, p]) => p.action.kind === "resume" || p.action.kind === "cancel"),
  );
  return [...new Set(Object.values(results).map((p) => p.about))].map((itemId) => (
    <Suspense key={itemId} fallback={<Skeleton shape="rows" />}>
      <strong>{board.items.find((row) => row.status.itemId === itemId)?.ticket.key ?? itemId}</strong>
      <Results {...{ controller, itemId, fresh }} state={{ ...state, sent: results }} />
    </Suspense>
  ));
}

export function Overview({
  board,
  controller,
  data,
  base,
  inbox,
  state,
}: {
  board: Board;
  controller: BoardController;
  state: BoardSnapshot;
  data: Summary;
  base: ListRoute;
  inbox: boolean;
}) {
  const [selected, inspect] = useState<string>();
  const { work, unknown, today, agents, deliveries, fresh } = data;
  const controls = (card: Card) => runControls(card, state, controller, fresh);
  const tracker = trackerOf(board, state.queue);
  function attempts(cards: readonly Card[], list = false) {
    return (
      <div className={list ? "surface rows" : "cards"}>
        {cards.map((card) => {
          const url = trackerUrl(tracker, card.ticket);
          return (
            <TicketCard key={card.itemId} {...{ state, card, base, data, list }}>
              {card.state === "delivered" && (
                <span className="cost">
                  <Suspense fallback={<Skeleton />}>
                    <Costs state={state} itemId={card.itemId} />
                  </Suspense>
                </span>
              )}
              {url ? (
                <TrackerLink url={url} />
              ) : (
                // The tracker answers after the board, and not for each ticket. The link's place stays either way.
                <span className="link pending" aria-hidden="true">
                  Tracker ↗
                </span>
              )}
            </TicketCard>
          );
        })}
      </div>
    );
  }
  useEffect(() => {
    if (inbox) return;
    controller.setNumbersOpen(true);
    return () => controller.setNumbersOpen(false);
  }, [controller, inbox]);
  return (
    <>
      <Decisions {...{ data, base, inbox, inspect, controls }}>
        <RunResults {...{ board, state, controller, fresh }} />
        {!state.itemId &&
          Object.values(state.sent).map(
            (p) =>
              p.action.kind === "report" &&
              p.about.startsWith("step ") &&
              p.about !== `step ${selected}` && (
                <Suspense key={p.commandId} fallback={<Skeleton shape="rows" />}>
                  <Results {...{ controller, state, fresh }} itemId={p.about} />
                </Suspense>
              ),
          )}
        {!state.itemId && selected && (
          <Dialog title="Manual step" close={() => inspect(undefined)}>
            <Suspense fallback={<Skeleton shape="panel" />}>
              <Manual {...{ controller, state, board, selected, fresh }} />
            </Suspense>
          </Dialog>
        )}
        {inbox && !board.operations?.includes("ListHumanSteps") && (
          <Notice>Check and report manual steps in the terminal.</Notice>
        )}
      </Decisions>
      {!inbox && (
        <>
          <AgentLink agents={agents} href="#agents" />
          <Section title="In progress" count={data.active}>
            <a className="link" href={hashOf(boardRoute)}>
              Open board <Icon name="arrow" size={14} />
            </a>
          </Section>
          {work.length ? attempts(work) : <p>{data.active === "0" ? "No active runs" : "Active work is unknown."}</p>}
          {unknown.length > 0 && (
            <>
              <Section title="State unknown" count={String(unknown.length)} />
              {attempts(unknown)}
            </>
          )}
          <div className="surface week">
            <a className="row wrap" href="#analytics?range=7&interval=day">
              <strong>7 days</strong>
              <span className="grow" />
              <span className="purple">
                Analytics <Icon name="arrow" size={14} />
              </span>
              <span className="cost">
                <Suspense fallback={<Skeleton />}>
                  <WeekNumbers state={state} />
                </Suspense>
              </span>
            </a>
            <Suspense>
              <WeekGaps state={state} />
            </Suspense>
          </div>
          {data.failed.length > 0 && (
            <>
              <Section title="Failed today" />
              {attempts(data.failed, true)}
            </>
          )}
          {data.takenOver.length > 0 && (
            <>
              <Section title={looks.taken_over.word} />
              <Notice>{unknownTrackerState}</Notice>
              {attempts(data.takenOver)}
            </>
          )}
          <Section title="Delivered today" count={deliveries} />
          {today.length ? attempts(today, true) : <p>{noDeliveries(data.deliveriesComplete)}</p>}
          <Suspense>
            <CostNote state={state} itemIds={today.map((card) => card.itemId)} />
          </Suspense>
        </>
      )}
    </>
  );
}
