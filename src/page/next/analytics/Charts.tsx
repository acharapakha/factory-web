import { useState } from "react";
import { ENDS } from "../../numbers.ts";
import type { Figure, Report } from "./model.ts";

export type Inspect = (figure: Figure) => void;
const outcomes = ["Delivered", "Failed", "Cancelled"];

function move(e: React.KeyboardEvent<HTMLButtonElement>) {
  const buttons = [...(e.currentTarget.parentElement?.querySelectorAll("button") ?? [])];
  const i = buttons.indexOf(e.currentTarget);
  const target = new Map([
    ["ArrowLeft", i - 1],
    ["ArrowUp", i - 1],
    ["ArrowRight", i + 1],
    ["ArrowDown", i + 1],
    ["Home", 0],
    ["End", buttons.length - 1],
  ]).get(e.key);
  if (target === undefined) return;
  e.preventDefault();
  buttons[(target + buttons.length) % buttons.length]?.focus();
}

function Table({
  name,
  headers,
  rows,
  inspect,
}: {
  name: string;
  headers: string[];
  rows: { label: string; cells: Figure[] }[];
  inspect: Inspect;
}) {
  return (
    <details>
      <summary>View data table</summary>
      <table aria-label={name}>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, cells }) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {cells.map((f) => (
                <td key={f.id}>
                  <button
                    className="plain"
                    type="button"
                    onClick={() => inspect(f)}
                    aria-label={`${f.label} · ${f.value}`}
                  >
                    {f.value}
                  </button>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

export function History({ columns, inspect }: { columns: Report["columns"]; inspect: Inspect }) {
  const [index, select] = useState(columns.length - 1);
  const active = columns[index] ?? columns.at(-1);
  const max = Math.max(1, ...columns.map((c) => c.rows.length));
  return (
    <section className="stack">
      <div className="row wrap">
        <h2 className="grow">Finished work</h2>
        <span className="small">← → Move · Enter for all outcomes</span>
      </div>
      <section className="historyViewport" dir="rtl" aria-label="Finished attempts by interval in UTC">
        <div className="bars" dir="ltr" style={{ minWidth: columns.length * 44 }}>
          {columns.map((c, i) => (
            <button
              type="button"
              key={c.id}
              aria-label={`${c.value} ${c.tick}${c.tick === c.label ? "" : ` · ${c.label}`} UTC · ${c.groups.map((g, j) => `${g.value} ${ENDS[j]}`).join(", ")}`}
              className="plain"
              tabIndex={active === c ? 0 : -1}
              onFocus={() => select(i)}
              onPointerEnter={() => select(i)}
              onKeyDown={move}
              aria-description="Enter for all attempts. Tab to inspect one outcome."
              onClick={(e) => {
                const id = e.target instanceof HTMLElement && e.target.dataset.group;
                inspect(c.groups.find((g) => g.id === id) ?? c);
              }}
            >
              <span className="plot">
                <b>{c.value}</b>
                {c.groups.toReversed().map((g) => (
                  <span
                    key={g.id}
                    data-group={g.id}
                    title={`${g.label} · ${g.value}`}
                    style={{ height: `${(100 * g.rows.length) / max}%` }}
                  />
                ))}
              </span>
              <span className="tick">{c.tick}</span>
            </button>
          ))}
        </div>
      </section>
      {active && (
        <div className="row wrap legend">
          <strong>{active.label} UTC</strong>
          {active.groups.map((f, i) => (
            <button
              key={f.id}
              type="button"
              className="plain"
              aria-label={`${f.label} UTC · ${f.value}`}
              onClick={() => inspect(f)}
            >
              <i />
              {outcomes[i]} <b>{f.value}</b>
            </button>
          ))}
        </div>
      )}
      <Table
        name="Finished work"
        headers={["UTC", ...outcomes, "Total"]}
        rows={columns.map((c) => ({ label: c.label, cells: [...c.groups, c] }))}
        inspect={inspect}
      />
    </section>
  );
}

export function Distribution({ buckets, inspect }: { buckets: Figure[]; inspect: Inspect }) {
  const [index, select] = useState(0);
  const total = buckets.reduce((n, f) => n + f.rows.length, 0);
  const name = "Time to delivery";
  return (
    <section className="surface pad stack">
      <h2>{name}</h2>
      <p className="small">
        From start to delivery, including waits. The median is the middle time, averaging the middle two for an even
        count. {total >= 5 && "The 90th percentile marks the start of the slowest tenth."}
      </p>
      <section aria-label="Delivery time distribution" className="distribution">
        {buckets.map((f, i) => (
          <button
            type="button"
            className="plain"
            key={f.id}
            tabIndex={index === i ? 0 : -1}
            onFocus={() => select(i)}
            onKeyDown={move}
            onClick={() => inspect(f)}
          >
            {f.label}
            <span>
              <i style={{ width: `${(f.rows.length * 100) / total}%` }} />
            </span>
            <b>{f.value}</b>
          </button>
        ))}
      </section>
      <Table
        name={name}
        headers={["Duration", "Deliveries"]}
        rows={buckets.map((f) => ({ label: f.label, cells: [f] }))}
        inspect={inspect}
      />
    </section>
  );
}
