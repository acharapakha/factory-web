import { useLayoutEffect, useMemo, useState } from "react";
import type { Live as LiveState } from "../../controller.ts";
import { findIn, hitAfter, moveHit } from "../../find.ts";
import { useFollow } from "../../follow.ts";
import { liveOf } from "../../live.ts";
import { Icon } from "../ui/Icon.tsx";
import { type Answer, advance, type Line, outputOf } from "./output.ts";

export default function Live({ live }: { live: LiveState }) {
  if (live.state !== "read") {
    const view = liveOf(live);
    return (
      <p>
        {view?.head} {view?.note}
      </p>
    );
  }
  const { runId, generation, turn } = live.activity;
  return <Turn key={JSON.stringify([runId, generation, turn])} live={live} />;
}

function useSearch(lines: readonly Line[]) {
  const [query, search] = useState("");
  const found = useMemo(() => findIn(lines, query), [lines, query]);
  const [last, select] = useState({ query, found, current: found.hits.at(-1) });
  const current =
    last.found === found
      ? last.current
      : last.query === query
        ? hitAfter(last.found, found, last.current)
        : found.hits.at(-1);
  if (last.found !== found) select({ query, found, current });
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

function Turn({ live }: { live: Answer }) {
  const { head, activityNote, note, lines } = useMemo(() => outputOf(live), [live]);
  const { query, search, found, current, select } = useSearch(lines);
  const { hits, pieces } = found;
  const { ref, onScroll } = useFollow(live.activity.turn, lines);
  useKeyboard(ref);
  const [paused, pause] = useState<ReturnType<typeof advance>>();
  useLayoutEffect(() => {
    pause((before) => before && advance(lines, before));
  }, [lines]);
  // A cached tab can mount inside a dialog that hasn't opened yet.
  const following = !paused;
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || !following) return;
    const size = new ResizeObserver(() => {
      box.scrollTop = box.scrollHeight;
    });
    size.observe(box);
    return () => size.disconnect();
  }, [ref, following]);
  function scroll() {
    if (onScroll()) pause(undefined);
    else pause((before) => before ?? advance(lines));
  }
  function latest() {
    const box = ref.current;
    if (!box) return;
    box.scrollTop = box.scrollHeight;
    box.focus({ preventScroll: true });
    scroll();
  }
  function move(by: 1 | -1) {
    const next = moveHit(found, current, by);
    if (next === current) showHit();
    else select({ query, found, current: next });
  }
  function showHit() {
    // At once: until the page knows that the reader left the end, the size observer brings them back to it.
    if (centerHit(ref.current)) scroll();
  }
  // Move only the output, never the ticket around it. A refresh with the same hit leaves the reader in place.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a query can change without moving the start of the hit
  useLayoutEffect(() => {
    showHit();
  }, [current, query, ref]);
  const running = !live.old && live.activity.freshness === "running";
  return (
    <div className="console">
      <div className="row wrap">
        <strong className="grow">{head}</strong>
        {running && <span className="signal">● Live</span>}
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
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              move(e.shiftKey ? -1 : 1);
            } else if (e.key === "Escape") {
              e.preventDefault();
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
        onScroll={scroll}
      >
        <ol>
          {lines.map(({ key, at, cut, state }) => (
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
      {paused && (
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
