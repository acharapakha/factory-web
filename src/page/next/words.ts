import type { BoardController } from "../controller.ts";
import { createDrafts } from "../drafts.ts";

export const words = createDrafts();

// Receipts can arrive long after the ticket closed. Apply each once, before the next render.
export function followDrafts(controller: BoardController) {
  let project: string | undefined;
  let handled = new Set<string>();
  window.addEventListener("pagehide", words.clear);
  controller.subscribe(() => {
    const { connection, sent } = controller.getSnapshot();
    const id = connection.state === "shown" ? connection.board.projectId : undefined;
    if (project !== id) words.clear();
    project = id;
    if (!id) return;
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
