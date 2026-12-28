import { type Command, type Context, type Prefix, type Scope, shortcutOf } from "../../shortcuts.ts";

const editor = "input,textarea,select,[contenteditable],[role=textbox]";

export function available(node: HTMLElement) {
  return (
    node.isConnected &&
    !node.matches(":disabled,[aria-disabled=true]") &&
    !node.closest("[inert],[hidden]") &&
    (node.matches("aside a.nav[href^='#']") || node.checkVisibility({ visibilityProperty: true }))
  );
}

/** The page a link opens. A sidebar link may carry choices, such as a range, and still means its page. */
export function pageName(link: HTMLElement) {
  const address = link.getAttribute("href")?.slice(1);
  return link.closest("aside") ? address?.split("?")[0] : address;
}

function shown(root: ParentNode, selector: string) {
  return [...root.querySelectorAll<HTMLElement>(selector)].filter(available);
}

// The scope changes the destination, but the shortcut stays with the page.
export function pageName(link: Element) {
  return link
    .getAttribute("href")
    ?.slice(1)
    .replace(/\?all=1$/, "");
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
      put(`go-${pageName(a)}` as Command, a);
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
    ...(active?.closest(editor)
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
  // Not on focus: a page that has just opened takes it, perhaps between G and its letter.
  const reset = () => {
    prefix = undefined;
  };
  // If a field with unsent words disappears in the middle of a word, its letters mean nothing until a gap in typing.
  let last: Element | undefined;
  let until = 0;
  function pointer() {
    last = undefined;
    reset();
  }
  function guard(event: KeyboardEvent) {
    // These leave a field on purpose.
    if (event.key === "Escape" || event.key === "Tab") {
      last = undefined;
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const now = performance.now();
    const field = document.activeElement?.closest("textarea");
    if (last && !last.isConnected && !document.activeElement?.closest(editor) && now < until) {
      if (event.key.length > 1) return;
      event.preventDefault();
      event.stopPropagation();
      reset();
    } else last = field ?? undefined;
    until = now + 600;
  }
  function handle(event: KeyboardEvent) {
    if (
      (document.activeElement?.closest(editor) && !document.activeElement.matches(".instruction textarea")) ||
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
    if (result.command === "dismiss" && context.target === "editor")
      document.querySelector<HTMLElement>(".ticket h1")?.focus({ preventScroll: true });
    else if (node && result.command) operate(result.command, node);
  }
  window.addEventListener("pointerdown", pointer, true);
  window.addEventListener("keydown", guard, true);
  window.addEventListener("keydown", handle);
  window.addEventListener("popstate", reset);
  return () => {
    window.removeEventListener("pointerdown", pointer, true);
    window.removeEventListener("keydown", guard, true);
    window.removeEventListener("keydown", handle);
    window.removeEventListener("popstate", reset);
  };
}
