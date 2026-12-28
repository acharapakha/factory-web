import { lazy, type ReactNode, Suspense, useState } from "react";
import type { Board } from "../../../reads.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import { weekOf } from "../../delivery.ts";
import { hashOf } from "../../routes.ts";
import { age, type Card } from "../../view.ts";
import { duration } from "../analytics/time.ts";
import { boardRoute, inboxRoute, type ListRoute, navigate } from "../navigation.ts";
import { Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import type { Need, Summary } from "./summary.ts";
import { TicketCard } from "./TicketCard.tsx";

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
      {count && <span className="count">{count}</span>}
      <span className="grow" />
      {children}
    </div>
  );
}

type Entry = Need & { project?: { url: string; name: string } };
type Inbox = Pick<Summary, "now" | "fresh" | "total" | "incomplete"> & { needs: Entry[] };
function DecisionRow({
  need: n,
  base,
  data,
  inspect,
}: {
  /** Only the page of the project itself can report its steps. */
  inspect: ((id: string) => void) | undefined;
  need: Entry;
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
          <strong>{n.title}</strong>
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
      {data.fresh && n.at && (
        <time dateTime={n.at} className={data.now - Date.parse(n.at) >= 3600000 ? "orange small" : "muted small"}>
          {age(n.at, data.now)}
        </time>
      )}
    </>
  );
  const step = n.step;
  if (step && inspect)
    return (
      <button type="button" className="need" onClick={() => inspect(step)}>
        {body}
        <span className="button">
          Inspect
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
        {!n.item ? "Open inbox" : shield || n.kind === "Approval" ? "Review diff" : "Inspect"}
        <Icon name="right" size={13} />
      </span>
    </a>
  ) : (
    <div className="need">{body}</div>
  );
}

function Attempts({ cards, base, data }: { cards: readonly Card[]; base: ListRoute; data: Summary }) {
  return (
    <div className="surface rows">
      {cards.map((c) => (
        <TicketCard key={c.itemId} card={c} base={base} data={data} list />
      ))}
    </div>
  );
}

export function Decisions({
  data,
  base,
  inbox,
  inspect,
  children,
}: {
  data: Inbox;
  base: ListRoute;
  inbox: boolean;
  inspect?: (id: string) => void;
  children?: ReactNode;
}) {
  const { needs, total } = data;
  const scope = base.choices.all === "1" ? { all: "1" } : {};
  const partial = total === "?" || total.endsWith("+");
  const kind = base.choices.kind ?? "";
  const oldest = base.choices.oldest === "1";
  function filter(kind: string, byAge = oldest) {
    navigate(hashOf({ ...inboxRoute, choices: { ...scope, ...(kind && { kind }), ...(byAge && { oldest: "1" }) } }));
  }
  const kinds = [...new Set(needs.map((n) => n.kind))];
  const showFilters = needs.length > 5 || needs.some((n) => n.at && data.now - Date.parse(n.at) >= 3600000);
  const shown = inbox ? needs.filter((n) => !kind || n.kind === kind) : needs.slice(0, 3);
  return (
    <>
      <Section title="Needs you" count={total}>
        {inbox ? (
          shown.some((n) => n.item || n.step || n.project) && (
            <span className="muted small">J K move · Enter inspect</span>
          )
        ) : (
          <a className="link" href={hashOf({ ...inboxRoute, choices: scope })}>
            {needs.length > 3 && total !== "?" ? `View all ${total}` : "View inbox"}
            <Icon name="arrow" size={14} />
          </a>
        )}
      </Section>
      {children}
      {data.incomplete && (
        <Notice>Incomplete information about {data.incomplete}. More decisions may be waiting.</Notice>
      )}
      {inbox && (showFilters || kind || oldest) && (
        <div className="row wrap tools">
          <select aria-label="Decision type" value={kind} onChange={(e) => filter(e.target.value)}>
            <option value="">All decisions</option>
            {kind && !kinds.includes(kind) && (
              <option value={kind}>
                {kind} · {partial ? "?" : "0"}
              </option>
            )}
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k} · {needs.filter((n) => n.kind === k).length}
                {partial && "+"}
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
              inspect={inspect}
            />
          ))}
        </div>
      ) : kind ? (
        <p>{partial ? "No matches in the answers available." : "No matching decisions."}</p>
      ) : total === "0" ? (
        <p className="green">✓ All caught up</p>
      ) : (
        <p>Whether you’re needed is unknown.</p>
      )}
    </>
  );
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
  const { work, unknown, today, agents, deliveries } = data;
  const week = !inbox && data.fresh && state.connection.state === "shown" && weekOf(state.connection.board);
  return (
    <>
      <Decisions {...{ data, base, inbox, inspect }}>
        {!state.itemId && (selected || Object.values(state.sent).some((p) => p.action.kind === "report")) && (
          <Suspense fallback={<p role="status">Opening manual step…</p>}>
            <Manual {...{ controller, state, board, selected }} fresh={data.fresh} close={() => inspect(undefined)} />
          </Suspense>
        )}
        {inbox && !board.operations?.includes("ListHumanSteps") && (
          <Notice>Check and report manual steps in the terminal.</Notice>
        )}
      </Decisions>
      {!inbox && (
        <>
          <div className="pulse">
            <a className="link" href="#agents">
              <Icon name="agents" />
              {agents === "?" ? "Agent count unknown" : `${agents} ${agents === "1" ? "agent" : "agents"}`}
            </a>
          </div>
          <Section title="In progress" count={data.active}>
            <a className="link" href={hashOf(boardRoute)}>
              Open board <Icon name="arrow" size={14} />
            </a>
          </Section>
          {work.length ? (
            <div className="cards">
              {work.map((c) => (
                <TicketCard state={state} card={c} base={base} data={data} key={c.itemId} />
              ))}
            </div>
          ) : (
            <p>{data.active === "0" ? "No active runs" : "Active work is unknown."}</p>
          )}
          {unknown.length > 0 && (
            <>
              <Section title="State unknown" count={String(unknown.length)} />
              <div className="cards">
                {unknown.map((c) => (
                  <TicketCard state={state} card={c} base={base} data={data} key={c.itemId} />
                ))}
              </div>
            </>
          )}
          {week && (
            <a className="row wrap surface week" href="#analytics?range=7&interval=day">
              <strong>7 days · UTC</strong>
              <span>{week.count} delivered</span>
              {week.medianMs !== undefined && <span>Median {duration(week.medianMs)}</span>}
              {(week.partial || unknown.length > 0) && <span className="orange">Partial</span>}
              <span className="grow" />
              <span className="purple">
                Analytics <Icon name="arrow" size={14} />
              </span>
            </a>
          )}
          {data.failed.length > 0 && (
            <>
              <Section title="Failed today" />
              <Attempts cards={data.failed} base={base} data={data} />
            </>
          )}
          <Section title="Delivered today" count={deliveries} />
          {today.length ? (
            <Attempts cards={today} base={base} data={data} />
          ) : (
            <p>{deliveries === "0" ? "Nothing delivered yet." : "Today’s deliveries are unknown."}</p>
          )}
        </>
      )}
    </>
  );
}
