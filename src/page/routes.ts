// What the hash of the page's address says, and how to write it. Pure: it reads no address and changes no history.
import { isId } from "./ids.ts";

const PAGES = ["overview", "inbox", "board", "agents", "analytics", "settings"] as const;
export type Page = (typeof PAGES)[number];

/** Activity, Live, Changes, Metrics and Chat. */
export type Tab = 0 | 1 | 2 | 3 | 4;

interface Place {
  readonly request: number;
  readonly file: number | "decide";
}

/** An item ID or a ticket key, as the address gave it. A place is in a change, so it stands on the Changes tab alone. */
type Target =
  | { readonly name: string; readonly tab: Tab; readonly place?: never }
  | { readonly name: string; readonly tab: 2; readonly place: Place };

export type Route =
  | {
      readonly kind: "page";
      readonly page: Page;
      readonly section?: "projects" | "project";
      /** What the page itself has chosen. Whoever uses a choice checks what it says. */
      readonly choices: Readonly<Record<string, string>>;
      readonly peek?: Target;
    }
  | { readonly kind: "ticket"; readonly ticket: Target }
  | { readonly kind: "missing" };

/** The parameters that a page keeps, in the order in which they are written. */
const CHOICES: Readonly<Record<Page, readonly string[]>> = {
  overview: ["all"],
  inbox: ["all", "kind", "oldest"],
  board: [
    "list",
    "lane",
    "filter",
    "q",
    "priority",
    "older",
    "batch0",
    "batch1",
    "batch2",
    "batch3",
    "batch4",
    "batch5",
    "batch6",
  ],
  agents: ["all"],
  analytics: ["range", "from", "to", "interval", "metric", "stat", "split", "drill"],
  settings: [],
};
/** The parameters that say which ticket is open, and where. None of them may come twice. */
const TARGET = ["peek", "tab", "request", "file"] as const;
const MISSING: Route = { kind: "missing" };

const isPage = (text: string): text is Page => (PAGES as readonly string[]).includes(text);

/** A whole number from 1, written in the one usual way. */
function numberOf(text: string): number | undefined {
  const number = /^[1-9]\d*$/.test(text) ? Number(text) : undefined;
  return Number.isSafeInteger(number) ? number : undefined;
}

function placeOf(request: string, file: string): Place | undefined {
  const at = numberOf(request);
  const which = file === "decide" ? file : numberOf(file);
  return at === undefined || which === undefined ? undefined : { request: at, file: which };
}

function targetOf(name: string, tab: string, place?: Place): Target | undefined {
  if (!isId(name) || !/^[0-4]$/.test(tab)) return undefined;
  const shown = Number(tab) as Tab;
  if (!place) return { name, tab: shown };
  return shown === 2 ? { name, tab: shown, place } : undefined;
}

function pageRoute(page: Page, params: URLSearchParams, section?: "projects" | "project"): Route {
  const choices: Record<string, string> = {};
  for (const key of CHOICES[page]) {
    const value = params.get(key);
    if (value !== null) choices[key] = value;
  }
  const route = { kind: "page", page, ...(section && { section }), choices } as const;

  const [name, tab, request, file] = TARGET.map((key) => params.get(key));
  if (name == null) return tab === null && request === null && file === null ? route : MISSING;
  if (choices.all === "1") return MISSING;
  let place: Place | undefined;
  if (request !== null || file !== null) {
    place = placeOf(request ?? "", file ?? "");
    if (!place) return MISSING;
  }
  const peek = targetOf(name, tab ?? "0", place);
  return peek ? { ...route, peek } : MISSING;
}

/** A full ticket has its target in the path, so a parameter that names one as well is a conflict. */
function ticketRoute(params: URLSearchParams, target: Target | undefined): Route {
  return target && !TARGET.some((key) => params.has(key)) ? { kind: "ticket", ticket: target } : MISSING;
}

/** Reads a hash with its `#`. The old links are read, too. What is not understood opens no ticket. */
export function routeOf(hash: string): Route {
  if (hash === "") return pageRoute("overview", new URLSearchParams());
  if (!hash.startsWith("#")) return MISSING;
  let parts: string[];
  let params: URLSearchParams;
  try {
    // `URLSearchParams` keeps a broken escape as it stands, so the whole hash is tried first.
    decodeURIComponent(hash);
    const query = hash.indexOf("?");
    params = new URLSearchParams(query < 0 ? "" : hash.slice(query + 1));
    parts = hash
      .slice(1, query < 0 ? undefined : query)
      .split("/")
      .map(decodeURIComponent);
  } catch {
    return MISSING;
  }
  if (TARGET.some((key) => params.getAll(key).length > 1)) return MISSING;

  const [first = "", second, third, fourth, fifth, ...more] = parts;
  if (more.length > 0) return MISSING;
  // The old links begin with a slash.
  if (first === "") {
    if (second === undefined) return pageRoute("overview", params);
    if (second === "items" && third !== undefined) {
      if (fourth === undefined) return ticketRoute(params, targetOf(third, "0"));
      const place = placeOf(fourth, fifth ?? "");
      return ticketRoute(params, place && targetOf(third, "2", place));
    }
    if (third !== undefined) return MISSING;
    if (second === "") return pageRoute("board", params);
    if (second === "inbox") return pageRoute("inbox", params);
    if (second === "numbers") return pageRoute("analytics", params);
    return second === "projects" ? pageRoute("settings", params, "projects") : MISSING;
  }
  if (first === "ticket" && second !== undefined && fourth === undefined)
    return ticketRoute(params, targetOf(second, third ?? "0"));
  if (first === "system" && second === undefined) return pageRoute("settings", params);
  if (first === "settings" && (second === "projects" || second === "project") && third === undefined)
    return pageRoute("settings", params, second);
  return isPage(first) && second === undefined ? pageRoute(first, params) : MISSING;
}

/** The one way to write a route. A place in a full ticket keeps the spelling of the links that point there. */
export function hashOf(route: Route): string {
  if (route.kind === "missing") return "#missing";
  if (route.kind === "ticket") {
    const { name, tab, place } = route.ticket;
    return place ? `#/items/${name}/${place.request}/${place.file}` : `#ticket/${name}/${tab}`;
  }
  const { page, section, choices, peek } = route;
  const params = new URLSearchParams();
  if (peek) {
    params.set("peek", peek.name);
    params.set("tab", String(peek.tab));
    if (peek.place) {
      params.set("request", String(peek.place.request));
      params.set("file", String(peek.place.file));
    }
  }
  for (const key of CHOICES[page]) {
    const value = choices[key];
    if (value !== undefined) params.set(key, value);
  }
  const query = params.toString();
  return `#${page}${section ? `/${section}` : ""}${query && `?${query}`}`;
}
