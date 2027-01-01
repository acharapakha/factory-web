// The projects of the factory: the list of them, and one set of reads and presses for each.
import { ApiError, createClient } from "@acharapakha/factory-client/sdk";
import { boardActions, NOT_SENT, type Outcome, type Press } from "./actions.ts";
import { environmentText, type ProjectEnvironmentRead, readEnvironmentBuild } from "./environment.ts";
import { type Version, versionIn } from "./new-version.ts";
import { boardReads, ReadFailed } from "./reads.ts";

type Client = ReturnType<typeof createClient>;
type Answer = Awaited<ReturnType<Client["listInstanceProjects"]>>;
/** A project, or a request to add or change one. */
type Row = Answer["projects"][number];
export type ProjectRow = Omit<Row, "found" | "environment" | "environmentBuild" | "proposedDevcontainer"> & {
  readonly setup?: Pick<NonNullable<Row["found"]>, "model" | "effort" | "workType" | "baseBranch">;
};
type Projects =
  | {
      readonly state: "listed";
      readonly rows: readonly ProjectRow[];
      readonly defaultProjectId?: string;
      /** Why the factory takes no request now. */
      readonly closedBecause?: NonNullable<Answer["closedBecause"]>;
    }
  /** This factory can't list projects. It says only which ones this login opens. */
  | { readonly state: "older"; readonly projectIds: readonly string[] }
  | { readonly state: "not_for_login" };
/**
 * The list also says whether the factory has a newer version, because both belong to the whole factory. Null when that
 * can't be read, and absent when this factory or login doesn't tell it.
 */
export type ProjectList = Projects & { readonly version?: Version | null };
/** Without a list the factory's word about its update still counts. */
export type ProjectAnswer = ProjectList | { readonly state: "unread"; readonly version: Version };

const WITHIN_MS = 30_000;
/** The list of projects doesn't wait longer than this for what is only an addition to it. */
const VERSION_WITHIN_MS = 2_000;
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
function projectOf(login: Parameters<typeof boardActions>[0], keepMs: number) {
  const act = boardActions(login);
  return { act, reads: { ...boardReads(login, keepMs), takeover: act.takeover } };
}

/** Undefined where the answer names no projects. */
function namedIn(answer: ProjectAnswer): ReadonlySet<string> | undefined {
  if (answer.state === "older") return new Set(answer.projectIds);
  if (answer.state === "listed") return new Set(answer.rows.flatMap(({ projectId }) => projectId ?? []));
  return undefined;
}

/** `projectId` in the login is the project that the board opens when an address names none. */
export function boardProjects(login: Parameters<typeof boardActions>[0], keepMs: number) {
  const { baseUrl, token } = login;
  const client = createClient({ baseUrl, token });
  const addition = boardActions(login);
  /** Each project has its own reads, so no answer that is kept for one can be given for another. */
  const opened = new Map<string, Project>();
  /** Before the first list it is the project of the settings. A list is then taken as it is. */
  let known: ReadonlySet<string> = new Set([login.projectId]);
  let last: { readonly answer: Promise<ProjectAnswer>; readonly at: number; over: boolean } | undefined;

  async function version(operations: readonly string[]): Promise<Pick<ProjectList, "version">> {
    if (!operations.includes("GetNewVersion")) return {};
    try {
      const answer = await client.getNewVersion({ timeoutMs: VERSION_WITHIN_MS });
      return { version: versionIn(answer, operations.includes("ChooseNewVersion")) };
    } catch (error) {
      const code = error instanceof ApiError ? error.problem.code : undefined;
      if (code === "unauthenticated") throw error;
      return code === "access_denied" ? {} : { version: null };
    }
  }

  async function ask(): Promise<ProjectAnswer> {
    const call = { timeoutMs: WITHIN_MS };
    let newer: Pick<ProjectList, "version"> = {};
    try {
      const { operations, authorizedChoices } = await client.getCapabilities(call);
      const asked = version(operations).then((answer) => {
        newer = answer;
      });
      // It can fail while the list is still on its way. It is awaited after it in any case.
      asked.catch(() => {});
      const projects = await listed(operations, authorizedChoices).finally(() => asked);
      return { ...projects, ...newer };
    } catch (error) {
      const code = error instanceof ApiError ? error.problem.code : undefined;
      if (code === "access_denied") return { state: "not_for_login" };
      console.error(`The factory gave no usable list of projects: ${code ?? "no answer"}`);
      if (code === "unauthenticated") throw new ReadFailed("login_refused");
      if (newer.version) return { state: "unread", version: newer.version };
      throw new ReadFailed("no_answer");
    }
  }

  const environments = new WeakMap<readonly ProjectRow[], ReadonlyMap<string, ProjectEnvironmentRead>>();

  async function listed(operations: readonly string[], authorizedChoices: readonly string[]): Promise<Projects> {
    const call = { timeoutMs: WITHIN_MS };
    try {
      if (!operations.includes("ListInstanceProjects")) {
        return { state: "older", projectIds: [...new Set([login.projectId, ...authorizedChoices])] };
      }
      const { projects: reported, closedBecause, acceptsProjects } = await client.listInstanceProjects(call);
      // The released client passes this field through before its generated type names it.
      const projects: readonly (Row & { readonly environmentBuild?: unknown })[] = reported;
      const closed = closedBecause ?? (acceptsProjects ? undefined : "unknown");
      const list = cut({
        state: "listed" as const,
        defaultProjectId: login.projectId,
        rows: projects.map(
          // Keep private environment text out of the installation-wide list.
          ({ found, environment: _, environmentBuild: __, proposedDevcontainer: ___, ...row }) => {
            if (!found) return row;
            const { model, effort, workType, baseBranch } = found;
            return { ...row, setup: { model, effort, workType, baseBranch } };
          },
        ),
        ...(closed !== undefined && { closedBecause: closed }),
      });
      const settings = new Map<string, ProjectEnvironmentRead>();
      for (const { projectId, revision, environment, environmentBuild } of projects) {
        if (!projectId || !revision) continue;
        const saved = environmentText(environment);
        const build = saved && saved !== "null" ? readEnvironmentBuild(environmentBuild) : undefined;
        settings.set(projectId, {
          revision,
          environment: saved,
          ...(build && { environmentBuild: build }),
        });
      }
      environments.set(list.rows, settings);
      return list;
    } catch (error) {
      // Whoever may not list the projects can still learn of the update.
      if (error instanceof ApiError && error.problem.code === "access_denied") return { state: "not_for_login" };
      throw error;
    }
  }

  /** All tabs share an answer for a short while, and one question at a time. */
  function list(): Promise<ProjectAnswer> {
    if (last && (!last.over || Date.now() - last.at < keepMs)) return last.answer;
    const asked = { answer: ask(), at: Date.now(), over: false };
    last = asked;
    asked.answer.then(
      (list) => {
        if (last !== asked) return;
        asked.over = true;
        if (list.state === "unread") last = undefined;
        known = namedIn(list) ?? known;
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

  /** The page throws everything away once anything is refused. No answer from before may bring it back. */
  function refused() {
    forget();
    for (const { reads } of opened.values()) reads.refused();
  }

  /** Undefined for a project that the factory doesn't name. */
  async function open(projectId = login.projectId): Promise<Project | undefined> {
    if (!known.has(projectId)) {
      // A refusal meanwhile drops this list for everybody else, so it counts as it is.
      const answer = await list();
      if (answer.state === "unread") throw new ReadFailed("no_answer");
      if (!(namedIn(answer) ?? known).has(projectId)) return undefined;
    }
    const project = opened.get(projectId) ?? projectOf({ ...login, projectId }, keepMs);
    opened.set(projectId, project);
    return project;
  }

  /**
   * Carries out a press of the page that shows the project `shown`. A stop or a start names its own project, which has to
   * be one that the factory lists, as for every read. An addition and an update are about none. Undefined without such a
   * project.
   */
  async function act(press: Press, shown?: string): Promise<Outcome | undefined> {
    const { action } = press;
    if (action.kind === "add_own" || action.kind === "undo_own") return addition(press);
    if (action.kind === "add_project" || action.kind === "choose_version") return addition(press).finally(forget);
    const projectPress = "projectId" in action;
    let project: Project | undefined;
    try {
      project = await open(projectPress ? action.projectId : shown);
    } catch (error) {
      if (!(error instanceof ReadFailed)) throw error;
      return error.problem === "login_refused" ? { state: "refused", code: "unauthenticated" } : NOT_SENT;
    }
    if (!project) return undefined;
    const outcome = await project.act(press);
    project.reads.forget();
    if (projectPress) forget();
    return outcome;
  }

  async function environment(projectId = login.projectId): Promise<ProjectEnvironmentRead> {
    const answer = await list();
    if (answer.state === "unread") throw new ReadFailed("no_answer");
    return (answer.state === "listed" && environments.get(answer.rows)?.get(projectId)) || {};
  }

  async function own() {
    try {
      const { answer } = await client.listOwn({ timeoutMs: VERSION_WITHIN_MS });
      if (answer.variant === "refused") return answer;
      const entries = answer.entries
        .filter(({ kind }) => kind === "instruction" || kind === "skill")
        .map(({ kind, name, state, time, why, commit }) => ({ kind, name, state, time, why, commit }));
      return { variant: "listed" as const, entries };
    } catch (error) {
      const code = error instanceof ApiError ? error.problem.code : undefined;
      throw new ReadFailed(code === "unauthenticated" ? "login_refused" : "no_answer");
    }
  }

  return { list, environment, own, open, act, refused };
}
