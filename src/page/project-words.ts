// What the page of all projects says. The sentences about a state are the client's shared words.
import { projectText } from "@acharapakha/factory-client/words";
import type { ProjectList, ProjectRow } from "../projects.ts";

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

/** Whether its board can be opened. In the other states the factory serves nothing of it yet. */
export const canOpen = ({ projectId, state }: ProjectRow): boolean =>
  projectId !== undefined && ["ready", "down", "paused", "archived"].includes(state);

/** A refused change is a row of its own. It stands at the project that it was for. */
export const refusedChanges = ({ rows }: Rows, { projectId }: ProjectRow): readonly ProjectRow[] =>
  rows.filter((row) => row.projectId === undefined && row.changeOf !== undefined && row.changeOf === projectId);
export const shownRows = (list: Rows): readonly ProjectRow[] => {
  const changes = new Set(list.rows.flatMap((row) => refusedChanges(list, row)));
  return list.rows.filter((row) => !changes.has(row));
};

export const HOSTS =
  "Its agents reach no network host yet. If its checks install packages, the owner adds the hosts to allowedHosts in the project's file and starts the factory again before the first ticket.";
/** Whether a new project is set up, so that the owner can prepare its hosts. One that only starts again can have them. */
export const isComing = ({ state, changeOf }: ProjectRow): boolean =>
  changeOf === undefined && ["checking", "setting_up"].includes(state);

/** Why the board of this project offers no start of a ticket. */
export const closedText = (row: ProjectRow | undefined): string | undefined =>
  row && ["paused", "archived"].includes(row.state) ? projectText(row) : undefined;
