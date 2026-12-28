// All projects of the factory: how each one stands, what can be done with it, and a form to add one.

import * as words from "@acharapakha/factory-client/words";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import { type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AddField } from "../actions.ts";
import type { ProjectList, ProjectRow } from "../projects.ts";
import { useKeptPlace } from "./kept-place.ts";
import { PROBLEMS, Warning } from "./parts.tsx";
import { canAdd, canAsk } from "./project-presses.ts";
import {
  addingNotice,
  canOpen,
  controlNotice,
  controlOf,
  FIELD_PROBLEMS,
  type Fields,
  fieldsOf,
  HOSTS,
  hasNoControl,
  heldFields,
  isComing,
  isOld,
  markOf,
  NO_CONTROL,
  NO_FIELDS,
  type Notice,
  refusedChanges,
  refusedFields,
  requestOf,
  shownRows,
} from "./project-words.ts";
import type { ProjectsStore } from "./projects-store.ts";
import { clock } from "./view.ts";
import "./projects.css";

const HASH = "#/projects";
const onHash = (listener: () => void) => {
  addEventListener("hashchange", listener);
  return () => removeEventListener("hashchange", listener);
};

/** Keeps the list up to date while somebody is signed in, and tells whether its page is open. */
export function useProjects(projects: ProjectsStore, signedIn: boolean): boolean {
  const open = useSyncExternalStore(onHash, () => location.hash === HASH);
  const mode = !signedIn ? "off" : open ? "page" : "name";
  useEffect(() => projects.run(mode), [projects, mode]);
  useEffect(() => {
    const seen = () => projects.setVisible(!document.hidden);
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, [projects]);
  return open;
}

/** What the list says of a project. Absent until it is read. */
export function useProject(projects: ProjectsStore, projectId: string): ProjectRow | undefined {
  const { list } = useSyncExternalStore(projects.subscribe, projects.getSnapshot);
  return list?.state === "listed" ? list.rows.find((each) => each.projectId === projectId) : undefined;
}

interface NameProps {
  readonly row: ProjectRow | undefined;
  readonly projectId: string;
}
/** The project that the page shows, by the ID until its name is known. */
export function ProjectName({ row, projectId }: NameProps) {
  return <p>Project {row ? <strong className="projectName">{row.name}</strong> : <code>{projectId}</code>}</p>;
}

/** A page of its own: the browser ends this one with all its questions and presses before it shows the other project. */
const pageOf = (projectId: string) => `/?project=${encodeURIComponent(projectId)}#/`;

/** The button that it is about can be far down the page. */
const intoView = (notice: HTMLDivElement | null) => notice?.scrollIntoView({ block: "nearest" });

function NoticeBox({ notice }: { readonly notice: Notice }) {
  return (
    <div ref={intoView} className={notice.tone === "bad" ? "warn" : "outcome"}>
      <div>
        <strong>{notice.title}</strong>
        <p>{notice.text}</p>
      </div>
    </div>
  );
}

interface CardProps {
  readonly row: ProjectRow;
  readonly list: Extract<ProjectList, { readonly state: "listed" }>;
  readonly isShown: boolean;
  readonly projects: ProjectsStore;
  /** Whether a request can be sent now. */
  readonly ready: boolean;
  /** Puts a refused addition into the form. */
  readonly correct: (fields: Fields) => void;
}
function ProjectCard({ row, list, isShown, projects, ready, correct }: CardProps) {
  const { control, adding } = projects.getSnapshot();
  const { name, projectId, requestId, repository, linearTeam, state, changeOf } = row;
  const action = controlOf(row);
  const stops = action?.kind === "stop_project";
  const sending = control.state === "sending" && "projectId" in control.press.action ? control.press.action : undefined;
  const isSending = sending !== undefined && sending.projectId === projectId;
  const correctable = state === "refused" && changeOf === undefined && repository !== undefined && linearTeam;
  return (
    <li className="project" id={`project-${requestId ?? projectId ?? name}`} tabIndex={-1}>
      <h2>{name}</h2>
      {/* It stays, so that a screen reader says each new state. */}
      <div role="status">
        <span className="stateWord" data-state={markOf(row)}>
          {words.projectLook(state)}
        </span>
        <p>{words.projectText(row, list.closedBecause)}</p>
      </div>
      {isComing(row) && <p>{HOSTS}</p>}
      {repository !== undefined && linearTeam !== undefined && (
        <p className="quiet">
          {repository}, Linear team {linearTeam}
        </p>
      )}
      {/* It stays, so that a screen reader says a refusal that arrives later. */}
      <div role="status" className="outcomes">
        {refusedChanges(list, row).map((change) => (
          <Warning key={`${change.requestId} ${change.since}`}>
            <strong>A change was refused.</strong> {words.projectText(change, list.closedBecause)}
          </Warning>
        ))}
      </div>
      {isShown && <p className="quiet">The board shows this project.</p>}
      <div className="acts">
        {projectId !== undefined && canOpen(row) && !isShown && (
          <Button label={`Open ${name}`} href={pageOf(projectId)} variant="primary">
            Open
          </Button>
        )}
        {action && (
          <Button
            label={`${stops ? "Stop" : "Start"} ${name}…`}
            variant="secondary"
            isLoading={isSending}
            isDisabled={!ready || !(canAsk(control) || control.state === "asking")}
            onClick={() => projects.ask(action, name)}
          >
            {stops ? "Stop…" : "Start…"}
          </Button>
        )}
        {correctable && canAdd(adding) && (
          <Button
            label={`Correct and ask again: ${name}`}
            variant="secondary"
            onClick={() => correct(fieldsOf(row, adding))}
          >
            Correct and ask again
          </Button>
        )}
      </div>
    </li>
  );
}

const FIELDS = [
  { id: "repository", label: "Repository", hint: "On GitHub, such as acme/docs" },
  { id: "linearTeam", label: "Linear team", hint: "Its key or its full name" },
  { id: "name", label: "Name (optional)", hint: "Without one the factory takes the repository's" },
] as const;

interface FormProps {
  readonly projects: ProjectsStore;
  readonly ready: boolean;
  readonly fields: Fields;
  readonly setFields: (fields: Fields) => void;
  readonly first: { current: HTMLInputElement | null };
}
function AddProject({ projects, ready, fields, setFields, first }: FormProps) {
  const { adding } = projects.getSnapshot();
  const form = useRef<HTMLFormElement>(null);
  /** The owner wanted to send it without these. */
  const [missing, setMissing] = useState<readonly AddField[]>([]);
  const wrong = [...missing.filter((field) => fields[field].trim() === ""), ...refusedFields(adding, fields)];
  const notice = addingNotice(adding);
  const isUnknown = adding.state === "unknown";
  // Only what the factory has leaves the form.
  const taken = adding.state === "taken" ? adding.press.commandId : undefined;
  useEffect(() => {
    if (taken === undefined) return;
    setFields(NO_FIELDS);
    setMissing([]);
  }, [taken, setFields]);
  const focus = (field: AddField | undefined) =>
    form.current?.querySelectorAll("input")[FIELDS.findIndex(({ id }) => id === field)]?.focus();
  const [refused] = refusedFields(adding, fields);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new answer moves the owner, and no change of a field
  useEffect(() => focus(refused), [adding]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    if (isUnknown) return projects.addAgain();
    if (!canAdd(adding)) return;
    const empty = (["repository", "linearTeam"] as const).filter((field) => fields[field].trim() === "");
    setMissing(empty);
    if (empty.length > 0) return focus(empty[0]);
    projects.add(requestOf(fields));
  };
  return (
    <section>
      <h2>Add a project</h2>
      <form ref={form} onSubmit={submit} noValidate>
        {FIELDS.map(({ id, label, hint }, index) => (
          <TextInput
            key={id}
            {...(index === 0 && { ref: first })}
            label={label}
            description={hint}
            value={fields[id]}
            onChange={(value) => setFields({ ...fields, [id]: value })}
            isReadOnly={!canAdd(adding)}
            autoComplete="off"
            autoCapitalize="none"
            hasSpellCheck={false}
            controlClassName="field"
            width="100%"
            {...(wrong.includes(id) && { status: { type: "error" as const, message: FIELD_PROBLEMS[id] } })}
          />
        ))}
        <div role="status" className="outcomes">
          {notice && <NoticeBox notice={notice} />}
        </div>
        <div className="acts">
          {/* One button in every state, so that whoever pressed it keeps their place. */}
          <Button
            type="submit"
            variant="primary"
            label={isUnknown ? "Send the same request again" : "Add project"}
            isLoading={adding.state === "sending"}
            isDisabled={!ready}
          />
          {isUnknown && (
            <Button
              label="Stop waiting for it"
              variant="secondary"
              onClick={() => {
                projects.leaveAddition();
                first.current?.focus();
              }}
            />
          )}
        </div>
      </form>
    </section>
  );
}

interface PageProps {
  readonly projects: ProjectsStore;
  /** Absent while the board of the project in the address can't be shown. */
  readonly shown?: string;
  readonly now: number;
}
export function ProjectsPage({ projects, shown, now }: PageProps) {
  const snapshot = useSyncExternalStore(projects.subscribe, projects.getSnapshot);
  const { list, at, problem, control } = snapshot;
  const [fields, setFields] = useState(() => heldFields(snapshot.adding));
  const first = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = "Projects · Factory board";
    scrollTo(0, 0);
    heading.current?.focus();
  }, []);
  const place = useKeptPlace(".project", heading);
  const old = isOld(snapshot, now);
  const closed = list?.state === "listed" ? list.closedBecause : undefined;
  const ready = !old && closed === undefined;
  const notice = controlNotice(control);
  const asked = control.state === "asking" ? control : undefined;
  // While the dialog closes it still says what it asked.
  const [question, setQuestion] = useState(asked);
  if (asked && asked !== question) setQuestion(asked);
  const stops = question?.action.kind === "stop_project";
  return (
    <>
      {shown !== undefined && <a href="#/">Back to the board</a>}
      <h1 ref={heading} tabIndex={-1}>
        Projects
      </h1>
      {/* Here and not at its card: the project can have left the list. */}
      <div role="status" className="outcomes">
        {notice && (
          <>
            <NoticeBox notice={notice} />
            <div className="acts">
              <Button
                label={control.state === "unknown" ? "Stop waiting for it" : "OK"}
                variant="secondary"
                onClick={() => {
                  projects.leaveControl();
                  heading.current?.focus();
                }}
              />
            </div>
          </>
        )}
      </div>
      <div role="status" className="outcomes">
        {!list && <p>{problem ? PROBLEMS[problem] : "Asking the factory…"}</p>}
        {list && old && at !== undefined && (
          <Warning>
            <strong>Old answer.</strong> This is how it was at {clock(at)}. {problem && PROBLEMS[problem]}
          </Warning>
        )}
        {closed !== undefined && (
          <Warning>
            <strong>No requests now.</strong> {words.projectClosed(closed)}
          </Warning>
        )}
        {list?.state === "older" && <Warning>{words.OLDER_FACTORY}</Warning>}
        {list?.state === "not_for_login" && <Warning>{words.PROJECTS_FOR_OWNER}</Warning>}
        {list?.state === "listed" && hasNoControl(list) && <Warning>{NO_CONTROL}</Warning>}
      </div>
      {list?.state === "older" && (
        <ul className="projects">
          {list.projectIds.map((projectId) => (
            <li key={projectId} className="project">
              <h2>
                <code>{projectId}</code>
              </h2>
              {projectId === shown ? (
                <p className="quiet">The board shows this project.</p>
              ) : (
                <div className="acts">
                  <Button label={`Open ${projectId}`} href={pageOf(projectId)} variant="primary">
                    Open
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {list?.state === "listed" && (
        <>
          {list.rows.length === 0 ? (
            <p>No project yet. Add the first one below.</p>
          ) : (
            <ul className="projects" {...place}>
              {shownRows(list).map((row, index) => (
                <ProjectCard
                  key={row.requestId ?? row.projectId ?? `${row.name} ${row.since} ${index}`}
                  row={row}
                  list={list}
                  isShown={row.projectId !== undefined && row.projectId === shown}
                  projects={projects}
                  ready={ready}
                  correct={(next) => {
                    setFields(next);
                    first.current?.focus();
                  }}
                />
              ))}
            </ul>
          )}
          <AddProject projects={projects} ready={ready} fields={fields} setFields={setFields} first={first} />
        </>
      )}
      <AlertDialog
        isOpen={asked !== undefined}
        onOpenChange={() => projects.answer(false)}
        title={stops ? "Stop this project?" : "Start this project?"}
        description={question ? (stops ? words.projectStopQuestion : words.projectStartQuestion)(question.name) : ""}
        cancelLabel="Leave it as it is"
        actionLabel={stops ? "Stop" : "Start"}
        actionVariant={stops ? "destructive" : "primary"}
        onAction={() => projects.answer(true)}
      />
    </>
  );
}
