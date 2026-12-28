import type { BoardController } from "../controller.ts";
import { createDrafts, type DraftTarget } from "../drafts.ts";
import { isOpen } from "../presses.ts";

export const words = createDrafts();

// Receipts can arrive long after the ticket closed. Apply each once, before the next render.
export function followDrafts(controller: BoardController) {
  let project: string | undefined;
  let handled = new Set<string>();
  let open = new Map<string, { target: DraftTarget; text: string }>();
  window.addEventListener("pagehide", words.clear);
  controller.subscribe(() => {
    const { connection, sent } = controller.getSnapshot();
    const id = connection.state === "shown" ? connection.board.projectId : undefined;
    if (project !== id) {
      words.clear();
      open.clear();
    }
    project = id;
    if (!id) return;
    const done = new Set<string>();
    const waiting: typeof open = new Map();
    for (const { commandId, action, outcome } of Object.values(sent)) {
      open.delete(commandId);
      if ("text" in action && isOpen({ outcome }))
        waiting.set(commandId, { target: { ...action, projectId: id }, text: action.text });
      if ("text" in action && outcome !== "sending" && outcome.state === "done") {
        done.add(commandId);
        if (!handled.has(commandId)) words.confirmed({ ...action, projectId: id }, action.text);
      }
    }
    // What was open and is gone: the owner stopped waiting for it.
    for (const { target, text } of open.values()) words.unsettled(target, text);
    open = waiting;
    handled = done;
  });
}
