import { useLayoutEffect, useState } from "react";
import type { BoardController } from "../controller.ts";
import { hashOf, type Route, routeOf } from "../routes.ts";
import { offered, ticketCommands, type Wish } from "./shell/ticket-commands.ts";

export type ListRoute = Extract<Route, { kind: "page" }>;
export type Target = Extract<Route, { kind: "ticket" }>["ticket"];
export const overview: ListRoute = { kind: "page", page: "overview", choices: {} };
export const boardRoute: ListRoute = { ...overview, page: "board" };
export const inboxRoute: ListRoute = { ...overview, page: "inbox" };
export const pageOf = (ticket: Target) => hashOf({ kind: "ticket", ticket });

function current() {
  const route = routeOf(location.hash);
  const list = route.kind === "page" ? route : routeOf(history.state?.list ?? "");
  const page = list.kind === "page" ? list : overview;
  const full = route.kind === "ticket";
  const missing =
    route.kind === "missing" ||
    (!full && !["overview", "inbox", "board", "agents", "analytics", "settings", "system"].includes(page.page));
  const target = missing ? undefined : full ? route.ticket : page.peek;
  return {
    page,
    full,
    target,
    missing,
  };
}

// Back walks every tab and file. Close skips all the ticket entries to restore the list.
// A direct address has no list entry to return to, so it keeps a depth of zero.
export function navigate(hash: string, replace = false) {
  if (!replace && hash === hashOf(routeOf(location.hash))) return;
  const before = current();
  const { peek, ...list } = before.page;
  const to = routeOf(hash);
  const opens = to.kind === "ticket" || (to.kind === "page" && to.peek);
  const state = opens
    ? {
        list: hashOf(list),
        depth: before.target && !history.state?.depth ? 0 : (history.state?.depth ?? 0) + (replace ? 0 : 1),
        back: to.kind === "ticket" && (peek || history.state?.back) ? (history.state?.back ?? 0) + 1 : 0,
        y: history.state?.y ?? scrollY,
        origin: history.state?.origin ?? document.activeElement?.closest("a")?.getAttribute("href"),
        index: history.state?.index ?? listLinks().indexOf(document.activeElement as HTMLAnchorElement),
      }
    : null;
  if (replace) history.replaceState(state, "", hash);
  else history.pushState(state, "", hash);
  window.dispatchEvent(new Event("popstate"));
}

export function closeTicket() {
  if (history.state?.depth) history.go(-history.state.depth);
  else {
    const { page } = current();
    navigate(hashOf({ kind: "page", page: page.page, choices: page.choices }), true);
  }
}

const listLinks = () =>
  [...document.querySelectorAll<HTMLAnchorElement>("main a:not(.link),main .entryRow a.link[href^='#']")].filter(
    (a) => a.offsetWidth,
  );

export function useNavigation(controller: BoardController) {
  const [route, set] = useState(current);
  const [wish, setWish] = useState<Wish | undefined>(() => undefined);
  const state = wish && controller.getSnapshot();
  const onBoard = route.page.page === "board";
  const valid =
    wish &&
    state &&
    state.itemId === wish.itemId &&
    offered(ticketCommands(state, wish.itemId, onBoard, route.target?.place?.request), wish.action);
  if (wish && !valid) setWish(undefined);
  useLayoutEffect(() => {
    history.scrollRestoration = "manual";
    let before = current();
    let source = history.state;
    controller.setItemId(before.target?.name);
    // Drops the focus still waiting for its frame.
    let cancel = () => {};
    function update() {
      setWish(undefined);
      const next = current();
      const returning = before.target && !next.target && next.page.page === before.page.page;
      const origin = source?.origin;
      const y = source?.y;
      const index = source?.index ?? 0;
      // A frame overtaken by another page or a ticket would move the focus in a view it was not meant for.
      if (next.target || next.page.page !== before.page.page) cancel();
      if (next.target && !next.full && before.full) requestAnimationFrame(() => scrollTo(0, y ?? 0));
      if (returning || (!next.target && next.page.page !== before.page.page)) {
        // On a busy machine this frame is late, and a key may have moved the focus on the new page already.
        let chosen: Element | undefined;
        const choose = (e: FocusEvent) => {
          chosen = e.target as Element;
        };
        window.addEventListener("focusin", choose);
        const frame = requestAnimationFrame(() => {
          window.removeEventListener("focusin", choose);
          const kept = chosen?.isConnected ? chosen : undefined;
          const rows = listLinks();
          const row =
            returning &&
            ((rows[index]?.getAttribute("href") === origin
              ? rows[index]
              : rows.find((a) => a.getAttribute("href") === origin)) ??
              rows[Math.max(0, Math.min(index, rows.length - 1))]);
          scrollTo(0, returning ? (y ?? 0) : 0);
          // A row chosen since goes before the saved one.
          if (row && !rows.includes(kept as HTMLAnchorElement))
            row.focus({ preventScroll: row.getAttribute("href") === origin });
          // The scroll must not take the focused element out of sight.
          else if (kept) kept.scrollIntoView({ block: "nearest" });
          else document.querySelector<HTMLElement>("header h1")?.focus({ preventScroll: true });
        });
        cancel = () => {
          cancelAnimationFrame(frame);
          window.removeEventListener("focusin", choose);
        };
      }
      before = next;
      source = history.state;
      controller.setItemId(next.target?.name);
      set(next);
    }
    function click(e: MouseEvent) {
      const link = e.target instanceof Element ? e.target.closest("a") : null;
      const hash = link?.getAttribute("href");
      if (!hash?.startsWith("#") || e.defaultPrevented || e.button || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey)
        return;
      e.preventDefault();
      link?.focus({ preventScroll: true });
      navigate(hash);
    }
    window.addEventListener("popstate", update);
    window.addEventListener("click", click);
    return () => {
      cancel();
      window.removeEventListener("popstate", update);
      window.removeEventListener("click", click);
    };
  }, [controller]);
  return { ...route, setWish, pending: valid ? { action: wish.action, take: () => setWish(undefined) } : undefined };
}
