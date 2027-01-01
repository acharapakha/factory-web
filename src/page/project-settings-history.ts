import type { ProjectRow } from "../projects.ts";

export const refusedChanges = (rows: readonly ProjectRow[], projectId: string | undefined) =>
  rows.filter(
    (row) => !row.projectId && row.state === "refused" && row.changeOf !== undefined && row.changeOf === projectId,
  );

const KEY = "board-settings-history";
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

// Start policy saves do not change the project row. Remember only the refusal IDs seen before the confirmed save.
export function rememberAdmissionSave(projectId: string, rows: readonly ProjectRow[]) {
  const requestIds = refusedChanges(rows, projectId).flatMap(({ requestId }) => requestId ?? []);
  if (!requestIds.length) return;
  history = { ...remembered(), [projectId]: requestIds };
  try {
    sessionStorage.setItem(KEY, JSON.stringify(history));
  } catch {
    // The in-memory copy still applies until the next reload.
  }
}

export function beforeAdmissionSave(projectId: string, requestId: string | undefined) {
  const ids = remembered()[projectId];
  return requestId !== undefined && Array.isArray(ids) && ids.includes(requestId);
}

export function forgetAdmissionSaves() {
  history = {};
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // The in-memory copy has already been cleared.
  }
}
