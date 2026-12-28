// Instructions that the owner stopped waiting for. The factory may have them already, so the ticket says so until the
// owner dismisses it. It is about the ticket and no draft. Pure, and only in memory.
import { isOpen, type Sent } from "../presses.ts";

interface Stopped {
  /** Of the command, so the same words stopped twice are two. */
  readonly id: string;
  readonly projectId: string;
  readonly itemId: string;
  readonly text: string;
}
type Presses = Readonly<Record<string, Sent>>;

export function createStopped() {
  const all = new Map<string, Stopped>();
  return {
    /** The presses of one project before and after a change. An open one that is gone was left unsettled. */
    follow(projectId: string, before: Presses, after: Presses) {
      const present = new Set(Object.values(after).map(({ commandId }) => commandId));
      for (const { commandId: id, action, outcome } of Object.values(before))
        if (action.kind === "instruct" && isOpen({ outcome }) && !present.has(id))
          all.set(id, { id, projectId, itemId: action.itemId, text: action.text });
    },
    of: (projectId: string, itemId: string): readonly Stopped[] =>
      [...all.values()].filter((each) => each.projectId === projectId && each.itemId === itemId),
    dismiss(id: string) {
      all.delete(id);
    },
    clear() {
      all.clear();
    },
  };
}
