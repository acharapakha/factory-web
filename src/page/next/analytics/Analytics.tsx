import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import { attemptCost, counted, endWord, numbersAreOld } from "../../numbers.ts";
import { dateOf } from "../../periods.ts";
import { hashOf } from "../../routes.ts";
import { clock } from "../../view.ts";
import { LoadingPage } from "../Loading.tsx";
import { type ListRoute, navigate } from "../navigation.ts";
import { Dialog, Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Distribution, History, type Inspect } from "./Charts.tsx";
import { type Figure, intervals, periodLabel, type Report, ranges, report, selection, tokenCount } from "./model.ts";
import { duration } from "./time.ts";
import "./analytics.css";

type Options = NonNullable<ReturnType<typeof selection>>;
const address = (choices: ListRoute["choices"]) => hashOf({ kind: "page", page: "analytics", choices });

function Controls({ options, now }: { options: Options; now: number }) {
  const { choices, current, steps, step } = options;
  const [custom, show] = useState(false);
  const [invalid, warn] = useState(false);
  function change(choice: ListRoute["choices"]) {
    const value = selection(choice, now);
    warn(!value);
    if (value) {
      show(false);
      navigate(address(value.choices));
    }
  }
  return (
    <div className="row wrap">
      <select
        aria-label="Range"
        value={choices.range}
        onChange={(e) => {
          const range = e.target.value;
          if (range === "custom") show(true);
          else change({ range });
        }}
      >
        {Object.entries(ranges).map(([v, name]) => (
          <option key={v} value={v}>
            {name}
          </option>
        ))}
      </select>
      {choices.range === "custom" && (
        <button type="button" onClick={() => show(true)}>
          Edit dates
        </button>
      )}
      <select aria-label="Interval" value={step} onChange={(e) => change({ ...choices, interval: e.target.value })}>
        {steps.map((s) => (
          <option key={s} value={s}>
            {intervals[s]}
          </option>
        ))}
      </select>
      {custom && (
        <Dialog
          title="Custom dates"
          close={() => {
            show(false);
            warn(false);
          }}
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              change({ range: "custom", from: String(data.get("from")), to: String(data.get("to")) });
            }}
          >
            <p>Include both dates, up to 90 days.</p>
            <label>
              From <input type="date" name="from" required defaultValue={dateOf(current.from)} />
            </label>
            <label>
              To <input type="date" name="to" required defaultValue={dateOf(current.until - 1)} />
            </label>
            {invalid && <Notice>Choose dates in order, at most 90 days apart including both days.</Notice>}
            <button className="primary" type="submit">
              Apply dates
            </button>
          </form>
        </Dialog>
      )}
    </div>
  );
}

function Evidence({
  figure,
  data,
  page,
  close,
  old,
}: {
  figure: Figure;
  data: Report;
  page: ListRoute;
  close: () => void;
  old: boolean;
}) {
  const { rows, label, value } = figure;
  return (
    <Dialog title={`${figure.id.startsWith("previous-") ? "Previous · " : ""}${label} · ${value}`} close={close}>
      {old && <Notice>These attempts are from an old answer.</Notice>}
      <p>{rows.length ? counted(rows.length, "attempt") : "Nothing ended in this group."}</p>
      {rows.map(({ attempt: a, at, end }) => {
        const usage = data.usage.get(a.itemId);
        const cost = usage && attemptCost(usage.cost);
        const elapsed = at - Date.parse(a.startedAt);
        return (
          <a className="row evidence" key={a.itemId} href={hashOf({ ...page, peek: { name: a.itemId, tab: 0 } })}>
            <span className="grow">
              <strong>{a.ticket}</strong> {a.title}
              <span className="sub">
                {endWord(end)} · {clock(new Date(at).toISOString())}
                {elapsed >= 0 && ` · ${duration(elapsed)}`}
              </span>
              {a.endReason && <span className="sub">{a.endReason}</span>}
              <span className="sub">
                {usage?.tokens != null ? `${tokenCount(BigInt(usage.tokens), !!usage.gaps)} tokens` : "Tokens unknown"}{" "}
                · {cost ? `Est. ${cost}` : "Price unknown"}
              </span>
            </span>
            <Icon name="right" />
          </a>
        );
      })}
    </Dialog>
  );
}

function Answers({ data, inspect }: { data: Report; inspect: Inspect }) {
  const { values, previous, trend } = data;
  function figure(key: keyof typeof values) {
    const f = values[key];
    const prior = previous?.[key];
    if (!f) return null;
    return (
      <div className="measure">
        <button type="button" className="plain" onClick={() => inspect(f)}>
          <span className="small">{f.label}</span>
          <strong className={key === "failed" && f.rows.length ? "red" : ""}>{f.value}</strong>
        </button>
        {prior && (
          <button
            type="button"
            className="plain small"
            aria-label={`Previous ${prior.label} · ${prior.value}`}
            onClick={() => inspect(prior)}
          >
            vs {prior.value}
          </button>
        )}
      </div>
    );
  }
  return (
    <>
      {(values.median || values.longest) && (
        <div className="row wrap lead">
          {figure("median")}
          {trend && (
            <button type="button" className={`plain ${data.tone}`} onClick={() => inspect(trend)}>
              {trend.value}
            </button>
          )}
          {figure("p90")}
          {figure("longest")}
        </div>
      )}
      <div className="totals">
        {figure("delivered")}
        {figure("tickets")}
        {figure("failed")}
        {figure("cancelled")}
        {!!values.taken_over.rows.length && figure("taken_over")}
        {figure("tokens")}
        {figure("cost")}
      </div>
    </>
  );
}

export default function Analytics({
  controller,
  state: { numbers, now },
  page,
  fresh,
}: {
  controller: BoardController;
  fresh: boolean;
  state: BoardSnapshot;
  page: ListRoute;
}) {
  useEffect(() => {
    controller.setNumbersOpen(true);
    return () => controller.setNumbersOpen(false);
  }, [controller]);
  const origin = useRef<HTMLElement | null>(null);
  const drill = page.choices.drill;
  useLayoutEffect(() => {
    if (!drill && origin.current?.isConnected) {
      origin.current.focus({ preventScroll: true });
      origin.current = null;
    }
  }, [drill]);
  const answer = numbers.state === "read" ? numbers.numbers : undefined;
  const at = Date.parse(answer?.asOf ?? "");
  const old = numbersAreOld(numbers, now);
  // While the whole factory is away, the last answer stands as it was.
  const options = useMemo(() => selection(page.choices, at), [page.choices, at]);
  const data = useMemo(() => options && answer && report(answer, options, old && fresh), [answer, options, old, fresh]);
  if (!answer)
    return numbers.state === "unreadable" ? (
      <Notice>Can’t read analytics. Retrying in 30 seconds.</Notice>
    ) : (
      <LoadingPage page={page} />
    );
  if (!options || !data)
    return (
      <Notice>
        Check the dates.{" "}
        <a className="button" href="#analytics?range=7&interval=day">
          Last 7 days
        </a>
      </Notice>
    );
  const { choices, current, previous, rolling } = options;
  const { stats, columns, failures, buckets, rows } = data;
  const { coverage } = stats;
  const figure = drill && data.drills.get(drill);
  const inspect: Inspect = (f) => {
    if (document.activeElement instanceof HTMLElement) origin.current = document.activeElement;
    navigate(address({ ...choices, drill: f.id }));
    history.replaceState({ analytics: true }, "");
  };
  const close = () => (history.state?.analytics ? history.back() : navigate(address(choices), true));
  return (
    <div className="analytics stack">
      {old && !fresh && <p className="small">As of {clock(new Date(at).toISOString())}</p>}
      {old && fresh && (
        <Notice>
          Analytics out of date. Last answer {clock(new Date(at).toISOString())}. Retrying every 30 seconds.
        </Notice>
      )}
      <section className="surface pad stack">
        <div className="row wrap">
          <div className="grow period">
            <strong>{periodLabel(current, rolling)}</strong>
            {data.previous && <p className="small">vs {periodLabel(previous, rolling)}</p>}
          </div>
          <Controls options={options} now={at} />
        </div>
        {rows.length ? <Answers data={data} inspect={inspect} /> : <h2>Nothing ended in this period.</h2>}
        <div className="small">
          {coverage.older && <p>Older starts weren’t read. Some endings may be missing.</p>}
          {!!coverage.undated && <p>Some attempts ended without a time and are excluded.</p>}
          {!!coverage.unknown && <p>Some states are unknown. Those attempts are excluded.</p>}
          {!!stats.untimed && <p>Some deliveries have no usable start time and are excluded from timings.</p>}
          {!!rows.length && (
            <>
              {!stats.deliveries.length && <p>No deliveries in this period.</p>}
              {!answer.spend ? (
                <p>Usage and prices unavailable.</p>
              ) : (
                <>
                  <p>Finished attempts · List prices on {answer.spend.priceListDate}.</p>
                  {!!answer.spend.omitted && <p>The spending report left out some tickets or starts.</p>}
                  {data.partial && (
                    <p>
                      {data.values.tokens
                        ? "Token reports are incomplete. Only reported tokens are counted."
                        : "No tokens were reported."}
                    </p>
                  )}
                  {data.missingPrices && (
                    <p>
                      {data.values.cost
                        ? "Some prices are missing. Only priced runs count toward the estimate."
                        : "Prices are missing for all finished attempts."}
                    </p>
                  )}
                </>
              )}
            </>
          )}
        </div>
        {!!rows.length && <History key={address(choices)} columns={columns} inspect={inspect} />}
      </section>
      <div className="analysisPair">
        {!!stats.timed.length && <Distribution buckets={buckets} inspect={inspect} />}
        {!!failures.length && (
          <section className="surface pad stack">
            <h2>Why attempts failed</h2>
            <div>
              {failures.map((f) => (
                <button type="button" key={f.id} className="plain failure" onClick={() => inspect(f)}>
                  <span className="grow">{f.label}</span>
                  <b className="red">{f.value}</b>
                  <Icon name="right" />
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
      {!page.peek && figure && <Evidence {...{ figure, data, page, close, old }} />}
      {!page.peek && drill && !figure && (
        <Dialog title="Group unavailable" close={close}>
          Choose a number from the latest answer.
        </Dialog>
      )}
    </div>
  );
}
