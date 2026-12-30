// What a key means where the owner is. Pure: it reads no page and no clock, and it only names a command. Whoever calls
// it carries the command out with the same eligible operation as the button, and allows only what that button allows.

export type Scope = "page" | "rows" | "columns" | "ticket" | "peek" | "files" | "editor" | "modal";

export type Command =
  | "go-overview"
  | "go-inbox"
  | "go-board"
  | "go-agents"
  | "go-analytics"
  | "go-system"
  | "go-settings"
  | "next-row"
  | "previous-row"
  | "inspect"
  | "next-column"
  | "previous-column"
  | "next-file"
  | "previous-file"
  | "filter-board"
  | "help"
  | "commands"
  | "tab-activity"
  | "tab-live"
  | "tab-changes"
  | "tab-metrics"
  | "tab-chat"
  | "instruct"
  | "back"
  | "approve"
  | "send-back"
  | "submit"
  | "dismiss";

/** What of a keyboard event counts. */
export interface Key {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly repeat: boolean;
  readonly isComposing: boolean;
  readonly defaultPrevented: boolean;
}

export interface Context {
  /** The innermost active place. A confirmation or a palette above another place is `modal`. */
  readonly scope: Scope;
  /** What has the focus, if it takes keys itself: a field or editable content, or a button, link or the like. */
  readonly target?: "editor" | "control";
  /** What can be done in this place now. */
  readonly allowed: ReadonlySet<Command>;
}

export interface Binding {
  /** `G O` is one key after the other. `Mod` is Ctrl or Cmd. */
  readonly keys: string;
  readonly scope: Scope;
  readonly command: Command;
}

/** A `G` that waits for its second key. */
export interface Prefix {
  readonly scope: Scope;
  readonly expiresAt: number;
}

export interface ShortcutResult {
  readonly command?: Command;
  readonly prefix?: Prefix;
  readonly preventDefault: boolean;
}

const WAIT_MS = 1400;
const FIRST = "G";

const TICKET: readonly Scope[] = ["ticket", "peek", "files"];
const BROWSE: readonly Scope[] = ["page", "rows", "columns", ...TICKET];
const LIST: readonly Scope[] = ["rows", "columns"];
const FORM: readonly Scope[] = [...BROWSE, "editor", "modal"];

/** For the keys that work and for the help that shows them. */
const TABLE: readonly (readonly [keys: string, command: Command, scopes: readonly Scope[]])[] = [
  ["G O", "go-overview", BROWSE],
  ["G I", "go-inbox", BROWSE],
  ["G B", "go-board", BROWSE],
  ["G A", "go-agents", BROWSE],
  ["G N", "go-analytics", BROWSE],
  ["G Y", "go-system", BROWSE],
  ["G S", "go-settings", BROWSE],
  ["J", "next-row", LIST],
  ["K", "previous-row", LIST],
  ["Enter", "inspect", LIST],
  ["H", "previous-column", ["columns"]],
  ["L", "next-column", ["columns"]],
  ["H", "previous-file", ["files"]],
  ["L", "next-file", ["files"]],
  ["/", "filter-board", BROWSE],
  ["?", "help", BROWSE],
  ["Mod+K", "commands", BROWSE],
  ["1", "tab-activity", TICKET],
  ["2", "tab-live", TICKET],
  ["T", "tab-live", TICKET],
  ["3", "tab-changes", TICKET],
  ["4", "tab-metrics", TICKET],
  ["5", "tab-chat", TICKET],
  ["I", "instruct", TICKET],
  ["U", "back", TICKET],
  ["A", "approve", TICKET],
  ["S", "send-back", TICKET],
  ["Mod+Enter", "submit", FORM],
  ["Escape", "dismiss", FORM],
];

/** A field has its own keys, also in a place that is not an editor. A dialog stays the place of its fields. */
const placeOf = ({ scope, target }: Context): Scope => (target === "editor" && scope !== "modal" ? "editor" : scope);

/** The keys that work in this place now. */
export function shortcutsFor(context: Context): readonly Binding[] {
  const scope = placeOf(context);
  const { target, allowed } = context;
  return TABLE.flatMap(([keys, command, scopes]) => {
    if (!scopes.includes(scope) || !allowed.has(command)) return [];
    // A field takes all but these, and a focused control has its own Enter.
    if (target === "editor" && command !== "submit" && command !== "dismiss") return [];
    if (target === "control" && keys.endsWith("Enter")) return [];
    return [{ keys, scope, command }];
  });
}

/** The key as the table writes it. Undefined with modifiers that mean something else. */
function nameOf({ key, ctrlKey, metaKey, altKey, shiftKey }: Key): string | undefined {
  const name = key.length === 1 ? key.toUpperCase() : key;
  if (altKey || (ctrlKey && metaKey)) return undefined;
  if (ctrlKey || metaKey) return shiftKey ? undefined : `Mod+${name}`;
  return shiftKey && name !== "?" && name !== "/" ? undefined : name;
}

/** Pressed on the way to another key. */
const MODIFIERS = ["Shift", "Control", "Meta", "Alt", "AltGraph", "CapsLock"];

/** What a key means, given the `G` that may wait. The caller keeps the returned prefix for the next key, or none. */
export function shortcutOf(key: Key, context: Context, prefix: Prefix | undefined, now: number): ShortcutResult {
  const none = { preventDefault: false };
  if (key.isComposing || key.defaultPrevented) return none;
  const waits =
    prefix && prefix.scope === context.scope && now < prefix.expiresAt && context.target !== "editor"
      ? prefix
      : undefined;
  // Neither is a new key, so what waits goes on waiting.
  if (key.repeat || MODIFIERS.includes(key.key)) return waits ? { ...none, prefix: waits } : none;
  const name = nameOf(key);
  if (name === undefined) return none;
  const bindings = shortcutsFor(context);
  const run = (keys: string) => bindings.find((binding) => binding.keys === keys)?.command;

  // A chord is never the second key of a sequence.
  if (waits && !name.startsWith("Mod+")) {
    const command = run(`${FIRST} ${name}`);
    if (command) return { command, preventDefault: true };
    // It is used up and means nothing else. Keys like Tab still move the focus.
    const own = name === "Enter" && context.target === "control";
    return { preventDefault: !own && (name.length === 1 || name === "Enter" || name === "Escape") };
  }
  if (name === FIRST && bindings.some((binding) => binding.keys.startsWith(`${FIRST} `)))
    return { prefix: { scope: context.scope, expiresAt: now + WAIT_MS }, preventDefault: true };
  const command = run(name);
  return command ? { command, preventDefault: true } : none;
}
