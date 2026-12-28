// Asks for the steps of the open ticket: at once, at each step of the ticket, and again and again while an agent works.
import type { Visits } from "../reads.ts";
import type { Clock, TimerHandle } from "./controller.ts";
import type { ReadResult } from "./source.ts";

/** The last answer stays when no new one comes, and is then `old`. Without any, the page says nothing. */
export type CheckpointsRead =
  { readonly state: "none" } | { readonly state: "read"; readonly visits: Visits; readonly old: boolean };

const EVERY_MS = 5_000;
/** An older factory never answers. */
const AFTER_FAILURE_MS = 60_000;

interface Around {
  readonly clock: Clock;
  readonly read: (itemId: string, receive: (answer: ReadResult<"checkpoints">) => void) => () => void;
  readonly changed: () => void;
}
export function checkpointReads({ clock, read, changed }: Around) {
  let state: CheckpointsRead = { state: "none" };
  let itemId: string | undefined;
  let step: string | undefined;
  let run: string | undefined;
  let visible = true;
  let cancel: (() => void) | undefined;
  let timer: TimerHandle | undefined;

  function stop() {
    if (timer !== undefined) clock.clearTimeout(timer);
    timer = undefined;
    cancel?.();
    cancel = undefined;
  }
  function ask() {
    stop();
    if (!visible || itemId === undefined) return;
    cancel = read(itemId, (answer) => {
      cancel = undefined;
      if (answer.ok) state = { state: "read", visits: answer.value, old: false };
      else if (state.state === "read") state = { ...state, old: true };
      if (!answer.ok || run !== undefined) timer = clock.setTimeout(ask, answer.ok ? EVERY_MS : AFTER_FAILURE_MS);
      changed();
    });
  }
  return {
    state: () => state,
    /** `step` is another one each time the ticket goes a step on. */
    follow(next: { readonly itemId?: string | undefined; readonly step?: string | undefined; readonly run?: string }) {
      if (next.itemId === itemId && next.step === step && next.run === run) return;
      if (next.itemId !== itemId) state = { state: "none" };
      ({ itemId, step, run } = next);
      ask();
    },
    setVisible(now: boolean) {
      if (now === visible) return;
      visible = now;
      if (!visible && state.state === "read") state = { ...state, old: true };
      ask();
    },
  };
}
