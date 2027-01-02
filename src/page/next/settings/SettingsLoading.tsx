import { type ReactNode, useId, useState } from "react";
import { Icon } from "../ui/Icon.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import { jump, Line, usePhone } from "./Line.tsx";
import { lastRows } from "./rows.ts";
import "./cards.css";

export const TIMING = {
  models: "On save, the factory restarts the project for the next ticket.",
  modelsHeld: "On save, the factory restarts the project when open tickets finish.",
  starts: "Applies the next time a ticket starts.",
  project: "For the next ticket. The factory restarts the project automatically.",
};

export const AUTOMATIC = "The factory uses its own model settings for this project.";

export const TOOLS = {
  example: "For example, “Python 3.12 and pytest”.",
  steps:
    "A model writes steps from your list. The factory builds and tests a sandbox. New tickets wait for your approval.",
};

const sections = [
  ["models", "Models and effort"],
  ["ticket-starts", "Ticket starts"],
  ["project-options", "Environment"],
  ["tracker-work", "Tracker and work"],
  ["setup", "Project details"],
] as const;

const links = (after?: () => void) =>
  sections.map(([id, label]) => (
    <button
      type="button"
      className="plain"
      key={id}
      onClick={() => {
        after?.();
        jump(id);
      }}
    >
      {label}
    </button>
  ));

/** Beside the cards where there is room for it. Narrower pages have SectionsMenu. */
export function SectionsIndex() {
  return (
    <nav className="settingsIndex" aria-label="On this page">
      <span className="small">On this page</span>
      {links()}
    </nav>
  );
}

export function SectionsMenu() {
  const id = useId();
  return (
    <span className="pick settingsSections">
      <button type="button" popoverTarget={id} aria-label="Sections">
        <Icon name="list" />
        <span>Sections</span>
      </button>
      <nav id={id} popover="auto" className="choices" aria-label="Settings sections">
        {links(() => document.getElementById(id)?.hidePopover())}
      </nav>
    </span>
  );
}

const control = <Skeleton shape="control" />;
const add = (
  <div className="settingAction">
    <Skeleton />
  </div>
);
const help = (
  <p className="small">
    <Skeleton />
  </p>
);

function Card({
  id,
  title,
  timing,
  folded,
  open,
  children,
}: {
  id: string;
  title: string;
  timing: string;
  folded?: boolean;
  /** Open tickets hold the save, and their link stands in the footer. */
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="surface settingsCard" id={id} aria-hidden="true">
      <h2>{title}</h2>
      {!folded && (
        <>
          <div className="settingsFields">{children}</div>
          <footer className="settingsFooter">
            <div className="settingsSave">
              <div className="settingsMessage small">{open ? <Skeleton /> : timing}</div>
              {open && (
                <span className="settingsTickets">
                  <Skeleton />
                </span>
              )}
              {control}
            </div>
          </footer>
        </>
      )}
    </section>
  );
}

/** The cards at the size of the last visit, with the titles that are known before the first answer. */
export function CardsLoading() {
  const phone = usePhone();
  const [{ models, teams, open, above, add: canAdd }] = useState(lastRows);
  return (
    <div className="settingsCards settingsLoading" role="status" aria-label="Loading project settings">
      <Card id="models" title="Models and effort" timing={open ? TIMING.modelsHeld : TIMING.models}>
        {above > 0 && <div style={{ height: above }} />}
        {!models && (
          <Line label="Selection">
            <div className="settingValue">
              <Skeleton />
            </div>
            {canAdd > 0 && (
              // Takes the room of the words without saying them before the answer.
              <p className="small" style={{ visibility: "hidden" }}>
                {AUTOMATIC}
              </p>
            )}
          </Line>
        )}
        {Array.from({ length: models }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed slots with no identity beyond position
          <Line key={index} label={`Model ${index + 1}`}>
            <div className="modelFields">
              {control}
              <span className="modelEffort">Effort</span>
              {control}
            </div>
            {help}
          </Line>
        ))}
        {canAdd > 0 && <Line>{add}</Line>}
      </Card>
      <Card id="ticket-starts" title="Ticket starts" timing={TIMING.starts} folded={phone}>
        <Line label="Start mode">
          {control}
          {help}
        </Line>
        <Line label="Open ticket limit">
          {control}
          {help}
        </Line>
      </Card>
      <Card id="project-options" title="Environment" timing={TIMING.project} open={!!open}>
        <Line label="Where agents run">
          <div className="settingValue">
            <Skeleton />
          </div>
          {help}
        </Line>
        <Line label="Sandbox build">
          <div className="settingValue">
            <Skeleton />
          </div>
          {help}
        </Line>
        <Line label="Tools and packages">
          <div className="toolsLoading">{control}</div>
          <p className="small">{TOOLS.example}</p>
          <p className="small settingInk">{TOOLS.steps}</p>
        </Line>
        <Line>{add}</Line>
      </Card>
      <Card id="tracker-work" title="Tracker and work" timing={TIMING.project} folded={phone} open={!!open}>
        <Line label="Sync">
          <div className="settingValue">
            <Skeleton />
          </div>
        </Line>
        {Array.from({ length: teams }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed slots with no identity beyond position
          <Line key={index} label={index ? `Team ${index + 1}` : "Tracker teams"}>
            {control}
            {index === 0 && help}
          </Line>
        ))}
        <Line>{add}</Line>
        <Line label="Work type">
          {control}
          {help}
        </Line>
      </Card>
    </div>
  );
}

/** The outline of the page while its program is on the way. */
export function SettingsLoading() {
  return (
    <div className="projectSettings stack">
      <div>
        <span className="link">
          <Icon name="back" />
          All projects
        </span>
      </div>
      <div className="row wrap projectSettingsHeading">
        <h2>Project settings</h2>
        <Skeleton />
      </div>
      <div className="settingsFacts small">
        <Skeleton />
        <span>
          <Skeleton />
        </span>
      </div>
      <div className="settingsColumns">
        <CardsLoading />
        <SectionsIndex />
      </div>
    </div>
  );
}
