import { laneOrder } from "../lanes.ts";
import type { Tab } from "../routes.ts";
import { names } from "./board/model.ts";
import type { ListRoute } from "./navigation.ts";
import { Section } from "./overview/Overview.tsx";
import { Skeleton } from "./ui/Skeleton.tsx";
import "./board/board.css";

// The same outline while waiting for the board and while opening a lazy page.
export function LoadingPage({ page: { page, choices, section } }: { page: ListRoute }) {
  if (page === "settings")
    return section === "project" ? (
      <div className="stack">
        <Skeleton shape="bars" count={6} />
        {["Setup", "Tracker", "Starts"].map((title) => (
          <section className="surface pad stack" key={title}>
            <h2>{title}</h2>
            <Skeleton shape="bars" count={3} />
          </section>
        ))}
      </div>
    ) : (
      <>
        <Section title="Appearance" />
        <Skeleton shape="rows" />
        <Section title="Projects" />
        <Skeleton shape="rows" count={3} />
      </>
    );
  if (page === "analytics")
    return (
      <div className="stack">
        <Skeleton shape="bars" count={3} />
        <Skeleton shape="tiles" count={6} />
        <Skeleton shape="rows" count={3} />
      </div>
    );
  if (page === "board")
    return (
      <div className={choices.list === "2" ? "projectBoard" : "projectBoard compact"}>
        <div className="row wrap tools">
          <Skeleton shape="control" />
          <Skeleton shape="control" />
          <Skeleton shape="control" />
          <Skeleton />
          <span className="toolsToggle">
            <Skeleton shape="control" />
          </span>
          <span className="grow" />
          <div className="switch">
            <Skeleton shape="control" />
            <Skeleton shape="control" />
            <Skeleton shape="control" />
          </div>
        </div>
        <div className="row wrap admission small">
          <Skeleton />
          <span>By priority, then oldest first</span>
          <span className="grow" />
          <Skeleton shape="control" />
        </div>
        <LoadingBoard choices={choices} />
      </div>
    );
  const all = choices.all === "1";
  return (
    <>
      {all && <Skeleton shape="rows" count={2} />}
      {page === "agents" ? (
        <>
          <Section title="Running agents" />
          <Skeleton shape="rows" count={2} />
          {!all && (
            <>
              <Section title="Capacity" />
              <Skeleton shape="rows" />
            </>
          )}
        </>
      ) : (
        <>
          <Section title="Needs you" />
          <Skeleton shape="rows" count={page === "inbox" ? 3 : 1} />
          {page === "overview" && (
            <>
              <div className="pulse">
                <Skeleton />
              </div>
              <Section title={names.progress} />
              <Skeleton shape="cards" count={3} />
              <Section title={names.queue} />
              <Skeleton shape="rows" count={2} />
              <Section title={names.blocked} />
              <Skeleton shape="rows" />
              <Section title={names.taken_over} />
              <Skeleton shape="rows" />
              <Section title={names.delivered} />
              <Skeleton shape="rows" />
            </>
          )}
        </>
      )}
    </>
  );
}

export function LoadingBoard({ choices }: { choices: ListRoute["choices"] }) {
  const selected = laneOrder.find((lane) => lane === choices.lane);
  return choices.list === "1" ? (
    <Skeleton shape="rows" count={4} />
  ) : choices.list === "2" ? (
    <Skeleton shape="cards" count={6} />
  ) : (
    <>
      <div className="laneChoice">
        <Skeleton shape="control" />
      </div>
      <div className="lanes" data-all={selected === undefined || undefined}>
        {laneOrder.map((lane) => (
          <section className="lane" data-selected={selected === undefined || lane === selected} key={lane}>
            <h2 className="row">
              <i className={`dot-${lane}`} />
              {names[lane]}
            </h2>
            <Skeleton shape="panel" />
          </section>
        ))}
      </div>
    </>
  );
}

export const ticketTabs = ["Activity", "Live", "Changes", "Metrics", "Chat"];

export function LoadingTab({ tab }: { tab: Tab }) {
  if (tab === 3)
    return (
      <section className="surface pad stack">
        <h2>This attempt</h2>
        <Skeleton shape="bars" count={4} />
        <strong>Estimated cost</strong>
        <Skeleton />
      </section>
    );
  if (tab === 2) return <Skeleton shape="panel" />;
  return <Skeleton shape="rows" count={3} />;
}
