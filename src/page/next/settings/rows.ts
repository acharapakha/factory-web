import { KEY } from "../../project-settings-history.ts";

/** What gave the cards their size on the last visit, so that their outline takes the same room. */
export interface Rows {
  readonly models: number;
  readonly teams: number;
  /** One when open tickets added their link to the footers. */
  readonly open: number;
  /** Height of the line with the models in use while others wait. */
  readonly inUse: number;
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

const MOST = [32, 20, 1, 1000];

export function lastRows(): Rows {
  const rows = stored()[place()];
  const known =
    Array.isArray(rows) &&
    MOST.every((most, index) => typeof rows[index] === "number" && rows[index] >= 0 && rows[index] <= most);
  const [models, teams, open, inUse] = known ? rows : [2, 1, 0, 0];
  return { models, teams, open, inUse };
}

export function rememberRows({ models, teams, open, inUse }: Rows) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...stored(), [place()]: [models, teams, open, inUse] }));
  } catch {
    // The next visit then starts with the usual outline.
  }
}
