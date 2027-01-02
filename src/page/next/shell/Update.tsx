import { type RefObject, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { ChooseVersion } from "../../../actions.ts";
import type { Version } from "../../../new-version.ts";
import { isVersionOld, type ProjectsSnapshot, type ProjectsStore } from "../../projects-store.ts";
import { hashOf } from "../../routes.ts";
import { clock } from "../../view.ts";
import { IconButton } from "../ui/controls.tsx";
import "./Update.css";

const narrow = typeof matchMedia === "function" ? matchMedia("(max-width:760px)") : undefined;
const watchNarrow = (onChange: () => void) => {
  narrow?.addEventListener("change", onChange);
  return () => narrow?.removeEventListener("change", onChange);
};
const isNarrow = () => narrow?.matches ?? false;

type Choice = ChooseVersion["choice"];
const LABELS: Readonly<Record<Choice, string>> = {
  now: "Update now",
  "once-idle": "Update once idle",
  cancel: "Cancel",
};
const NOW = "Open tickets are interrupted for about a minute and go on afterwards.";
const IDLE = "No new tickets start. The update begins when no agent works and nothing is being merged.";
const REFUSED: Readonly<Record<string, string>> = {
  access_denied: "Only the owner of the factory can choose this.",
  not_sent: "The board got no usable answer from the factory, so it sent nothing.",
};

/** A commit is long. Its first signs are enough to tell it from another one. */
const named = (version: string) => (/^[0-9a-f]{40,64}$/.test(version) ? version.slice(0, 12) : version);

function titleOf({ state, available, running }: Version): string {
  const next = available ? ` ${named(available)}` : "";
  switch (state) {
    case "waiting":
      return `The factory updates to version${next} once it is idle`;
    case "due":
      return `The update to version${next} is about to begin`;
    case "failed":
      return `The update${next && ` to version${next}`} failed. The previous version runs.`;
    case "updated":
      return running === "unknown" ? "The factory is updated" : `The factory now runs version ${named(running)}`;
    default:
      return `Version${next} of the factory is available`;
  }
}

/** Says once on each page what the factory tells of its update. The factory decides, and only its answers count. */
export default function Update({
  projects,
  snapshot,
  now,
  restarting,
  current,
  wanted,
  compact = false,
  away,
}: {
  projects: ProjectsStore;
  snapshot: ProjectsSnapshot;
  now: number;
  restarting: boolean;
  /** The project of this page. Its tickets open without a new page. */
  current: string;
  /** Set when somebody asked for the notice. */
  wanted: RefObject<boolean>;
  compact?: boolean;
  away: () => void;
}) {
  const brief = useSyncExternalStore(watchNarrow, isNarrow, () => false) && compact;
  const { version, versionAt, choosing } = snapshot;
  const box = useRef<HTMLElement>(null);
  const pressed = useRef(false);
  useLayoutEffect(() => {
    if (wanted.current) box.current?.focus();
    wanted.current = false;
  }, [wanted]);
  // The pressed button can go with the answer. The keyboard then stays at the notice.
  useLayoutEffect(() => {
    if (!pressed.current || document.activeElement !== document.body) return;
    pressed.current = false;
    box.current?.focus({ preventScroll: true });
  });
  if (restarting)
    return (
      <section
        className={brief ? "surface pad update brief" : "surface pad update"}
        aria-label="Factory update"
        ref={box}
        tabIndex={-1}
      >
        <strong role="status">The factory is updating and comes back in about a minute.</strong>
      </section>
    );
  if (!version) return null;
  const { state, changes, waitingFor, sentence, mayChoose } = version;
  const old = isVersionOld(snapshot, now);
  const blocked = old || choosing.state === "sending";
  const action = (choice: Choice, says?: string) => (
    <button
      type="button"
      className={choice === "now" ? "primary" : ""}
      aria-disabled={blocked}
      aria-describedby={says && `update-${choice}`}
      onClick={() => {
        if (blocked) return;
        pressed.current = true;
        void projects.choose(choice);
      }}
    >
      {LABELS[choice]}
    </button>
  );
  const button = (choice: Choice, says?: string) =>
    brief ? (
      action(choice, says)
    ) : (
      <div className="choice">
        {action(choice, says)}
        {says && (
          <p className="small" id={`update-${choice}`}>
            {says}
          </p>
        )}
      </div>
    );
  const notes = (
    <>
      {(state === "failed" || state === "due") && <p>{sentence}</p>}
      {state === "available" && !!changes?.length && (
        <ul>
          {changes.map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
      )}
      {state === "waiting" && (
        <p>
          The queue is paused for this, so no new tickets start.{" "}
          {waitingFor.length > 0 ? "It waits for " : "It waits until no agent works and nothing is being merged."}
          {waitingFor.map(({ projectId, itemId, ticket }, index) => (
            <span key={`${projectId} ${itemId}`}>
              {index > 0 && ", "}
              <a
                className="link purple"
                href={
                  (projectId === current ? "" : `/?project=${encodeURIComponent(projectId)}`) +
                  hashOf({ kind: "ticket", ticket: { name: itemId, tab: 0 } })
                }
              >
                {ticket}
              </a>
            </span>
          ))}
          {waitingFor.length > 0 && "."}
        </p>
      )}
    </>
  );
  const hasNotes =
    state === "failed" || state === "due" || state === "waiting" || (state === "available" && !!changes?.length);
  const pick = choosing.state === "none" ? "" : LABELS[choosing.press.action.choice];
  return (
    <section
      className={brief ? "surface pad stack update brief" : "surface pad stack update"}
      aria-label="Factory update"
      ref={box}
      tabIndex={-1}
    >
      <div className="row">
        <strong className="grow" role="status">
          {titleOf(version)}
        </strong>
        {old && versionAt && <span className="small">As of {clock(versionAt)}</span>}
        <IconButton label="Put away" icon="close" click={away} />
      </div>
      {!brief && notes}
      {mayChoose && state !== "updated" ? (
        <div className="updateChoices">
          {state !== "due" && button("now", NOW)}
          {(state === "available" || state === "failed") && button("once-idle", IDLE)}
          {(state === "waiting" || state === "due") && button("cancel")}
          {brief && (
            <details className="stack">
              <summary className="small">Details</summary>
              {notes}
              {state !== "due" && (
                <p className="small" id="update-now">
                  <b>{LABELS.now}:</b> {NOW}
                </p>
              )}
              {(state === "available" || state === "failed") && (
                <p className="small" id="update-once-idle">
                  <b>{LABELS["once-idle"]}:</b> {IDLE}
                </p>
              )}
            </details>
          )}
        </div>
      ) : (
        brief &&
        hasNotes && (
          <details className="stack">
            <summary className="small">Details</summary>
            {notes}
          </details>
        )
      )}
      <div role="status" className="answer">
        {choosing.state === "sending" && `Sending “${pick}”…`}
        {choosing.state === "unknown" &&
          `No answer came to “${pick}”, so nothing shows that the factory has it. Pressed again, it counts only once.`}
        {choosing.state === "refused" &&
          `The factory refused “${pick}”, so nothing was done. ${REFUSED[choosing.code] ?? `Its reason: ${choosing.code}.`}`}
      </div>
    </section>
  );
}
