// Asks for the steps of the open ticket: at once, at each step of the ticket, and again and again while an agent works.
import type { Visits } from "../reads.ts";
import type { Clock, TimerHandle } from "./controller.ts";
import type { ReadResult } from "./source.ts";

/** The last successful answer stays when a read fails, and is then `old`. */
export type CheckpointsRead =
  | { readonly state: "none" | "unreadable" }
  | {
      readonly state: "read";
      readonly visits: Visits;
      readonly old: boolean;
      readonly failed?: true;
      readonly at?: string;
      readonly over?: true;
    };

const EVERY_MS = 5_000;
/** An older factory never answers. */
const AFTER_FAILURE_MS = 60_000;

interface Around {
  readonly clock: Clock;
  readonly read: (itemId: string, receive: (answer: ReadResult<"checkpoints">) => void) => () => void;
  readonly kept: (itemId: string) => Extract<ReadResult<"checkpoints">, { ok: true }> | undefined;
  readonly changed: () => void;
}
export function checkpointReads({ clock, read, kept, changed }: Around) {
  let state: CheckpointsRead = { state: "none" };
  let itemId: string | undefined;
  let step: string | undefined;
  let run: string | undefined;
  let over = false;
  let restored = false;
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
      if (answer.ok) state = { state: "read", visits: answer.value, at: answer.at, old: false };
      else state = state.state === "read" ? { ...state, old: true, failed: true } : { state: "unreadable" };
      if (!over && (!answer.ok || run !== undefined))
        timer = clock.setTimeout(ask, answer.ok ? EVERY_MS : AFTER_FAILURE_MS);
      changed();
    });
  }
  return {
    state: (): CheckpointsRead => (over && state.state === "read" ? { ...state, over: true } : state),
    /** `step` is another one each time the ticket goes a step on. */
    follow(next: {
      readonly itemId?: string | undefined;
      readonly step?: string | undefined;
      readonly run: string | undefined;
      readonly over: boolean;
      readonly restored: boolean;
    }) {
      if (
        next.itemId === itemId &&
        next.step === step &&
        next.run === run &&
        next.over === over &&
        next.restored === restored
      )
        return;
      if (next.itemId !== itemId) {
        const saved = next.itemId === undefined ? undefined : kept(next.itemId);
        state = saved ? { state: "read", visits: saved.value, at: saved.at, old: true } : { state: "none" };
      }
      ({ itemId, step, run, over, restored } = next);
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
