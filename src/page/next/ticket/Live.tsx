import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { type BoardController, type Live as LiveState, RUN_OVER } from "../../controller.ts";
import { findIn, hitAfter, moveHit } from "../../find.ts";
import { useFollow } from "../../follow.ts";
import { liveOf } from "../../live.ts";
import { Icon } from "../ui/Icon.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import { LatestCommand } from "./LatestCommand.tsx";
import { type Answer, advance, type Line, outputOf } from "./output.ts";

export default function Live({ live, controller }: { live: LiveState; controller: BoardController }) {
  if (live.state === "loading") return <Skeleton shape="bars" count={6} />;
  if (live.state !== "read") {
    const view = liveOf(live);
    return (
      <p>
        {view?.head} {view?.note}
      </p>
    );
  }
  const { runId, generation, turn, phase } = live.activity;
  const runKey = JSON.stringify([runId, generation]);
  return (
    <>
      <LatestCommand
        key={runKey}
        controller={controller}
        runId={runId}
        runKey={runKey}
        turn={turn}
        active={!RUN_OVER.includes(phase)}
      />
      <Output live={live} />
    </>
  );
}

function useSearch(turn: string, lines: readonly Line[]) {
  const [query, search] = useState("");
  const found = useMemo(() => findIn(lines, query), [lines, query]);
  const [last, select] = useState({ turn, query, found, current: found.hits.at(-1) });
  const current =
    last.found === found
      ? last.current
      : last.query === query && last.turn === turn
        ? hitAfter(last.found, found, last.current)
        : found.hits.at(-1);
  if (last.found !== found) select({ turn, query, found, current });
  return { query, search, found, current, select };
}

// Some phone keyboards shrink only the visual viewport. Keep the existing dock above the keyboard.
function useKeyboard(ref: React.RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const ticket = ref.current?.closest("dialog");
    const viewport = window.visualViewport;
    if (!ticket || !viewport) return;
    const fit = () => {
      const bottom = viewport.offsetTop + viewport.height;
      ticket.style.height = viewport.scale === 1 && bottom < innerHeight ? `${bottom}px` : "";
    };
    fit();
    viewport.addEventListener("resize", fit);
    viewport.addEventListener("scroll", fit);
    return () => {
      viewport.removeEventListener("resize", fit);
      viewport.removeEventListener("scroll", fit);
      ticket.style.height = "";
    };
  }, [ref]);
}

function Output({ live }: { live: Answer }) {
  const { runId, generation, said } = live.activity;
  const turn = JSON.stringify([runId, generation, live.activity.turn]);
  const [kept, keep] = useState({ turn, said });
  const [paused, pause] = useState<ReturnType<typeof advance>>();
  /** A hit is being read, so its place stays, also at the end. */
  const [held, hold] = useState(false);
  const [atEnd, end] = useState(true);
  if (kept.turn !== turn) {
    keep({ turn, said });
    pause(undefined);
    hold(false);
  } else if (said !== null && said !== kept.said) keep({ turn, said });
  const output = useMemo(
    () => ({ turn, ...outputOf(live, kept.turn === turn ? kept.said : undefined) }),
    [live, kept, turn],
  );
  const { lines } = output;
  const [selected, freeze] = useState<typeof output>();
  if (selected && (said === undefined || said?.state === "withheld" || said?.state === "unavailable"))
    freeze(undefined);
  const display = selected ?? output;
  const { head, activityNote, note } = display.turn === turn ? output : display;
  // Keep the selected words, but let a call end in place.
  const shown = useMemo(() => {
    if (!selected) return lines;
    return selected.lines.map((line) => {
      if (line.state !== "now") return line;
      const call = selected.turn === turn && lines.find(({ key }) => key === line.key);
      return call || { ...line, state: "problem" as const, text: "The outcome of this call is unknown." };
    });
  }, [selected, lines, turn]);
  const { query, search, found, current, select } = useSearch(display.turn, shown);
  const { hits, pieces } = found;
  const { ref, left, onScroll } = useFollow(display.turn, display.lines, held);
  useKeyboard(ref);
  /** Where the page stood when the newest line was last put in sight. */
  const placed = useRef<number>(undefined);
  /** The owner chose a hit that isn't shown yet. A hit that changes by itself moves nothing. */
  const chose = useRef(false);
  /** Known at once, while `paused` waits for the next drawing. */
  const follows = useRef(true);
  // Keep the same DOM lines from mouse down through copying, even after they leave the rolling window.
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    let down = false;
    const update = (event: Event) => {
      if (event.type === "mousedown") down = true;
      if (event.type === "mouseup") down = false;
      const selection = window.getSelection();
      const inside = selection && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(box);
      freeze(down || inside ? display : undefined);
    };
    box.addEventListener("mousedown", update);
    document.addEventListener("mouseup", update);
    document.addEventListener("selectionchange", update);
    return () => {
      box.removeEventListener("mousedown", update);
      document.removeEventListener("mouseup", update);
      document.removeEventListener("selectionchange", update);
    };
  }, [ref, display]);
  // Lines that go can leave nothing to scroll, and then no scroll event comes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only new lines change the count
  useLayoutEffect(() => {
    pause((before) => before && advance(lines, before));
    settle(held);
  }, [lines, selected]);
  // A cached tab can mount inside a dialog that hasn't opened yet.
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const size = new ResizeObserver(() => {
      if (!follows.current || box.scrollTop !== left.current) return;
      box.scrollTop = box.scrollHeight;
      left.current = box.scrollTop;
      // A short window can have the newest line below its edge. A reader who scrolled the page keeps their place.
      const page = box.closest(".reading");
      if (page && box.clientHeight && (placed.current ?? page.scrollTop) === page.scrollTop) {
        box.parentElement?.scrollIntoView({ block: "nearest" });
        placed.current = page.scrollTop;
      }
    });
    size.observe(box);
    return () => size.disconnect();
  }, [ref, left]);
  function settle(held: boolean) {
    const there = onScroll();
    end(there);
    follows.current = there && !held && !selected;
    if (follows.current) pause(undefined);
    else pause((before) => before ?? advance(lines));
  }
  function scrolled() {
    const stays = held && ref.current?.scrollTop === left.current;
    hold(stays);
    settle(stays);
  }
  function latest() {
    const box = ref.current;
    if (!box) return;
    if (selected) window.getSelection()?.removeAllRanges();
    box.scrollTop = box.scrollHeight;
    box.focus({ preventScroll: true });
    hold(false);
    settle(false);
  }
  function move(by: 1 | -1) {
    const next = moveHit(found, current, by);
    if (next === current) showHit();
    else {
      chose.current = true;
      select({ turn: display.turn, query, found, current: next });
    }
  }
  function showHit() {
    // At once: until the page knows that the reader left the end, the size observer brings them back to it.
    const hit = centerHit(ref.current);
    hold(hit);
    settle(hit);
  }
  // Move only the output, never the ticket around it. A refresh with the same hit leaves the reader in place.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a query can change without moving the start of the hit
  useLayoutEffect(() => {
    if (chose.current) showHit();
    chose.current = false;
  }, [current, query]);
  const running = !live.old && live.activity.freshness === "running";
  return (
    <div className="console">
      <div className="row wrap">
        <strong className="grow">{head}</strong>
        {selected ? <span>Output paused</span> : running && <span className="signal">● Live</span>}
      </div>
      {activityNote && <p>{activityNote}</p>}
      {note && <p>{note}</p>}
      <div className="row searchOutput">
        <input
          type="search"
          aria-label="Search output"
          placeholder="Search output"
          autoComplete="off"
          spellCheck={false}
          className="grow"
          value={query}
          onChange={(e) => {
            chose.current = true;
            search(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              move(e.shiftKey ? -1 : 1);
            } else if (e.key === "Escape") {
              e.preventDefault();
              chose.current = true;
              search("");
              ref.current?.focus({ preventScroll: true });
            }
          }}
        />
        <output>{query.trim() && (current ? `${hits.indexOf(current) + 1} of ${hits.length}` : "No hits")}</output>
        <button
          type="button"
          className="square"
          aria-label="Previous hit"
          title="Previous hit"
          disabled={!hits.length}
          onClick={() => move(-1)}
        >
          <Icon name="down" />
        </button>
        <button
          type="button"
          className="square"
          aria-label="Next hit"
          title="Next hit"
          disabled={!hits.length}
          onClick={() => move(1)}
        >
          <Icon name="down" />
        </button>
      </div>
      <section
        ref={ref}
        className="live"
        aria-label="Agent output"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard scrolling
        tabIndex={0}
        onScroll={scrolled}
      >
        <ol>
          {shown.map(({ key, at, cut, state }) => (
            <li key={key} data-line={key} data-action={state}>
              <span className="liveAt">{at ?? "—"}</span>
              <div>
                <bdi>
                  {!state && "“"}
                  {pieces.get(key)?.map(({ text, id }) =>
                    id ? (
                      <mark key={id} aria-current={id === current || undefined}>
                        {text}
                      </mark>
                    ) : (
                      text
                    ),
                  )}
                  {!state && "”"}
                </bdi>
                {cut && <p>Message cut short. The rest is missing.</p>}
              </div>
            </li>
          ))}
        </ol>
      </section>
      {paused && (paused.count > 0 || !atEnd) && (
        <button type="button" className="latest" onClick={latest}>
          <Icon name="down" /> Jump to latest{" "}
          <span>
            {paused.count} new {paused.count === 1 ? "line" : "lines"}
          </span>
        </button>
      )}
    </div>
  );
}

function centerHit(box: HTMLElement | null) {
  const hit = box?.querySelector("mark[aria-current]");
  if (!box || !hit) return false;
  const rect = hit.getBoundingClientRect();
  box.scrollTop += rect.top - box.getBoundingClientRect().top - (box.clientHeight - rect.height) / 2;
  return true;
}
