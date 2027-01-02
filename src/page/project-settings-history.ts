import type { ProjectRow } from "../projects.ts";

export const refusedChanges = (rows: readonly ProjectRow[], projectId: string | undefined) =>
  rows.filter(
    (row) => !row.projectId && row.state === "refused" && row.changeOf !== undefined && row.changeOf === projectId,
  );

/** In the tab: refusals seen before a save. In the browser: how many rows the cards had. */
export const KEY = "board-settings-history";
let history: Record<string, unknown> | undefined;

function remembered() {
  if (history) return history;
  history = {};
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "{}");
    if (stored && typeof stored === "object" && !Array.isArray(stored)) history = { ...stored };
  } catch {
    // When storage is unavailable, the current page can still remember the save.
  }
  return history;
}

// Remember which refusals were seen before this confirmed save even if the factory reports no times.
export function rememberSettingsSave(projectId: string, requestIds: readonly string[]) {
  history = { ...remembered(), [projectId]: requestIds };
  try {
    sessionStorage.setItem(KEY, JSON.stringify(history));
  } catch {
    // The in-memory copy still applies until the next reload.
  }
}

export function beforeSettingsSave(projectId: string, requestId: string | undefined) {
  const ids = remembered()[projectId];
  return requestId !== undefined && Array.isArray(ids) && ids.includes(requestId);
}

export function forgetSettingsSaves() {
  history = {};
  try {
    sessionStorage.removeItem(KEY);
    localStorage.removeItem(KEY);
  } catch {
    // The in-memory copy has already been cleared.
  }
}
