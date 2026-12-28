import type { BoardController, BoardSnapshot } from "../controller.ts";
import { createDrafts } from "../drafts.ts";
import { createStopped } from "./stopped.ts";

export const words = createDrafts();
export const stopped = createStopped();

// Receipts can arrive long after the ticket closed. Apply each once, before the next render.
export function followDrafts(controller: BoardController) {
  let project: string | undefined;
  let handled = new Set<string>();
  let before: BoardSnapshot["sent"] = {};
  // Stopped instructions are forgotten whenever the drafts are.
  function clear() {
    words.clear();
    stopped.clear();
    before = {};
  }
  window.addEventListener("pagehide", clear);
  controller.subscribe(() => {
    const { connection, sent } = controller.getSnapshot();
    const id = connection.state === "shown" ? connection.board.projectId : undefined;
    if (project !== id) clear();
    project = id;
    if (!id) return;
    stopped.follow(id, before, sent);
    before = sent;
    const done = new Set<string>();
    for (const { commandId, action, outcome } of Object.values(sent)) {
      if ("text" in action && outcome !== "sending" && outcome.state === "done") {
        done.add(commandId);
        if (!handled.has(commandId)) words.confirmed({ ...action, projectId: id }, action.text);
      }
    }
    handled = done;
  });
}
