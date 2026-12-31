import { projectLook, projectText } from "@acharapakha/factory-client/words";
import { useEffect, useRef, useState } from "react";
import type { AddField } from "../../../actions.ts";
import { useKeptPlace } from "../../kept-place.ts";
import { addingNotice, HOSTS } from "../../project-notices.ts";
import { type Adding, canAdd } from "../../project-presses.ts";
import { FIELD_PROBLEMS, type Fields, heldFields, refusedFields, requestOf } from "../../project-words.ts";
import type { ProjectsStore } from "../../projects-store.ts";
import { Dialog } from "../ui/controls.tsx";

export const address = (id: string) => `/?project=${encodeURIComponent(id)}`;

const inputs = [
  ["repository", "Repository", "GitHub owner and repository, such as acme/docs"],
  ["linearTeam", "Linear team", "Team key or full name"],
  ["name", "Name (optional)", "Leave blank to use the repository name"],
] as const;

export function Progress({ adding }: { adding: Adding }) {
  const notice = addingNotice(adding);
  if (adding.state === "sending") return <>Sending the request for {adding.press.action.repository}…</>;
  if (adding.state === "taken" && adding.row?.state !== "ready") {
    const { row, press } = adding;
    return row ? (
      <>
        <strong>
          {row.name} · {projectLook(row.state)}
        </strong>{" "}
        {projectText(row)}
      </>
    ) : (
      <>The factory has the request for {press.action.repository}. Waiting for the project list.</>
    );
  }
  if (adding.state === "refused" && !notice)
    return <strong className="red">The factory refused one or more fields.</strong>;
  return notice ? (
    <div className={notice.tone === "bad" ? "red" : ""}>
      <strong>{notice.title}</strong>
      <p>{notice.text}</p>
    </div>
  ) : null;
}

interface Props {
  projects: ProjectsStore;
  adding: Adding;
  draft: Fields;
  edit: (fields: Fields) => void;
  close: () => void;
  blocked: string | undefined;
  old: boolean;
}

export function Addition({ projects, adding, draft, edit, close, blocked, old }: Props) {
  const form = useRef<HTMLFormElement>(null);
  const [submitted, submit] = useState(false);
  const refused = refusedFields(adding, draft);
  const empty: readonly AddField[] = (["repository", "linearTeam"] as const).filter((id) => !draft[id].trim());
  const focus = (field: AddField) => form.current?.querySelector<HTMLInputElement>(`[name="${field}"]`)?.focus();
  const result = useRef<HTMLDivElement>(null);
  const place = useKeptPlace("#openAdded", result);
  const taken = adding.state === "taken";
  const lost = adding.state === "unknown";
  const ready = taken && adding.row?.state === "ready" && adding.row.projectId;
  const first = refused[0];
  // Move on the answer only. Typing in a refused field must not jump to the next.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a transition or opening moves focus
  useEffect(() => {
    if (adding.state === "none") focus("repository");
    else if (first) focus(first);
    else if (adding.state !== "sending") result.current?.focus();
  }, [adding.state, ready]);
  return (
    <Dialog title="Add a project" close={close}>
      <form
        className="stack addition"
        {...place}
        ref={form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (blocked || taken) return;
          if (lost) return projects.addAgain();
          if (!canAdd(adding)) return;
          submit(true);
          if (empty[0]) return focus(empty[0]);
          projects.add(requestOf(draft));
        }}
      >
        {!taken &&
          inputs.map(([id, label, hint]) => {
            const invalid = refused.includes(id) || (submitted && empty.includes(id));
            return (
              <div key={id}>
                <label htmlFor={id}>{label}</label>
                <input
                  id={id}
                  name={id}
                  required={id !== "name"}
                  value={draft[id]}
                  readOnly={!canAdd(adding)}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-invalid={invalid}
                  aria-describedby={`${id}-hint`}
                  onChange={(event) => edit({ ...draft, [id]: event.target.value })}
                />
                <p className={invalid ? "small red" : "small"} id={`${id}-hint`}>
                  {invalid ? FIELD_PROBLEMS[id] : hint}
                </p>
              </div>
            );
          })}
        <div role="status" tabIndex={-1} ref={result}>
          {!(adding.state === "refused" && "code" in adding.why && adding.why.fields?.length) && (
            <Progress adding={adding} />
          )}
          {taken && old && <p className="orange">This is an old answer. Waiting for the project list to refresh.</p>}
          {taken && !ready && <p>{HOSTS}</p>}
        </div>
        {blocked && !taken && (
          <div role="status" className="orange">
            {blocked}
          </div>
        )}
        <div className="row wrap">
          {lost && (
            <button
              type="button"
              onClick={() => {
                edit(heldFields(adding));
                projects.leaveAddition();
              }}
            >
              Stop waiting
            </button>
          )}
          <span className="grow" />
          {taken ? (
            <>
              <button type="button" onClick={close}>
                Close
              </button>
              {ready && !old && (
                <a id="openAdded" className="button primary" href={address(ready)}>
                  Open project
                </a>
              )}
            </>
          ) : (
            <button className="primary" type="submit" aria-disabled={!!blocked || adding.state === "sending"}>
              {lost ? "Send the same request again" : adding.state === "sending" ? "Sending…" : "Add project"}
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
