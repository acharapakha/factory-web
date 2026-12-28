import { useEffect, useState } from "react";
import type { BoardController } from "../../controller.ts";
import type { ReadValues } from "../../source.ts";

// The panel is keyed by its record. Renew it with each board and retire the confirmation on failure.
// Keep the text in place during the read so a refresh doesn't move the owner's place.
export function useDetail<K extends "step" | "manual" | "research">(
  controller: BoardController,
  kind: K,
  id: string,
  asOf: string,
) {
  const [answer, set] = useState<{ at: string; value: ReadValues[K] | null }>();
  useEffect(
    () =>
      controller.readDetail({ kind, id }, (result) => {
        set({ at: asOf, value: result.ok ? result.value : null });
      }),
    [controller, kind, id, asOf],
  );
  return { detail: answer?.value, current: answer?.at === asOf };
}
