import { hashOf, type Page } from "../../routes.ts";

const PAGES = [
  ["overview", "Overview"],
  ["inbox", "Inbox"],
  ["board", "Board"],
  ["agents", "Agents"],
  ["analytics", "Analytics"],
] as const;

/** The rail's entries. A full ticket marks none. `scope` is the choice of all projects, where a page has one. */
export function entries(open: Page | undefined, full: boolean, scope: string) {
  const hrefs = {
    overview: hashOf({ kind: "page", page: "overview", choices: {} }) + scope,
    inbox: hashOf({ kind: "page", page: "inbox", choices: {} }) + scope,
    board: hashOf({ kind: "page", page: "board", choices: {} }),
    agents: `#agents${scope}`,
    analytics: "#analytics?range=7&interval=day",
  };
  return PAGES.map(([page, label]) => ({ page, label, href: hrefs[page], marked: !full && open === page }));
}
