import { type ReactNode, useId } from "react";
import { wordOf } from "../../path.ts";
import { hashOf } from "../../routes.ts";
import { age, type Card, looks } from "../../view.ts";
import { inboxRoute, type ListRoute, navigate } from "../navigation.ts";
import { Notice, Tooltip } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import type { Need, Summary } from "./summary.ts";

function peek(base: ListRoute, name: string, request?: number) {
  return hashOf({
    ...base,
    peek: request
      ? { name, tab: 2, ...(request > 1 && { place: { request, file: "decide" as const } }) }
      : { name, tab: 0 },
  });
}

function Section({ title, count, children }: { title: string; count?: string; children?: ReactNode }) {
  return (
    <div className="section">
      <h2>{title}</h2>
      {count && <span className="count">{count}</span>}
      <span className="grow" />
      {children}
    </div>
  );
}

function DecisionRow({ need: n, base, data }: { need: Need; base: ListRoute; data: Summary }) {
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
          <strong>{n.title}</strong>
          {n.ticket && n.ticket !== n.title && <span className="key">{n.ticket}</span>}
        </span>
        <span className="sub">
          <b className={color}>{n.kind}</b>
          <span>·</span>
          {n.reason}
        </span>
      </span>
      {data.fresh && n.at && (
        <time dateTime={n.at} className={data.now - Date.parse(n.at) >= 3600000 ? "orange small" : "muted small"}>
          {age(n.at, data.now)}
        </time>
      )}
    </>
  );
  return n.item ? (
    <a className="need" href={peek(base, n.item, n.request)}>
      {body}
      <span className="button">
        {shield || n.kind === "Approval" ? "Review diff" : "Inspect"}
        <Icon name="right" size={13} />
      </span>
    </a>
  ) : (
    <div className="need">{body}</div>
  );
}

function TicketCard({ card: c, base, data }: { card: Card; base: ListRoute; data: Summary }) {
  const id = useId();
  const path = c.path;
  const stage = path?.parts.find((p) => p.state === "now")?.name;
  const steps = path?.parts.map((p) => `${p.name} · ${wordOf(p.state, path.fresh)}`).join("\n");
  const color =
    c.state === "unknown" || c.state === "waiting"
      ? "orange"
      : stage === "Review"
        ? "purple"
        : stage === "Write"
          ? "blue"
          : "teal";
  const note = c.saying ? `Agent · “${c.saying}”` : (c.note ?? c.says);
  const agent = data.fresh && data.working.has(c.itemId);
  return (
    <a className="card surface" href={peek(base, c.itemId)} aria-describedby={id}>
      <span className="row">
        <span className="pi">
          <Icon name="cube" size={15} />
        </span>
        <span className="key">{c.ticket}</span>
        <span className="grow" />
        <span className={`pill ${color}`} data-stage={c.state === "unknown" ? undefined : stage}>
          <i />
          {c.state !== "unknown" && stage ? stage : looks[c.state].word}
        </span>
      </span>
      <strong>{c.title || "Title unknown"}</strong>
      <span className="checkpoint">{note}</span>
      <span className="row meta">
        {path?.again
          ? "Returned"
          : (c.pullRequest?.label ??
            (agent ? (
              <>
                <Icon name="agents" size={15} />
                {data.preparing.has(c.itemId) ? "Preparing" : looks[c.state].word}
              </>
            ) : null))}
        <span className="grow" />
        {data.fresh && (
          <>
            <Icon name="time" size={13} />
            Started {age(c.startedAt, data.now)}
          </>
        )}
      </span>
      {path && (
        <span aria-hidden="true" className="progress">
          {path.parts.map((p) => (
            <i key={p.name} className={p.state === "now" ? "current" : p.state} />
          ))}
        </span>
      )}
      <Tooltip
        id={id}
        text={[note, steps ?? "Path unknown", path?.partial && "What follows is unknown."].filter(Boolean).join("\n")}
      />
    </a>
  );
}

function Attempts({ cards, base, data }: { cards: readonly Card[]; base: ListRoute; data: Summary }) {
  return (
    <div className="surface rows">
      {cards.map((c) => (
        <a key={c.itemId} className="ticketrow" href={peek(base, c.itemId)}>
          <span className="pi">
            <Icon name="cube" size={15} />
          </span>
          <span className="key">{c.ticket}</span>
          <strong className="grow">{c.title || "Title unknown"}</strong>
          <span className={c.state === "failed" ? "pill red" : "pill green"}>
            <i />
            {c.state === "failed" ? "Failed" : "Delivered"}
          </span>
          {data.fresh && c.at && (
            <time className="small" dateTime={c.at}>
              {age(c.at, data.now)}
            </time>
          )}
        </a>
      ))}
    </div>
  );
}

export function Overview({ data, base, inbox }: { data: Summary; base: ListRoute; inbox: boolean }) {
  const { needs, total, work, unknown, today, agents, deliveries } = data;
  const kind = base.choices.kind ?? "";
  const oldest = base.choices.oldest === "1";
  function filter(kind: string, byAge = oldest) {
    navigate(hashOf({ ...inboxRoute, choices: { ...(kind && { kind }), ...(byAge && { oldest: "1" }) } }));
  }
  const kinds = [...new Set(needs.map((n) => n.kind))];
  const showFilters = needs.length > 5 || needs.some((n) => n.at && data.now - Date.parse(n.at) >= 3600000);
  const shown = inbox ? needs.filter((n) => !kind || n.kind === kind) : needs.slice(0, 3);
  return (
    <>
      <Section title="Needs you" count={total}>
        {inbox ? (
          shown.some((n) => n.item) && <span className="muted small">J K move · Enter inspect</span>
        ) : (
          <a className="link" href={hashOf(inboxRoute)}>
            {needs.length > 3 && total !== "?" ? `View all ${total}` : "View inbox"}
            <Icon name="arrow" size={14} />
          </a>
        )}
      </Section>
      {data.incomplete && (
        <Notice>Incomplete information about {data.incomplete}. More decisions may be waiting.</Notice>
      )}
      {inbox && (showFilters || kind || oldest) && (
        <div className="row wrap tools">
          <select aria-label="Decision type" value={kind} onChange={(e) => filter(e.target.value)}>
            <option value="">All decisions</option>
            {kind && !kinds.includes(kind) && <option value={kind}>{kind} · 0</option>}
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k} · {needs.filter((n) => n.kind === k).length}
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
            <DecisionRow key={n.id} data={data} base={base} need={n} />
          ))}
        </div>
      ) : kind ? (
        <p>No matching decisions.</p>
      ) : total === "0" ? (
        <p className="green">✓ All caught up</p>
      ) : (
        <p>Whether you’re needed is unknown.</p>
      )}
      {!inbox && (
        <>
          <div className="pulse">
            <a className="link" href="#agents">
              <Icon name="agents" />
              {agents === "?" ? "Agent count unknown" : `${agents} ${agents === "1" ? "agent" : "agents"}`}
            </a>
          </div>
          <Section title="In progress" count={data.active} />
          {work.length ? (
            <div className="cards">
              {work.map((c) => (
                <TicketCard card={c} base={base} data={data} key={c.itemId} />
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
                  <TicketCard card={c} base={base} data={data} key={c.itemId} />
                ))}
              </div>
            </>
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
