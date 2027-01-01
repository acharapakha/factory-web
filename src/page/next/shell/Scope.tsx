import { projectLook } from "@acharapakha/factory-client/words";
import { useId, useState } from "react";
import type { ProjectList, ProjectRow } from "../../../projects.ts";
import { canOpen } from "../../project-words.ts";
import { hashOf, type Page } from "../../routes.ts";
import { boardRoute } from "../navigation.ts";
import { Icon } from "../ui/Icon.tsx";

export function options(list: ProjectList | undefined, page: Page, previous?: ProjectRow) {
  const hash = ["inbox", "agents", "board", "analytics"].includes(page) ? `#${page}` : "";
  const listed = list?.state === "listed" ? list.rows : !list && previous ? [previous] : [];
  const rows =
    list?.state === "older"
      ? list.projectIds.map((id) => ({ id, name: id }))
      : listed.flatMap((entry) => {
          const row = previous && entry.projectId === previous.projectId && entry.changeOf ? previous : entry;
          return row.projectId && canOpen(row)
            ? [{ id: row.projectId, name: row.name + (row.state === "ready" ? "" : ` · ${projectLook(row.state)}`) }]
            : [];
        });
  return rows.map(({ id, name }) => {
    const path = `/?project=${encodeURIComponent(id)}`;
    return {
      id,
      name,
      board: `${path}${hashOf(boardRoute)}`,
      href: `${path}${hash}`,
    };
  });
}
export type Options = ReturnType<typeof options>;

export function Scope({
  choices,
  current,
  name,
  page,
  all,
}: {
  choices: Options;
  current: string;
  name: string;
  page: Page;
  all: boolean;
}) {
  if (all) {
    current = "*";
    name = "All projects";
  }
  if ((all || choices.length > 1) && ["overview", "inbox", "agents"].includes(page)) {
    choices = [{ id: "*", name: "All projects", href: `#${page}?all=1`, board: "" }, ...choices];
  }
  const id = useId();
  const [query, filter] = useState("");
  const matches = choices.filter((p) => p.name.toLowerCase().includes(query.toLowerCase()));
  if (!choices.some((p) => p.id !== current)) return <span className="muted single">{name}</span>;
  return (
    <span className="pick">
      <button type="button" popoverTarget={id} aria-label={`Project · ${name}`} title={name} onClick={() => filter("")}>
        <span className="truncate">{name}</span>
        <Icon name="down" size={13} />
      </button>
      <span id={id} popover="auto" className="choices">
        {choices.length > 7 && (
          <input
            aria-label="Find project"
            placeholder="Find project…"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        )}
        {matches.map((p) => (
          <a
            key={p.id}
            href={p.href}
            aria-current={current === p.id ? "true" : undefined}
            className={current === p.id ? "selected" : ""}
          >
            {p.name}
            {current === p.id && <Icon name="check" size={14} />}
          </a>
        ))}
        {!matches.length && <span role="status">No matching projects</span>}
      </span>
    </span>
  );
}
