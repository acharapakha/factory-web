import { failureText } from "@acharapakha/factory-client/words";
import type { Board } from "../../../reads.ts";
import type { BoardSnapshot } from "../../controller.ts";
import { pageOf } from "../../filters.ts";
import type { LaneRow, Lanes } from "../../lanes.ts";
import { syncTiming } from "../../queue-rules.ts";
import { trackerName } from "../../queue-view.ts";
import { hashOf } from "../../routes.ts";
import { age, capacity, clock } from "../../view.ts";
import { boardRoute, type ListRoute } from "../navigation.ts";
import { Notice } from "../ui/controls.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import { batchLanes, labels, olderNotice, trackerOf } from "./model.ts";

export function Queue({
  board,
  state,
  coverage,
  fresh,
  paused,
  retry,
}: {
  board: Board;
  state: BoardSnapshot;
  coverage: Lanes["coverage"];
  fresh: boolean;
  paused: boolean;
  retry: () => void;
}) {
  const { admission: a } = board;
  const { queue, now } = state;
  const tracker = trackerOf(board, queue);
  const { answer, failure } = tracker ?? {};
  const { source, busy, later } = syncTiming(board.projectId, queue, now);
  const name = source ? trackerName(source) : "Tracker";
  const unrenewed = !!tracker && queue.readAt === undefined && !queue.failed;
  const old =
    queue.failed || (!!queue.queue && !tracker) || failure || (!unrenewed && answer && !coverage.queue?.current);
  const older = coverage.work.older ? olderNotice(board.items.length, coverage.work.openElsewhere) : undefined;
  return (
    <>
      <div className="row wrap admission small" data-paused={paused || undefined}>
        {a ? (
          <>
            <b>{capacity(a)}</b>
            <span>{a.mode === "auto" ? "Automatic" : "Manual"} starts</span>
            {a.draining && !paused && <b className="orange">No new starts</b>}
          </>
        ) : (
          <span>Capacity and start mode unknown</span>
        )}
        {paused && <b className="paused">Paused until the factory has updated</b>}
        <span>By priority, then oldest first</span>
        <span className="grow" />
        {!queue.queue && !queue.failed ? (
          <Skeleton shape="control" />
        ) : tracker && !source && !queue.failed ? (
          "No readable tracker"
        ) : (
          <span className={unrenewed && fresh ? "row wrap old" : "row wrap"}>
            {source && answer && !old && (
              <span>
                {name} · {unrenewed && fresh ? `As of ${clock(queue.savedAt ?? answer.at)}` : age(answer.at, now)}
              </span>
            )}
            {!answer && !old && !busy && (
              <span>
                No tracker answer yet{unrenewed && fresh && queue.savedAt && ` · As of ${clock(queue.savedAt)}`}
              </span>
            )}
            {old && unrenewed && fresh && queue.savedAt && <span>As of {clock(queue.savedAt)}</span>}
            {later && !busy && <span>Try again at {clock(later)}</span>}
            <button type="button" disabled={busy || !!later || !fresh || unrenewed} onClick={retry}>
              {busy ? "Syncing…" : old ? "Retry" : `Sync ${name}`}
            </button>
          </span>
        )}
      </div>
      {old && (
        <Notice>
          {failure
            ? `${name} gave no usable answer at ${clock(failure.at)}. ${failureText(failure.reason)}`
            : queue.failed
              ? "Queue unavailable."
              : "Queue out of date."}{" "}
          {answer ? `Last successful sync ${clock(answer.at)} (${age(answer.at, now)}).` : "No previous answer."} You
          can't start work here until the queue is read again.
        </Notice>
      )}
      {coverage.queue?.complete === false && <Notice>{name} returned only part of the list.</Notice>}
      {older && <Notice>{older}</Notice>}
    </>
  );
}

export function Blockers({
  row,
  rows,
  base,
  plain = false,
}: {
  row: LaneRow;
  rows: readonly LaneRow[];
  base: ListRoute;
  plain?: boolean;
}) {
  const t = row.tracker;
  if (!t || t.state === "ready" || t.state === "was_ready") return null;
  return (
    <div className="blockers small">
      {t.circle.length > 0 && <b>Circular dependency · {t.circle.join(", ")}</b>}
      {!t.blockers.length && "Dependencies disagree. Check the tracker."}
      {t.blockers.map((b) => {
        const target = rows.find((r) => r.key === b.key);
        const taken = target?.state === "taken_over";
        const lane = target?.lane ?? "queue";
        const href = target?.itemId
          ? hashOf({ ...base, peek: { name: target.itemId, tab: 0 } })
          : hashOf({
              ...boardRoute,
              choices: {
                lane,
                [`batch${batchLanes.indexOf(lane)}`]: String(
                  pageOf(
                    rows.filter((r) => r.lane === lane && !r.folded),
                    0,
                    target?.id,
                  ).page,
                ),
              },
            });
        return (
          <div key={b.key}>
            Blocked by{" "}
            {target && !plain ? (
              <a
                className="link"
                href={href}
                onClick={(e) => {
                  if (target.itemId || e.button || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
                  const el = document.getElementById(target.id);
                  if (el?.offsetWidth) {
                    e.preventDefault();
                    el.focus();
                  } else requestAnimationFrame(() => document.getElementById(target.id)?.focus());
                }}
              >
                {b.key}
              </a>
            ) : (
              b.key
            )}{" "}
            · {taken ? labels.taken_over : b.says}
            {taken && b.state === "look" && ` · ${b.says}`}
          </div>
        );
      })}
    </div>
  );
}
