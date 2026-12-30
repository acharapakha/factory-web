// What the page of all projects says. The client's shared words come first, so the terminal and the apps say the same.
import { projectRefusal, projectText } from "@acharapakha/factory-client/words";
import type { AddField, AddProject, ControlProject, Lifecycle, Outcome } from "../actions.ts";
import type { ProjectList, ProjectRow } from "../projects.ts";
import type { Adding, Controlling, Outdated } from "./project-presses.ts";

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

export const canChangeStarts = (row: ProjectRow): boolean => canOpen(row) && row.state !== "archived";

/** What can be done with it now. A list without its revision comes from a factory that can't do it. */
export function controlOf({ projectId, revision, state }: ProjectRow): Lifecycle | undefined {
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
export const isOld = ({ at, problem }: Listed, now: number): boolean =>
  problem !== undefined || (at !== undefined && now >= oldAt(at));
/** Why the launcher cannot take a request now. */
export function unready(listed: Listed, now: number): "old" | "closed" | undefined {
  if (isOld(listed, now) || listed.list?.state !== "listed") return "old";
  return listed.list.closedBecause === undefined ? undefined : "closed";
}
/** Why the list no longer says what a question was about. Undefined while its answer may be sent. */
export function outdated(action: ControlProject, listed: Listed, now: number): Outdated | undefined {
  const why = unready(listed, now);
  if (listed.list?.state !== "listed" || why === "old") return "old";
  const row = listed.list.rows.find(({ projectId }) => projectId === action.projectId);
  if (!("revision" in action)) return row && canChangeStarts(row) ? undefined : "changed";
  if (why) return why;
  const offered = row && controlOf(row);
  return offered?.kind === action.kind && offered.revision === action.revision ? undefined : "changed";
}

export const NO_CONTROL = "This factory can't stop or start a project yet. Update the factory.";
export const HOSTS =
  "Its agents reach no network host yet. If its checks install packages, the owner adds the hosts to allowedHosts in the project's file and starts the factory again before the first ticket.";
/** Whether a new project is set up, so that the owner can prepare its hosts. One that only starts again can have them. */
export const isComing = ({ state, changeOf }: ProjectRow): boolean =>
  changeOf === undefined && ["checking", "setting_up"].includes(state);

const ADD_LOST =
  "The answer was lost. Nobody knows whether the factory has the request. Sending the same one again adds nothing twice. If you stop waiting, that doesn't take it back: the project may still be added.";
const OUTDATED: Readonly<Record<Outdated, string>> = {
  old: "The list is old, so nobody knows how the project stands now. Nothing was sent. Ask again once the list is new.",
  closed: "The factory takes no requests now. Nothing was sent.",
  changed: "The project has changed since the question. Nothing was sent. Look at it, then decide again.",
};

/** The refusals of the board itself. The client's shared words know only those of the factory. */
const UNSENT: Readonly<Record<string, string>> = {
  not_sent: "The board got no usable answer from the factory, so it sent nothing. Try again in a minute.",
  list_old: "The list is old, so the board sent nothing. Send it once the list is new.",
  list_closed: "The factory takes no requests now, so the board sent nothing. Send it again later.",
};
export const unsent = (why: "old" | "closed"): Extract<Outcome, { state: "refused" }> => ({
  state: "refused",
  code: `list_${why}`,
});
const refusal = (action: "add" | "stop" | "start", code: string, ticket?: string): string =>
  UNSENT[code] ?? projectRefusal(action, code, ticket);

export interface Notice {
  /** `bad`: the owner has to look at it. */
  readonly tone: "good" | "bad";
  readonly title: string;
  readonly text: string;
}
export function addingNotice(adding: Adding): Notice | undefined {
  switch (adding.state) {
    case "none":
    case "sending":
      return undefined;
    case "taken":
      return adding.row?.state === "ready"
        ? { tone: "good", title: `${adding.row.name} is ready`, text: HOSTS }
        : { tone: "good", title: "The factory has the request", text: "The list above shows how it goes on." };
    case "refused":
      if (!("code" in adding.why)) return { tone: "bad", title: "Not added", text: projectText(adding.why) };
      // The fields say it themselves.
      if (adding.why.fields?.length) return undefined;
      if (adding.why.receipt)
        return { tone: "bad", title: "Not added", text: "The factory refused the request. The list says why." };
      return { tone: "bad", title: "Not done", text: refusal("add", adding.why.code) };
    case "unknown":
      return adding.why
        ? {
            tone: "bad",
            title: "Outcome still unknown",
            text: `The repeat failed. ${refusal("add", adding.why.code)} ${ADD_LOST}`,
          }
        : { tone: "bad", title: "Outcome unknown", text: ADD_LOST };
  }
}
const changes = {
  set_starts: "save start settings",
  close_starts: "close new starts",
  open_starts: "open new starts",
};

export function controlNotice(control: Controlling): Notice | undefined {
  if (control.state === "refused") {
    const { name, press, why } = control;
    if (!("revision" in press.action))
      return {
        tone: "bad",
        title: `Couldn't ${changes[press.action.kind]} for ${name}`,
        text:
          UNSENT[why.code] ??
          (why.code === "unsupported"
            ? "This factory doesn't offer that change."
            : why.code === "invalid_request"
              ? "Check the start mode and ticket limit."
              : "The factory refused the change."),
      };
    const stop = press.action.kind === "stop_project";
    const ticket = /^open_item:(.+)$/.exec(why.reason ?? "")?.[1];
    return {
      tone: "bad",
      title: `${name} was not ${stop ? "stopped" : "started"}`,
      text: refusal(stop ? "stop" : "start", why.code, ticket),
    };
  }
  if (control.state === "outdated")
    return { tone: "bad", title: `The question about ${control.name} is closed`, text: OUTDATED[control.why] };
  if (control.state !== "unknown") return undefined;
  const { action } = control.press;
  const about = "revision" in action ? `about ${control.name}` : `to ${changes[action.kind]} for ${control.name}`;
  const stopWaiting = "If you stop waiting, that doesn't take it back: the factory may still do it.";
  if (control.stored)
    return {
      tone: "good",
      title: `The factory has the request ${about}`,
      text: `It hasn't carried it out yet. This page goes on asking. ${stopWaiting}`,
    };
  const text = `The answer was lost. Nobody knows yet whether it was done. This page goes on asking. ${stopWaiting}`;
  return {
    tone: "bad",
    title: "revision" in action ? `No answer ${about}` : `No answer to the request ${about}`,
    text,
  };
}

/** Why the board of this project offers no start of a ticket. */
export const closedText = (row: ProjectRow | undefined): string | undefined =>
  row && ["paused", "archived"].includes(row.state) ? projectText(row) : undefined;
