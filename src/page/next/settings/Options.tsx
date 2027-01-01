import { projectText, reasonText } from "@acharapakha/factory-client/words";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { SettingsAction } from "../../../actions.ts";
import type { ProjectRow } from "../../../projects.ts";
import type { Board } from "../../../reads.ts";
import type { ProjectsStore, SettingsPress } from "../../projects-store.ts";
import { Notice } from "../ui/controls.tsx";

function refusal(code: string) {
  switch (code) {
    case "stale_revision":
      return "The project changed while you were editing. Check its current settings and try again.";
    case "invalid_request":
      return "The factory refused these values. Check the team names and setting IDs and try again.";
    case "list_closed":
    case "list_old":
      return "Project changes need a fresh project list that accepts requests.";
    case "access_denied":
      return "The factory requires its owner to change these settings.";
    default: {
      const reason = reasonText(code);
      return reason && reason !== code ? reason : "The factory refused this change.";
    }
  }
}

interface Props {
  projectId: string;
  board: Board | undefined;
  rows: readonly ProjectRow[];
  row: ProjectRow | undefined;
  projects: ProjectsStore;
  request: SettingsPress | undefined;
  fresh: boolean;
  blocked: boolean;
}

export function Options({ projectId, board, rows, row, projects, request, fresh, blocked }: Props) {
  const [error, setError] = useState("");
  const projectForm = useRef<HTMLFormElement>(null);
  const admission = board?.admission;
  const revision = row?.revision;
  const canSet = !!admission && board?.operations?.includes("SetAdmission");
  const canChange = board?.operations?.includes("ChangeProject");
  const changeInProgress = row?.changeOf === projectId;
  const matching = request?.kind === "change_project" && rows.find((row) => row.requestId === request.commandId);
  const refused = matching && matching.state === "refused" ? matching : undefined;
  const saved =
    request?.kind === "change_project" &&
    (request.outcome?.state === "done" || (matching && matching.projectId === projectId && !matching.changeOf));
  const outcome = request?.outcome;
  const pending = request && (!outcome || (outcome.state === "accepted" && !saved && !refused));
  const unknown =
    (outcome?.state === "unknown" && !matching) || (outcome?.state === "accepted" && request?.kind === "set_admission");
  const busy = pending || unknown;
  const editable = canChange && row?.state === "ready" && !!revision;
  const lead = board?.leadAgent;
  const agentOrigin = lead?.origin ? lead.origin.replaceAll("_", " ") : "recorded project setup";
  const history = rows.filter((entry) => entry.changeOf === projectId && entry.state === "refused");
  const changeStatus = refused
    ? projectText(refused)
    : saved
      ? "Project settings saved."
      : matching || (outcome?.state === "accepted" && request?.kind === "change_project")
        ? "The factory is checking the project settings."
        : undefined;

  useEffect(() => {
    if (saved) projectForm.current?.reset();
  }, [saved]);

  function save(action: SettingsAction) {
    if (busy || changeInProgress) return;
    setError("");
    void projects.saveSettings(action);
  }

  function saveAdmission(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!fresh || !canSet) return;
    const fields = new FormData(event.currentTarget);
    const mode = fields.get("mode") === "auto" ? "auto" : "manual";
    const maxOpen = Number(fields.get("maxOpen"));
    if (!Number.isInteger(maxOpen) || maxOpen < 1 || maxOpen > 2_147_483_647) {
      setError("Enter a whole number from 1 to 2,147,483,647 for concurrent tickets.");
      return;
    }
    save({ kind: "set_admission", projectId, mode, maxOpen });
  }

  function saveProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!fresh || blocked || !editable || !revision) return;
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? "").trim();
    const teams = value("linearTeams");
    const linearTeams = teams.split(",").map((team) => team.trim());
    const model = value("model");
    const effort = value("effort");
    const workType = value("workType");
    if (!teams && !model && !effort && !workType) {
      setError("Enter at least one setting to change.");
      return;
    }
    if (
      teams &&
      (linearTeams.length > 20 || linearTeams.some((team) => !team) || new Set(linearTeams).size !== linearTeams.length)
    ) {
      setError("Enter up to 20 distinct team names or keys, separated by commas.");
      return;
    }
    save({
      kind: "change_project",
      projectId,
      revision,
      ...(teams && { linearTeams }),
      ...(model && { model }),
      ...(effort && { effort }),
      ...(workType && { workType }),
    });
  }

  const disableChange = !fresh || blocked || busy || changeInProgress;
  return (
    <>
      <form id="project-options" ref={projectForm} onSubmit={saveProject} />
      <section>
        <div className="section">
          <h2>Work</h2>
        </div>
        <div className="surface rows">
          <div className="row wrap">
            <div className="grow">
              <strong>Start policy</strong>
              <p className="small">
                The factory’s start policy controls whether ready tickets start by themselves and how many can run at
                once. Changes apply to new starts as soon as the factory saves them.
              </p>
              {!canSet && (
                <p className="small">
                  Change the start policy with <code>admission</code> in the factory terminal.
                </p>
              )}
            </div>
            {canSet && (
              <form
                className="row wrap"
                key={`${admission.mode}/${admission.maxOpen}`}
                onSubmit={saveAdmission}
                noValidate
              >
                <label className="stack">
                  Automatic start
                  <select name="mode" defaultValue={admission.mode} disabled={!fresh || busy}>
                    <option value="auto">Automatic</option>
                    <option value="manual">Manual</option>
                  </select>
                </label>
                <label className="stack">
                  Concurrent tickets
                  <input name="maxOpen" type="number" defaultValue={admission.maxOpen} disabled={!fresh || busy} />
                </label>
                <button type="submit" disabled={!fresh || busy}>
                  Save start policy
                </button>
              </form>
            )}
          </div>
          <div className="row wrap">
            <div className="grow">
              <strong>Tracker teams</strong>
              <p className="small">Choose which teams supply new tickets after the project restarts.</p>
              <p className="small">
                {row?.linearTeam ? `At addition: ${row.linearTeam}. ` : ""}Current teams are in the project file.
              </p>
            </div>
            {editable && (
              <input
                form="project-options"
                aria-label="Tracker teams"
                name="linearTeams"
                placeholder="Team names or keys, comma-separated"
                disabled={disableChange}
              />
            )}
          </div>
          <div className="row wrap">
            <div className="grow">
              <strong>Work type</strong>
              <p className="small">Choose the workflow for new tickets after the project restarts.</p>
              <p className="small">
                {row?.setup?.workType ? `At addition: ${row.setup.workType}. ` : ""}Current work type is in the project
                file.
              </p>
            </div>
            {editable && (
              <input
                form="project-options"
                aria-label="Work type"
                name="workType"
                placeholder="Work type ID"
                disabled={disableChange}
              />
            )}
          </div>
        </div>
      </section>
      <section>
        <div className="section">
          <h2>Agents</h2>
        </div>
        <div className="surface rows">
          <div className="row wrap">
            <div className="grow">
              <strong>Model</strong>
              <p className="small">Choose the lead agent’s model for new tickets after the project restarts.</p>
              <p className="small">
                {lead ? (
                  <>
                    <strong>{lead.model}</strong> · {agentOrigin}
                  </>
                ) : (
                  "Lead model unavailable in the factory response."
                )}
              </p>
            </div>
            {editable && (
              <input
                form="project-options"
                aria-label="Model"
                name="model"
                placeholder="Model ID"
                disabled={disableChange}
              />
            )}
          </div>
          <div className="row wrap">
            <div className="grow">
              <strong>Effort</strong>
              <p className="small">
                Choose the lead agent’s reasoning effort for new tickets after the project restarts.
              </p>
              <p className="small">
                {lead ? (
                  <>
                    <strong>{lead.effort}</strong> · {agentOrigin}
                  </>
                ) : (
                  "Lead effort unavailable in the factory response."
                )}
              </p>
            </div>
            {editable && (
              <input
                form="project-options"
                aria-label="Effort"
                name="effort"
                placeholder="Effort ID"
                disabled={disableChange}
              />
            )}
          </div>
        </div>
      </section>
      {editable ? (
        <div className="row wrap">
          <p className="small grow">
            Fill only the project settings you want to change. Replacing teams requires the full list.
          </p>
          <button type="submit" className="primary" form="project-options" disabled={disableChange}>
            Save project settings
          </button>
        </div>
      ) : (
        <p className="small">
          {changeInProgress ? (
            "The factory is applying a project change."
          ) : (
            <>
              Change project settings with <code>project change</code> in the factory terminal.
            </>
          )}
        </p>
      )}
      <div role="status">
        {error ||
          (outcome?.state === "refused"
            ? (changeStatus ?? refusal(outcome.code))
            : unknown
              ? "The factory has not confirmed the result. Reload and check the factory before sending another change."
              : request && !outcome
                ? "Sending settings…"
                : (changeStatus ??
                  (outcome?.state === "done" && request?.kind === "set_admission" ? "Start policy saved." : "")))}
      </div>
      {history
        .filter((entry) => entry !== refused)
        .map((entry) => (
          <Notice key={entry.requestId ?? entry.since}>Change refused. {projectText(entry)}</Notice>
        ))}
    </>
  );
}
