import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { type Outcome, type Press, pressIn } from "./actions.ts";
import { writeUnseen } from "./page/visible-text.ts";
import { ReadFailed } from "./reads.ts";
import { SESSION_MS, type sessions } from "./sessions.ts";

export const HOST = "factory.localhost";
/** A second name of this machine would be a second site to the browser, with another cookie. */
export const addressOf = (port: number) => `http://${HOST}:${port}`;

export interface PageFile {
  readonly type: string;
  readonly bytes: Uint8Array;
}
/** What the board reads in one project. */
export interface ServedProject {
  readonly reads: {
    readonly board: (retry?: boolean) => Promise<object>;
    readonly approval: (id: string) => Promise<object>;
    readonly whole: (id: string) => Promise<object>;
    readonly usage: (itemId: string) => Promise<object>;
    readonly manual: (id: string) => Promise<object>;
    readonly step: (id: string) => Promise<object>;
    readonly research: (id: string) => Promise<object>;
    readonly chat: (itemId: string) => Promise<object>;
    readonly talk: (itemId: string) => Promise<object>;
    readonly receipt: (commandId: string) => Promise<object>;
    readonly forget: () => void;
    readonly review: (itemId: string) => Promise<object>;
    readonly runHistory: (itemId: string) => Promise<object>;
    readonly checkpoints: (itemId: string) => Promise<object>;
    readonly takeover: (itemId: string) => Promise<object>;
    readonly runActions: (runId: string) => Promise<object>;
    readonly runCommand: (runId: string) => Promise<object>;
    readonly activity: (runId: string) => Promise<object>;
    readonly numbers: () => Promise<object>;
    readonly queue: (askNow: boolean) => Promise<object>;
  };
}
export interface BoardServer {
  readonly port: number;
  /** The files of the built page by path. `/` is the page itself. */
  readonly files: ReadonlyMap<string, PageFile>;
  readonly sessions: ReturnType<typeof sessions>;
  readonly projects: {
    readonly list: () => Promise<object>;
    readonly environment: (projectId?: string) => Promise<object>;
    readonly own: () => Promise<object>;
    /** Without an ID it is the project that the board opens first. Undefined for one that the factory doesn't name. */
    readonly open: (projectId?: string) => Promise<ServedProject | undefined>;
    /** The second value is the project that the page shows. The answer is as for `open`. */
    readonly act: (press: Press, projectId?: string) => Promise<Outcome | undefined>;
    /** Something was refused. Every answer that is kept goes before the page hears of it. */
    readonly refused: () => void;
  };
}

export function pagePath(path: string) {
  return path.startsWith("/?") ? "/" : path;
}

const ACTIONS = "/data/actions";
const PROJECTS = "/data/projects";

const HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
export function pageHeaders(page: string, type: string) {
  const policy = HEADERS["Content-Security-Policy"] + (page === "/" ? "; font-src 'self'" : "");
  return { ...HEADERS, "Content-Security-Policy": policy, "Content-Type": type };
}

const SESSION_BYTES = 1024;
/** Room for the longest text of an action, whatever signs it holds. */
const ACTION_BYTES = 128 * 1024;
/** Any program that serves another port of the same name gets the cookie. This value it never sees. */
const KEY_HEADER = "x-board-key";
/** The project of a read or a press. The totals of all projects read each board under its own name. */
const PROJECT_HEADER = "x-board-project";
/** The reads about one thing. The end has the shape of an ID in the factory's contracts. */
const ONE =
  /^\/data\/(approvals|whole|usage|chat|talk|receipts|reviews|run-history|checkpoints|activity|steps|manual|research|run-actions|run-command|takeover)\/([A-Za-z0-9][A-Za-z0-9._:~-]{0,127})$/;

/**
 * Every text that the page gets, with each sign written out that a browser hides, that ends a line or that turns a text
 * around. So a file's name can't look like another one. A text of several lines is sent as a list of them.
 */
const written = (body: object): string =>
  JSON.stringify(body, (_, value: unknown) => (typeof value === "string" ? writeUnseen(value) : value));

async function bodyOf(request: IncomingMessage, limit: number): Promise<Record<string, unknown> | undefined> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > limit) return undefined;
    parts.push(part);
  }
  try {
    const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
    return body && typeof body === "object" && !Array.isArray(body) ? body : undefined;
  } catch {
    return undefined;
  }
}

const KINDS = {
  approvals: "approval",
  whole: "whole",
  manual: "manual",
  steps: "step",
  research: "research",
  chat: "chat",
  talk: "talk",
  usage: "usage",
  receipts: "receipt",
  reviews: "review",
  "run-history": "runHistory",
  checkpoints: "checkpoints",
  activity: "activity",
  "run-actions": "runActions",
  "run-command": "runCommand",
  takeover: "takeover",
} as const;
const isKind = (kind: string | undefined): kind is keyof typeof KINDS =>
  kind !== undefined && Object.hasOwn(KINDS, kind);

type Read = (reads: ServedProject["reads"]) => Promise<object>;
const READS: ReadonlyMap<string, Read> = new Map<string, Read>([
  ["/data/board", (reads) => reads.board()],
  ["/data/board?retry=1", (reads) => reads.board(true)],
  ["/data/numbers", (reads) => reads.numbers()],
  ["/data/queue", (reads) => reads.queue(false)],
  ["/data/queue/now", (reads) => reads.queue(true)],
]);

/**
 * Serves the page, its reads and the one path that changes something in the factory. It never sends the factory's login.
 */
function answer({ port, files, sessions, projects }: BoardServer) {
  // Cookies don't keep ports apart, and two factories can run side by side.
  const cookie = `board-${port}`;
  const sessionOf = ({ headers }: IncomingMessage) =>
    headers.cookie
      ?.split("; ")
      .find((each) => each.startsWith(`${cookie}=`))
      ?.slice(cookie.length + 1);

  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const say = (status: number, body: object, headers: Record<string, string> = {}) => {
      response.writeHead(status, { ...HEADERS, "Content-Type": "application/json", ...headers });
      response.end(written(body));
    };
    const refuse = (status: number, problem: string) => {
      projects.refused();
      say(status, { problem });
    };
    const { method, url: path, headers } = request;
    // Another site can point a name of its own at this machine. Its pages then have another Host.
    if (headers.host !== `${HOST}:${port}`) return say(421, { problem: "other_host" });
    const ownPage = headers["sec-fetch-site"] === "same-origin";

    const header = headers[KEY_HEADER];
    const key = typeof header === "string" ? header : undefined;
    const named = headers[PROJECT_HEADER];
    const project = typeof named === "string" ? named : undefined;
    if (path === "/login" || path === "/logout" || path === ACTIONS) {
      if (method !== "POST") return say(405, { problem: "method" }, { Allow: "POST" });
      if (!ownPage || headers.origin !== addressOf(port) || headers["content-type"] !== "application/json")
        return say(403, { problem: "other_page" });
      // Before anything of the request is read: a page without a session gets no further.
      if (path === ACTIONS && !sessions.knows(sessionOf(request), key))
        return say(401, { problem: "signed_out" }, { Connection: "close" });
      const body = await bodyOf(request, path === ACTIONS ? ACTION_BYTES : SESSION_BYTES);
      if (path === ACTIONS) {
        const press = pressIn(body);
        if (!press) return say(400, { problem: "bad_request" }, { Connection: "close" });
        const outcome = await projects.act(press, project);
        if (!outcome) return refuse(404, "no_project");
        if (outcome.state === "refused" && outcome.code === "unauthenticated") projects.refused();
        return say(200, outcome);
      }
      if (path === "/logout") {
        if (!body || Object.keys(body).length) return say(400, { problem: "bad_request" }, { Connection: "close" });
        if (!sessions.leave(sessionOf(request), key)) return say(401, { problem: "signed_out" });
        return say(200, {}, { "Set-Cookie": `${cookie}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
      }
      const code = body?.code;
      if (typeof code !== "string") return say(400, { problem: "wrong_code" }, { Connection: "close" });
      const entry = sessions.enter(code);
      if (!entry.ok) return say(403, { problem: entry.problem });
      const age = SESSION_MS / 1000;
      return say(
        200,
        { key: entry.key },
        { "Set-Cookie": `${cookie}=${entry.session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}` },
      );
    }
    if (method !== "GET") return say(405, { problem: "method" }, { Allow: "GET" });
    const [, kind, id] = ONE.exec(path ?? "") ?? [];
    const read: Read | undefined =
      id !== undefined && isKind(kind) ? (reads) => reads[KINDS[kind]](id) : READS.get(path ?? "");
    if (read || path === PROJECTS || path === "/data/environment" || path === "/data/own") {
      if (!ownPage) return say(403, { problem: "other_page" });
      if (!sessions.knows(sessionOf(request), key)) return say(401, { problem: "signed_out" });
      try {
        if (path === "/data/own") return say(200, await projects.own());
        if (path === "/data/environment") return say(200, await projects.environment(project));
        if (!read) return say(200, await projects.list());
        const shown = await projects.open(project);
        return shown ? say(200, await read(shown.reads)) : refuse(404, "no_project");
      } catch (error) {
        if (!(error instanceof ReadFailed)) throw error;
        return error.problem === "login_refused" ? refuse(502, error.problem) : say(502, { problem: error.problem });
      }
    }
    const page = pagePath(path ?? "");
    const file = files.get(page);
    if (!file) return say(404, { problem: "not_found" });
    response.writeHead(200, pageHeaders(page, file.type));
    response.end(file.bytes);
  };
}

const listen = (server: Server, port: number, host: string) =>
  new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(port, host, () => {
      server.off("error", fail);
      done();
    });
  });

/** Listens on this machine only, on both of its loopback addresses: a browser may try either one first. */
export async function serveBoard(board: BoardServer): Promise<() => Promise<void>> {
  const handle = answer(board);
  const servers = ["127.0.0.1", "::1"].map((host) => ({
    host,
    server: createServer((request, response) => {
      handle(request, response).catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : "A request failed");
        if (!response.headersSent) response.writeHead(500, HEADERS);
        response.end();
      });
    }),
  }));
  const stop = async () => {
    for (const { server } of servers) {
      server.close();
      server.closeAllConnections();
    }
  };
  for (const { host, server } of servers)
    try {
      await listen(server, board.port, host);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      // Some machines have no second loopback address. Then no other program can sit there, either.
      if (host === "::1" && (code === "EADDRNOTAVAIL" || code === "EAFNOSUPPORT")) continue;
      await stop();
      throw code === "EADDRINUSE" ? new Error(`Another program uses port ${board.port} of ${host}`) : error;
    }
  return stop;
}
