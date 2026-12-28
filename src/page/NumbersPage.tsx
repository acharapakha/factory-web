// The numbers of the project: how much is delivered, how often without a return, how long it takes, what it costs and
// why attempts fail.

import { span as took } from "@acharapakha/factory-client/words";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { proportional, Table } from "@astryxdesign/core/Table";
import { type ReactNode, useEffect, useState } from "react";
import type { Board } from "../reads.ts";
import type { Counted } from "./controller.ts";
import {
  type Column,
  counted as count,
  ENDS,
  type Figures,
  figuresOf,
  numbersAreOld,
  SPANS,
  type Span,
  usd,
} from "./numbers.ts";
import { itemLink } from "./parts.tsx";
import { clock } from "./view.ts";
import "./numbers.css";

const WORDS = { delivered: "Delivered", failed: "Failed", cancelled: "Cancelled" } as const;

type Cells = Record<string, string | number>;
/** Every chart has its numbers as text, too. The first column names the row. */
function Values({ name, rows }: { readonly name: string; readonly rows: readonly Cells[] }) {
  const [first] = rows;
  if (!first) return null;
  return (
    <details className="values">
      <summary>{name} as a table</summary>
      <Table
        aria-label={name}
        data={[...rows]}
        columns={Object.keys(first).map((key, index) => ({
          key,
          header: key,
          width: proportional(index === 0 ? 0.7 : 1, { minWidth: index === 0 ? 64 : 100 }),
          align: index === 0 ? ("start" as const) : ("end" as const),
        }))}
        density="compact"
        verticalAlign="top"
      />
    </details>
  );
}

interface TileProps {
  readonly name: string;
  readonly value: string;
  readonly children: ReactNode;
}
const Tile = ({ name, value, children }: TileProps) => (
  <li className="tile">
    <h2>{name}</h2>
    <p className="figure">{value}</p>
    <p className="basis">{children}</p>
  </li>
);

/** The longest bar leaves room for the amount that stands at its end. */
const barWidth = (part: number) => ({ width: `calc((100% - 11em) * ${part})` });

const Legend = ({ entries }: { readonly entries: readonly (readonly [string, string])[] }) => (
  <ul className="legend">
    {entries.map(([mark, word]) => (
      <li key={mark}>
        <span className="swatch" data-mark={mark} aria-hidden="true" />
        {word}
      </li>
    ))}
  </ul>
);

const said = ({ label, total, ...ends }: Column, unit: string) =>
  `${unit === "week" ? "Week from " : ""}${label}${
    total === 0
      ? ": nothing ended"
      : `, ${total} ended: ${ENDS.flatMap((end) => (ends[end] > 0 ? [`${ends[end]} ${WORDS[end].toLowerCase()}`] : [])).join(", ")}`
  }`;

/** One column for each day or week. Pointing at one, or going to it with the keyboard, says its numbers below. */
function Ended({ figures, span }: { readonly figures: Figures; readonly span: Span }) {
  const { columns } = figures;
  const { unit } = SPANS[span];
  const [chosen, setChosen] = useState<number>();
  const highest = Math.max(1, ...columns.map(({ total }) => total));
  const column = chosen === undefined ? undefined : columns[chosen];
  return (
    <section>
      <h2>What ended, per {unit}</h2>
      <p className="quiet">
        {count(figures.attempts, "attempt")} of {count(figures.tickets, "ticket")}, {figures.period}. A ticket that is
        started again is one more attempt.
      </p>
      <Legend entries={ENDS.map((end) => [end, WORDS[end]])} />
      <div className="columns">
        {columns.map((each, index) => (
          <button
            key={each.label}
            type="button"
            className="column"
            aria-label={said(each, unit)}
            data-chosen={index === chosen || undefined}
            onPointerEnter={() => setChosen(index)}
            onFocus={() => setChosen(index)}
            onClick={() => setChosen(index)}
          >
            <span className="stack">
              {each.total > 0 && <span className="cap">{each.total}</span>}
              {ENDS.toReversed().map(
                (end) =>
                  each[end] > 0 && (
                    <span key={end} data-mark={end} style={{ height: `${(each[end] / highest) * 100}%` }} />
                  ),
              )}
            </span>
          </button>
        ))}
      </div>
      <p className="ticks" aria-hidden="true">
        <span>{columns.at(0)?.label}</span>
        <span>{columns.at(-1)?.label}</span>
      </p>
      <p className="readout">{column ? said(column, unit) : `Tap or point at a ${unit} to see its numbers.`}</p>
      <Values
        name={`What ended, per ${unit}`}
        rows={columns.map(({ label, delivered, failed, cancelled }) => ({
          [unit === "week" ? "Week from" : "Day"]: label,
          Delivered: delivered,
          Failed: failed,
          Cancelled: cancelled,
        }))}
      />
    </section>
  );
}

function Returns({ figures: { changes, period } }: { readonly figures: Figures }) {
  const { straight, returned, unknown } = changes;
  const all = straight + returned + unknown;
  const parts = [
    ["straight", "Never sent back", straight],
    ["returned", "Sent back at least once", returned],
    ["unknown", "Can’t be told", unknown],
  ] as const;
  return (
    <section>
      <h2>Delivered without a return</h2>
      <p className="quiet">
        {count(all, "delivered change")}, {period}. A change is sent back when you want another version or its checks
        fail. Research has no such return and isn’t counted.
      </p>
      {all > 0 && (
        <>
          <Legend entries={parts.flatMap(([mark, word, n]) => (n > 0 ? [[mark, `${word}: ${n}`] as const] : []))} />
          <div className="split" aria-hidden="true">
            {parts.map(([mark, , n]) => n > 0 && <span key={mark} data-mark={mark} style={{ flexGrow: n }} />)}
          </div>
          <Values
            name="Delivered without a return"
            rows={parts.map(([, word, n]) => ({
              Change: word,
              Count: n,
              "Share of all": `${Math.round((n / all) * 100)}%`,
            }))}
          />
        </>
      )}
    </section>
  );
}

const SHOWN = 12;
const More = () => <p className="quiet">These are the {SHOWN} that were started last. The table has all of them.</p>;

/** The ticket of a bar. It is a link only when the board can open its item. */
function TicketName({
  itemId,
  ticket,
  title,
  onBoard,
}: {
  readonly itemId: string;
  readonly ticket: string;
  readonly title: string | undefined;
  readonly onBoard: ReadonlySet<string>;
}) {
  const name = (
    <>
      <code>{ticket}</code> {title}
    </>
  );
  return onBoard.has(itemId) ? <a href={itemLink(itemId)}>{name}</a> : <p>{name}</p>;
}

function Durations({
  figures: { durations, period },
  onBoard,
}: {
  readonly figures: Figures;
  readonly onBoard: ReadonlySet<string>;
}) {
  const { delivered, median } = durations;
  const highest = Math.max(1, ...delivered.map(({ minutes }) => minutes));
  return (
    <section>
      <h2>How long a delivered ticket took</h2>
      <p className="quiet">
        {count(delivered.length, "delivered attempt")}, {period}. From the start of the attempt to its end, with the
        time that it waited for you, for checks or for a place.
      </p>
      {median !== undefined && <p>The middle one took {took(median)}.</p>}
      {delivered.length > 0 && (
        <>
          <ul className="bars">
            {delivered.slice(0, SHOWN).map(({ itemId, ticket, title, minutes }) => (
              <li key={itemId}>
                <TicketName itemId={itemId} ticket={ticket} title={title} onBoard={onBoard} />
                <div className="bar">
                  <span data-mark="delivered" style={barWidth(minutes / highest)} />
                  <span className="amount">{took(minutes)}</span>
                </div>
              </li>
            ))}
          </ul>
          {delivered.length > SHOWN && <More />}
          <Values
            name="Time to delivery"
            rows={delivered.map(({ ticket, minutes }) => ({ Ticket: ticket, Took: took(minutes) }))}
          />
        </>
      )}
    </section>
  );
}

function Costs({
  figures: { costs, ends, period },
  onBoard,
}: {
  readonly figures: Figures;
  readonly onBoard: ReadonlySet<string>;
}) {
  if (!costs)
    return (
      <section>
        <h2>What a delivered ticket costs</h2>
        <p className="problem">The costs can’t be read at the moment.</p>
      </section>
    );
  const { tickets, unpriced, lost, lostPriced, priceListDate } = costs;
  const highest = Math.max(1, ...tickets.map(({ total }) => total.cents));
  const ended = ends.failed + ends.cancelled;
  return (
    <section>
      <h2>What a delivered ticket costs</h2>
      <p className="quiet">
        {count(tickets.length, "delivered ticket")} with a price, {period}. All attempts of a ticket count, also those
        before the period. US dollars, an estimate at list prices of {priceListDate}, not a bill. “At least” means that
        some runs have no price.
      </p>
      {unpriced > 0 && <p>{count(unpriced, "more delivered ticket")} without any price.</p>}
      {tickets.length > 0 && (
        <>
          <Legend
            entries={[
              ["delivered", "The attempt that delivered"],
              ["others", "Its other attempts"],
            ]}
          />
          <ul className="bars">
            {tickets.slice(0, SHOWN).map(({ itemId, ticket, title, delivering, others, total }) => (
              <li key={itemId}>
                <TicketName itemId={itemId} ticket={ticket} title={title} onBoard={onBoard} />
                <div className="bar">
                  {delivering && delivering.cents > 0 && (
                    <span data-mark="delivered" style={barWidth(delivering.cents / highest)} />
                  )}
                  {others && others.cents > 0 && <span data-mark="others" style={barWidth(others.cents / highest)} />}
                  <span className="amount">est. {usd(total)}</span>
                </div>
              </li>
            ))}
          </ul>
          {tickets.length > SHOWN && <More />}
          <Values
            name="Estimated cost"
            rows={tickets.map(({ ticket, tries, delivering, others, total }) => ({
              Ticket: ticket,
              Attempts: tries,
              Delivery: delivering ? usd(delivering) : "no price",
              Others: others ? usd(others) : tries > 1 ? "no price" : "none",
              "Together, est.": usd(total),
            }))}
          />
        </>
      )}
      {ended > 0 && (
        <p>
          {count(ended, "attempt")} ended without a delivery in this period.{" "}
          {lost
            ? `Estimated cost at list prices: ${usd(lost)}, from ${lostPriced} of them with a price.`
            : "None of them has a price."}
        </p>
      )}
    </section>
  );
}

function Reasons({ figures: { reasons, ends, period } }: { readonly figures: Figures }) {
  const highest = Math.max(1, ...reasons.map(({ count }) => count));
  return (
    <section>
      <h2>Why attempts failed</h2>
      <p className="quiet">
        {count(ends.failed, "failed attempt")}, {period}. The most frequent reason first.
      </p>
      {reasons.length > 0 && (
        <>
          <ul className="bars">
            {reasons.map(({ code, text, count }) => (
              <li key={code}>
                <p>{text}</p>
                <div className="bar">
                  <span data-mark="failed" style={barWidth(count / highest)} />
                  <span className="amount">{count}</span>
                </div>
              </li>
            ))}
          </ul>
          <Values
            name="Why attempts failed"
            rows={reasons.map(({ code, text, count }) => ({ Reason: code === "" ? text : code, Attempts: count }))}
          />
        </>
      )}
    </section>
  );
}

function Tiles({ figures: { ends, attempts, changes, costs } }: { readonly figures: Figures }) {
  const told = changes.straight + changes.returned;
  return (
    <ul className="tiles">
      <Tile name="Delivered" value={String(ends.delivered)}>
        of {count(attempts, "attempt")} that ended
      </Tile>
      <Tile name="Without a return" value={told === 0 ? "–" : `${Math.round((changes.straight / told) * 100)}%`}>
        {told === 0
          ? "No delivered change to tell it from"
          : `${changes.straight} of ${told} delivered changes${changes.unknown > 0 ? `. ${changes.unknown} more can’t be told` : ""}`}
      </Tile>
      <Tile name="Cost of a delivered ticket" value={costs?.median ? usd(costs.median) : "–"}>
        {costs?.median
          ? `Estimate at list prices. The middle one of ${count(costs.tickets.length, "ticket")}`
          : "No price is known"}
      </Tile>
      <Tile name="Failed" value={String(ends.failed)}>
        of {count(attempts, "attempt")} that ended
      </Tile>
    </ul>
  );
}

interface Seen {
  /** The items that the board can open. It holds fewer than are counted here. */
  readonly onBoard: ReadonlySet<string>;
  readonly now: number;
}
function Read({ counted, onBoard, now }: Seen & { readonly counted: Extract<Counted, { state: "read" }> }) {
  const [span, setSpan] = useState<Span>("days");
  const { numbers } = counted;
  const old = numbersAreOld(counted, now);
  const figures = figuresOf(numbers, span, now);
  return (
    <>
      <div className="numbersHead">
        <SegmentedControl
          label="Period"
          size="sm"
          value={span}
          onChange={(value) => setSpan(value === "weeks" ? "weeks" : "days")}
        >
          {Object.entries(SPANS).map(([id, { label }]) => (
            <SegmentedControlItem key={id} value={id} label={label} />
          ))}
        </SegmentedControl>
        <p className={old ? "problem" : "quiet"}>
          {figures.period}. {old && "Out of date. "}Counted at{" "}
          <time dateTime={numbers.asOf}>{clock(numbers.asOf)}</time>
        </p>
      </div>
      {figures.partial && (
        <p className="problem">
          Only the {numbers.attempts.length} attempts that were started last are counted, so older ones are missing
          here.
        </p>
      )}
      {figures.undated > 0 && (
        <p className="problem">
          {count(figures.undated, "attempt")} ended at an unknown time. No number here counts{" "}
          {figures.undated === 1 ? "it" : "them"}.
        </p>
      )}
      {figures.attempts === 0 ? (
        <p>Nothing ended in this period.</p>
      ) : (
        <>
          <Tiles figures={figures} />
          <Ended key={span} figures={figures} span={span} />
          <Returns figures={figures} />
          <Durations figures={figures} onBoard={onBoard} />
          <Costs figures={figures} onBoard={onBoard} />
          <Reasons figures={figures} />
        </>
      )}
    </>
  );
}

export function NumbersPage({
  counted,
  board,
  now,
}: {
  readonly counted: Counted;
  readonly board: Board;
  readonly now: number;
}) {
  const onBoard = new Set(board.items.map(({ status }) => status.itemId));
  useEffect(() => {
    document.title = "Numbers · Factory board";
  }, []);
  return (
    <>
      <a href="#/">Back to the board</a>
      <h1>Numbers</h1>
      {counted.state === "read" ? (
        <Read counted={counted} onBoard={onBoard} now={now} />
      ) : counted.state === "unreadable" ? (
        <p className="problem">The numbers can’t be read at the moment. The page asks again in 30 seconds.</p>
      ) : (
        <p role="status">Reading all attempts…</p>
      )}
    </>
  );
}
