import { type Command, type Context, type Prefix, type Scope, shortcutOf } from "../../shortcuts.ts";

export function available(node: HTMLElement) {
  return (
    node.isConnected &&
    !node.matches(":disabled,[aria-disabled=true]") &&
    !node.closest("[inert],[hidden]") &&
    node.checkVisibility({ visibilityProperty: true })
  );
}

function shown(root: ParentNode, selector: string) {
  return [...root.querySelectorAll<HTMLElement>(selector)].filter(available);
}

// Use the controls on screen, including their native focus and Enter behaviour.
export function here() {
  const ticket = document.querySelector<HTMLElement>(".ticket[open]");
  const root = ticket ?? document;
  const active = document.activeElement;
  const controls = new Map<Command, HTMLElement>();
  function put(command: Command, node?: HTMLElement | null) {
    if (node && available(node)) controls.set(command, node);
  }
  function one(command: Command, selector: string) {
    put(command, root.querySelector<HTMLElement>(selector));
  }
  let scope: Scope = "page";
  if (!ticket?.matches(".peek")) {
    for (const a of shown(document, "main a.link[href^='#'],aside a[href^='#']"))
      put(`go-${a.getAttribute("href")?.slice(1)}` as Command, a);
  }
  for (const button of shown(root, "[data-command]")) put(button.dataset.command as Command, button);
  if (ticket) {
    scope = ticket.matches(".peek") ? "peek" : "ticket";
    const files = shown(ticket, ".review nav a");
    if (files.length) {
      scope = "files";
      const file = files.findIndex((a) => a.hasAttribute("aria-current"));
      put("previous-file", files[file - 1]);
      put("next-file", files[file + 1]);
    }
    one("instruct", ".instruction textarea");
    one("approve", '[data-key="a"]');
    one("send-back", '[data-key="s"]');
    put("dismiss", controls.get("back"));
    if (active?.matches(".instruction textarea")) one("submit", ".composer button[data-send]");
  } else {
    one("filter-board", ".projectBoard input[type=search]");
    const columns = shown(document, ".lane").filter((col) => col.querySelector(".entryRow"));
    const column = Math.max(
      0,
      columns.findIndex((col) => col.contains(active)),
    );
    const list = (parent: ParentNode) => shown(parent, ".entryRow");
    const rows = columns[column]
      ? list(columns[column])
      : document.querySelector(".projectBoard")
        ? list(document)
        : shown(document, "main a[href*='peek=']");
    if (rows.length) {
      scope = columns.length > 1 ? "columns" : "rows";
      const row = rows.findIndex((r) => r.contains(active));
      function focusable(r?: HTMLElement) {
        return r?.querySelector<HTMLElement>("a.face,button:enabled") ?? r?.querySelector<HTMLElement>("a[href]") ?? r;
      }
      function adjacent(col?: HTMLElement) {
        if (!col) return;
        const entries = list(col);
        return focusable(entries[Math.max(0, Math.min(row, entries.length - 1))]);
      }
      put("previous-column", adjacent(columns[column - 1]));
      put("next-column", adjacent(columns[column + 1]));
      put("previous-row", focusable(rows[row < 0 ? 0 : row - 1]));
      put("next-row", focusable(rows[row + 1]));
      const selected = focusable(rows[row]);
      if (selected?.matches("a,button")) put("inspect", selected);
    }
  }
  const context: Context = {
    scope,
    allowed: new Set(controls.keys()),
    ...(active?.closest("input,textarea,select,[contenteditable],[role=textbox]")
      ? { target: "editor" }
      : active?.closest("button,a,summary,[role=button]")
        ? { target: "control" }
        : {}),
  };
  return { scope, controls, context };
}

export function operate(command: Command, node: HTMLElement) {
  if (!available(node)) return;
  if (node.matches("input,textarea") || command.endsWith("-column") || command.endsWith("-row")) node.focus();
  else node.click();
}

export function listen() {
  let prefix: Prefix | undefined;
  const reset = () => {
    prefix = undefined;
  };
  function handle(event: KeyboardEvent) {
    if (
      (document.activeElement?.closest("input,textarea,select,[contenteditable],[role=textbox]") &&
        !document.activeElement.matches(".instruction textarea")) ||
      event.isComposing ||
      event.defaultPrevented ||
      document.querySelector("dialog[open]:not(.ticket),.choices:popover-open,[role=menu]:popover-open") ||
      document.activeElement?.closest("[role=menu]")
    ) {
      prefix = undefined;
      return;
    }
    const { context, controls } = here();
    const result = shortcutOf(event, context, prefix, performance.now());
    prefix = result.prefix;
    if (result.preventDefault) event.preventDefault();
    const node = result.command && controls.get(result.command);
    if (node && result.command) operate(result.command, node);
  }
  window.addEventListener("keydown", handle);
  window.addEventListener("popstate", reset);
  window.addEventListener("focusin", reset);
  return () => {
    window.removeEventListener("keydown", handle);
    window.removeEventListener("popstate", reset);
    window.removeEventListener("focusin", reset);
  };
}
