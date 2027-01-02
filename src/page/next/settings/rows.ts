import { KEY } from "../../project-settings-history.ts";

/** How many lines the cards had on the last visit, so that their outline takes the same room. */
export interface Rows {
  readonly models: number;
  readonly teams: number;
}

// The address names the project before the first answer does.
const place = () => new URLSearchParams(location.search).get("project") ?? "";

function stored(): Record<string, unknown> {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return rows && typeof rows === "object" && !Array.isArray(rows) ? { ...rows } : {};
  } catch {
    // Without storage every visit is like the first one.
    return {};
  }
}

const count = (value: unknown, most: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= most;

export function lastRows(): Rows {
  const rows = stored()[place()];
  return Array.isArray(rows) && count(rows[0], 32) && count(rows[1], 20)
    ? { models: rows[0], teams: rows[1] }
    : { models: 2, teams: 1 };
}

export function rememberRows({ models, teams }: Rows) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...stored(), [place()]: [models, teams] }));
  } catch {
    // The next visit then starts with the usual outline.
  }
}
