import {
  type BoardController,
  type Clock,
  LIVE_EVERY_MS,
  LIVE_OLD_MS,
  type Live,
  RUN_OVER,
  realClock,
  type TimerHandle,
} from "../../controller.ts";
import { liveOf } from "../../live.ts";
import { withoutSaid } from "../../run-state.ts";

/** Prefer work still under way over earlier calls. Private turn output belongs on the ticket. */
export function activityText(live: Live | undefined) {
  if (live?.state === "unreadable") return "Activity unavailable · Retrying";
  if (live?.state !== "read") return undefined;
  const { activity } = live;
  if (RUN_OVER.includes(activity.phase)) return "Waiting for a board update";
  if (activity.freshness === "finished") return "This turn is over.";
  const view = liveOf({ ...live, old: false });
  if (!view?.actions.length) return view?.note ?? view?.head;
  const now = view.actions.filter((a) => a.state === "now");
  const past = view.actions.filter((a) => a.state !== "now");
  return [...past, ...now]
    .slice(-2)
    .map((a) => a.text)
    .join("\n");
}

interface Watch {
  cancel?: (() => void) | undefined;
  next?: TimerHandle | undefined;
  expires?: TimerHandle | undefined;
}

/** What was read last, as it was. The board has no newer answer either, and the page says from when it is. */
export const asRead = (live: ReadonlyMap<string, Live>): ReadonlyMap<string, Live> =>
  new Map([...live].flatMap(([id, each]) => (each.state === "read" ? [[id, { ...each, old: false }]] : [])));

/**
 * Returning runs join the back of the queue. A slow answer occupies only its own place. `lost` hears when answers stop.
 */
export function activityList(
  read: BoardController["readActivity"],
  publish: (answers: ReadonlyMap<string, Live>) => void,
  clock: Clock = realClock,
  lost: () => void = () => {},
  /** What was read before. Whoever keeps it finds it again after another page. */
  answers = new Map<string, Live>(),
) {
  const watches = new Map<string, Watch>();
  const ready = new Set<string>();
  let pending = 0;

  function pump() {
    for (const id of ready) {
      if (pending >= 6) break;
      ready.delete(id);
      const watch = watches.get(id);
      if (!watch) continue;
      pending++;
      const at = clock.now();
      watch.cancel = read(id, (result) => {
        pending--;
        watch.cancel = undefined;
        if (watch.expires !== undefined) clock.clearTimeout(watch.expires);
        const previous = answers.get(id);
        const activity = result.ok && result.value.runId === id ? result.value : undefined;
        if (activity) {
          const left = at + LIVE_OLD_MS - clock.now();
          const summary = withoutSaid(activity);
          answers.set(id, { state: "read", activity: summary, old: left <= 0 });
          if (left > 0)
            watch.expires = clock.setTimeout(() => {
              answers.set(id, { state: "read", activity: summary, old: true });
              publish(new Map(answers));
            }, left);
        } else {
          if (previous?.state === "read" && !previous.old) lost();
          answers.set(id, previous?.state === "read" ? { ...previous, old: true } : { state: "unreadable" });
        }
        if (!activity || !RUN_OVER.includes(activity.phase)) {
          watch.next = clock.setTimeout(() => {
            watch.next = undefined;
            ready.add(id);
            pump();
          }, LIVE_EVERY_MS);
        }
        publish(new Map(answers));
        pump();
      });
    }
  }

  return (ids: readonly string[], paused = false) => {
    const wanted = new Set(ids);
    for (const [id, watch] of watches) {
      if (!paused && wanted.has(id)) continue;
      if (watch.cancel) {
        watch.cancel();
        pending--;
      }
      if (watch.next !== undefined) clock.clearTimeout(watch.next);
      if (watch.expires !== undefined) clock.clearTimeout(watch.expires);
      watches.delete(id);
      ready.delete(id);
    }
    // Keep the role and turn behind a peek, including while the first runs answer on return.
    let changed = false;
    for (const [id, value] of answers) {
      if (!wanted.has(id)) answers.delete(id);
      else if (paused && value.state === "read" && !value.old) {
        answers.set(id, { ...value, old: true });
        changed = true;
      }
    }
    if (changed) publish(new Map(answers));
    if (paused) return;
    for (const id of wanted) {
      const watch = watches.get(id);
      if (watch) {
        // A terminal answer pauses reads only while it can overrule the board.
        const last = answers.get(id);
        if (watch.cancel || watch.next !== undefined || last?.state !== "read" || !last.old) continue;
      } else watches.set(id, {});
      ready.add(id);
    }
    pump();
  };
}
