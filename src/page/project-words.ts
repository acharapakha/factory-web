// What the page of all projects says. The client's shared words come first, so the terminal and the apps say the same.
import { projectText } from "@acharapakha/factory-client/words";
import type { AddField, AddProject, ControlProject, Outcome } from "../actions.ts";
import type { ProjectList, ProjectRow } from "../projects.ts";
import type { Adding, Outdated } from "./project-presses.ts";

type Rows = Extract<ProjectList, { readonly state: "listed" }>;

/** How a project or a request looks, by the colours of the board's states. */
export const markOf = ({ state }: ProjectRow): string =>
  ({
    ready: "ready",
    down: "failed",
    refused: "failed",
    checking: "working",
    setting_up: "working",
    starting: "working",
  })[state as string] ?? "quiet";

/** A request for a project that isn't there yet names none. */
export const namesProject = (list: ProjectList | undefined): boolean =>
  list?.state === "listed" && list.rows.some(({ projectId }) => projectId);

/** Whether its board can be opened. In the other states the factory serves nothing of it yet. */
export const canOpen = ({ projectId, state }: ProjectRow): boolean =>
  projectId !== undefined && ["ready", "down", "paused", "archived"].includes(state);

/** A project can have settings to show while its board is unavailable. */
export const checkingSettings = ({ projectId, changeOf, state }: ProjectRow): boolean =>
  projectId !== undefined && changeOf === projectId && ["checking", "setting_up"].includes(state);

/** What can be done with it now. A list without its revision comes from a factory that can't do it. */
export function controlOf({ projectId, revision, state }: ProjectRow): ControlProject | undefined {
  if (projectId === undefined || revision === undefined) return undefined;
  if (state === "ready" || state === "down") return { kind: "stop_project", projectId, revision };
  return state === "paused" ? { kind: "start_project", projectId, revision } : undefined;
}
export const hasNoControl = ({ rows }: Rows): boolean =>
  rows.some(({ state }) => ["ready", "down", "paused"].includes(state)) &&
  rows.every(({ revision }) => revision === undefined);

/** A refused change is a row of its own. It stands at the project that it was for. */
export const refusedChanges = ({ rows }: Rows, { projectId }: ProjectRow): readonly ProjectRow[] =>
  rows.filter((row) => row.projectId === undefined && row.changeOf !== undefined && row.changeOf === projectId);
export function settingsRefusal(rows: readonly ProjectRow[], projectId: string, commandId: string | undefined) {
  return commandId
    ? rows.find((row) => row.changeOf === projectId && row.requestId === commandId && row.state === "refused")
    : undefined;
}

export function settingsRefusalText(row: ProjectRow) {
  const { problem } = row;
  // For team_in_use, subject is the other project, not the team.
  if (problem?.code === "team_not_found" && problem.subject && !row.linearTeam)
    return projectText({ ...row, linearTeam: problem.subject });
  return projectText(row);
}

export const shownRows = (list: Rows): readonly ProjectRow[] => {
  const changes = new Set(list.rows.flatMap((row) => refusedChanges(list, row)));
  return list.rows.filter((row) => !changes.has(row));
};

export interface Fields {
  readonly repository: string;
  readonly linearTeam: string;
  readonly name: string;
}
export const NO_FIELDS: Fields = { repository: "", linearTeam: "", name: "" };
/** What to write in a field that the factory can't use. */
export const FIELD_PROBLEMS: Fields = {
  repository: "Write the owner and the repository, such as acme/docs, or the address on GitHub.",
  linearTeam: "Write the key or the full name of the Linear team.",
  name: "Use small letters, digits and hyphens, and begin with a letter.",
};
export const requestOf = ({ repository, linearTeam, name }: Fields): AddProject => ({
  kind: "add_project",
  repository: repository.trim(),
  linearTeam: linearTeam.trim(),
  ...(name.trim() !== "" && { name: name.trim() }),
});
const typedIn = ({ repository, linearTeam, name = "" }: AddProject): Fields => ({ repository, linearTeam, name });
/** The fields that were refused and still hold the same. Whether a text can be used only the client's rule decides. */
export function refusedFields(adding: Adding, fields: Fields): readonly AddField[] {
  if (adding.state !== "refused" || !("code" in adding.why)) return [];
  const { why, press } = adding;
  return (why.fields ?? []).filter((field) => requestOf(fields)[field] === press.action[field]);
}

/** A refused request in the form again. A name that the factory took from the repository must not stay with another one. */
export function fieldsOf({ requestId, repository = "", linearTeam = "", name }: ProjectRow, adding: Adding): Fields {
  if (adding.state !== "none" && adding.press.commandId === requestId) return typedIn(adding.press.action);
  const own =
    repository
      .replace(/(\.git)?\/?$/i, "")
      .split("/")
      .at(-1) ?? "";
  const derived = own
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/^[^a-z]+/, "")
    .slice(0, 64)
    .replace(/-+$/, "");
  return { repository, linearTeam, name: name === derived ? "" : name };
}

/** What the form holds when its page opens. A request that isn't over stands in it, because it can go out again. */
export const heldFields = (adding: Adding): Fields =>
  adding.state === "none" || adding.state === "taken" ? NO_FIELDS : typedIn(adding.press.action);

/** An answer of this age has missed several others, because the list is asked for every few seconds. */
const OLD_MS = 60_000;
interface Listed {
  readonly list?: ProjectList;
  readonly at?: string;
  readonly problem?: unknown;
}
/** The first millisecond when the list is old. */
export const oldAt = (at: string) => Date.parse(at) + OLD_MS + 1;
export const isOld = ({ list, at, problem }: Listed, now: number): boolean =>
  list !== undefined && (problem !== undefined || (at !== undefined && now >= oldAt(at)));
/** Why nothing about any project can be sent now. */
export function unready(listed: Listed, now: number): "old" | "closed" | undefined {
  if (isOld(listed, now) || listed.list?.state !== "listed") return "old";
  return listed.list.closedBecause === undefined ? undefined : "closed";
}
/** Why the list no longer says what a question was about. Undefined while its answer may be sent. */
export function outdated(action: ControlProject, listed: Listed, now: number): Outdated | undefined {
  const why = unready(listed, now);
  if (why || listed.list?.state !== "listed") return why;
  const row = listed.list.rows.find(({ projectId }) => projectId === action.projectId);
  const offered = row && controlOf(row);
  return offered?.kind === action.kind && offered.revision === action.revision ? undefined : "changed";
}

export const NO_CONTROL = "This factory can't stop or start a project yet. Update the factory.";
/** Whether a new project is set up, so that the owner can prepare its hosts. One that only starts again can have them. */
export const isComing = ({ state, changeOf }: ProjectRow): boolean =>
  changeOf === undefined && ["checking", "setting_up"].includes(state);

export const unsent = (why: "old" | "closed"): Extract<Outcome, { state: "refused" }> => ({
  state: "refused",
  code: `list_${why}`,
});
/** Why the board of this project offers no start of a ticket. */
export const closedText = (row: ProjectRow | undefined): string | undefined =>
  row && ["paused", "archived"].includes(row.state) ? projectText(row) : undefined;
