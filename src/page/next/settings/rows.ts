import { KEY } from "../../project-settings-history.ts";

/** What gave the cards their size on the last visit, so that their outline takes the same room. */
export interface Rows {
  readonly models: number;
  readonly teams: number;
  /** One when open tickets added their link to the footers. */
  readonly open: number;
  /** Height of what stands above the first model, such as the models in use while others wait. */
  readonly above: number;
  /** Zero when the factory gave no models to add. */
  readonly add: number;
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

const MOST = [32, 20, 1, 1000, 1];

export function lastRows(): Rows {
  const rows = stored()[place()];
  const known =
    Array.isArray(rows) &&
    MOST.every((most, index) => typeof rows[index] === "number" && rows[index] >= 0 && rows[index] <= most);
  const [models, teams, open, above, add] = known ? rows : [2, 1, 0, 0, 1];
  return { models, teams, open, above, add };
}

export function rememberRows({ models, teams, open, above, add }: Rows) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...stored(), [place()]: [models, teams, open, above, add] }));
  } catch {
    // The next visit then starts with the usual outline.
  }
}
