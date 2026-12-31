// The projects of the factory: the list of them, and one set of reads and presses for each.
import { ApiError, createClient } from "@acharapakha/factory-client/sdk";
import { boardActions, NOT_SENT, type Outcome, type Press } from "./actions.ts";
import { boardReads, ReadFailed } from "./reads.ts";

type Client = ReturnType<typeof createClient>;
type Answer = Awaited<ReturnType<Client["listInstanceProjects"]>>;
/** A project, or a request to add or change one. */
type Row = Answer["projects"][number];
export type ProjectRow = Omit<Row, "found" | "environment" | "proposedDevcontainer"> & {
  readonly setup?: Pick<NonNullable<Row["found"]>, "model" | "effort" | "workType" | "baseBranch">;
};
export type ProjectList =
  | {
      readonly state: "listed";
      readonly rows: readonly ProjectRow[];
      /** Why the factory takes no request now. */
      readonly closedBecause?: NonNullable<Answer["closedBecause"]>;
    }
  /** This factory can't list projects. It says only which ones this login opens. */
  | { readonly state: "older"; readonly projectIds: readonly string[] }
  | { readonly state: "not_for_login" };

const WITHIN_MS = 30_000;
const TEXT_LIMIT = 200;
/** Names and teams are somebody else's text. The server writes out their invisible signs, as in every answer. */
const cut = <T extends object>(value: T): T =>
  JSON.parse(
    JSON.stringify(value, (_, each: unknown) => {
      if (typeof each !== "string") return each;
      const signs = [...each];
      return signs.length > TEXT_LIMIT ? `${signs.slice(0, TEXT_LIMIT).join("")}…` : each;
    }),
  );

export type Project = ReturnType<typeof projectOf>;
const projectOf = (login: Parameters<typeof boardActions>[0], keepMs: number) => ({
  reads: boardReads(login, keepMs),
  act: boardActions(login),
});

/** `projectId` in the login is the project that the board opens when an address names none. */
export function boardProjects(login: Parameters<typeof boardActions>[0], keepMs: number) {
  const { baseUrl, token } = login;
  const client = createClient({ baseUrl, token });
  const addition = boardActions(login);
  /** Each project has its own reads, so no answer that is kept for one can be given for another. */
  const opened = new Map<string, Project>();
  /** Before the first list it is the project of the settings. A list is then taken as it is. */
  let known: ReadonlySet<string> = new Set([login.projectId]);
  let last: { readonly answer: Promise<ProjectList>; readonly at: number; over: boolean } | undefined;

  async function ask(): Promise<ProjectList> {
    const call = { timeoutMs: WITHIN_MS };
    try {
      const { operations, authorizedChoices } = await client.getCapabilities(call);
      if (!operations.includes("ListInstanceProjects")) {
        return { state: "older", projectIds: [...new Set([login.projectId, ...authorizedChoices])] };
      }
      const { projects, closedBecause, acceptsProjects } = await client.listInstanceProjects(call);
      const closed = closedBecause ?? (acceptsProjects ? undefined : "unknown");
      return cut({
        state: "listed",
        rows: projects.map(
          // What a project keeps for its environment can be private, and no page shows it.
          ({ found, environment: _, proposedDevcontainer: __, ...row }) => {
            if (!found) return row;
            const { model, effort, workType, baseBranch } = found;
            return { ...row, setup: { model, effort, workType, baseBranch } };
          },
        ),
        ...(closed !== undefined && { closedBecause: closed }),
      });
    } catch (error) {
      const code = error instanceof ApiError ? error.problem.code : undefined;
      if (code === "access_denied") return { state: "not_for_login" };
      console.error(`The factory gave no usable list of projects: ${code ?? "no answer"}`);
      throw new ReadFailed(code === "unauthenticated" ? "login_refused" : "no_answer");
    }
  }

  /** All tabs share an answer for a short while, and one question at a time. */
  function list(): Promise<ProjectList> {
    if (last && (!last.over || Date.now() - last.at < keepMs)) return last.answer;
    const asked = { answer: ask(), at: Date.now(), over: false };
    last = asked;
    asked.answer.then(
      (list) => {
        if (last !== asked) return;
        asked.over = true;
        if (list.state === "older") known = new Set(list.projectIds);
        if (list.state === "listed") known = new Set(list.rows.flatMap(({ projectId }) => projectId ?? []));
      },
      () => {
        if (last === asked) last = undefined;
      },
    );
    return asked.answer;
  }

  /** What a press changed must not wait for the end of a kept answer. */
  function forget() {
    last = undefined;
  }

  /** Undefined for a project that the factory doesn't name. */
  async function open(projectId = login.projectId): Promise<Project | undefined> {
    if (!known.has(projectId)) await list();
    if (!known.has(projectId)) return undefined;
    const project = opened.get(projectId) ?? projectOf({ ...login, projectId }, keepMs);
    opened.set(projectId, project);
    return project;
  }

  /**
   * Carries out a press of the page that shows the project `shown`. A stop or a start names its own project, which has to
   * be one that the factory lists, as for every read. An addition is about none. Undefined without such a project.
   */
  async function act(press: Press, shown?: string): Promise<Outcome | undefined> {
    const { action } = press;
    if (action.kind === "add_project") return addition(press).finally(forget);
    const isControl = action.kind === "stop_project" || action.kind === "start_project";
    let project: Project | undefined;
    try {
      project = await open(isControl ? action.projectId : shown);
    } catch (error) {
      if (!(error instanceof ReadFailed)) throw error;
      return NOT_SENT;
    }
    if (!project) return undefined;
    const outcome = await project.act(press);
    project.reads.forget();
    if (isControl) forget();
    return outcome;
  }

  return { list, open, act };
}
