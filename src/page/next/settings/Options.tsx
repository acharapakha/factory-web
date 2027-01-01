import { projectText, reasonText } from "@acharapakha/factory-client/words";
import { type ComponentProps, type FormEvent, useEffect, useRef, useState } from "react";
import type { SettingsAction } from "../../../actions.ts";
import type { ProjectRow } from "../../../projects.ts";
import type { Board } from "../../../reads.ts";
import type { ProjectsStore, SettingsPress } from "../../projects-store.ts";
import { Notice } from "../ui/controls.tsx";

const FIELD_LABELS = { linearTeams: "Tracker teams", workType: "Work type", model: "Model", effort: "Effort" };
type ProjectField = keyof typeof FIELD_LABELS;
const IDS = ["workType", "model", "effort"] as const;
// Match the server's ID check so a malformed value can be explained at the field before sending.
const SETTING_ID = /^[A-Za-z0-9][A-Za-z0-9._:~-]{0,127}$/;

function SettingInput({
  field,
  problem,
  ...props
}: ComponentProps<"input"> & { field: ProjectField; problem: string | undefined }) {
  const errorId = `${field}-error`;
  const description = [props["aria-describedby"], problem && errorId].filter(Boolean).join(" ");
  return (
    <div className="stack">
      <input
        {...props}
        form="project-options"
        name={field}
        aria-label={FIELD_LABELS[field]}
        aria-invalid={!!problem}
        aria-describedby={description || undefined}
      />
      {problem && (
        <span className="small red" id={errorId} role="alert">
          {problem}
        </span>
      )}
    </div>
  );
}

function refusal(code: string, recovery?: string) {
  const why = recovery && reasonText(recovery);
  if (why && why !== recovery) return why;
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
      return reason && reason !== code
        ? reason
        : "The factory refused this change. Check the factory log before trying again.";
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
  const [admissionError, setAdmissionError] = useState("");
  const [projectError, setProjectError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ProjectField, string>>>({});
  const [submittedAgentFields, setSubmittedAgentFields] = useState<readonly ("model" | "effort")[]>([]);
  const [agentDraft, setAgentDraft] = useState<{ model?: string; effort?: string }>({});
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
    if (saved) {
      projectForm.current?.reset();
      setAgentDraft({});
    }
  }, [saved]);

  function save(action: SettingsAction) {
    if (busy || changeInProgress) return;
    setAdmissionError("");
    setProjectError("");
    setFieldErrors({});
    void projects.saveSettings(action);
  }

  function saveAdmission(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!fresh || !canSet) return;
    const fields = new FormData(event.currentTarget);
    const mode = fields.get("mode") === "auto" ? "auto" : "manual";
    const maxOpen = Number(fields.get("maxOpen"));
    if (!Number.isInteger(maxOpen) || maxOpen < 1 || maxOpen > 2_147_483_647) {
      setAdmissionError("Enter a whole number from 1 to 2,147,483,647.");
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
    const model = value("model") === lead?.model ? "" : value("model");
    const effort = value("effort") === lead?.effort ? "" : value("effort");
    const workType = value("workType");
    const ids = { model, effort, workType };
    const errors: Partial<Record<ProjectField, string>> = {};
    for (const field of IDS) {
      if (ids[field] && !SETTING_ID.test(ids[field])) {
        errors[field] =
          "Use 1 to 128 characters. Start with a letter or digit and use only letters, digits, or . _ : ~ -";
      }
    }
    if (
      teams &&
      (linearTeams.length > 20 || linearTeams.some((team) => !team) || new Set(linearTeams).size !== linearTeams.length)
    ) {
      errors.linearTeams = "Enter up to 20 distinct team names or keys, separated by commas.";
    }
    if (Object.keys(errors).length || (!teams && !model && !effort && !workType)) {
      setFieldErrors(errors);
      setProjectError(Object.keys(errors).length ? "" : "Change at least one setting.");
      return;
    }
    setSubmittedAgentFields((["model", "effort"] as const).filter((field) => ids[field]));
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
  const result =
    outcome?.state === "refused"
      ? (changeStatus ?? refusal(outcome.code, outcome.reason))
      : unknown
        ? "The factory has not confirmed the result. Reload and check the factory before sending another change."
        : request && !outcome
          ? "Sending settings…"
          : request?.kind === "set_admission" && outcome?.state === "done"
            ? "Start policy saved."
            : changeStatus;
  const admissionResult = admissionError
    ? "Check Concurrent tickets."
    : request?.kind === "set_admission"
      ? result
      : undefined;
  const problems = { ...fieldErrors };
  if (!projectError && !Object.keys(problems).length && refused?.problem) {
    switch (refused.problem.code) {
      case "team_not_found":
      case "team_ambiguous":
      case "team_in_use":
        problems.linearTeams = projectText(refused);
        break;
      case "provider_unavailable":
      case "custom_profiles":
        for (const field of submittedAgentFields) problems[field] = projectText(refused);
        break;
    }
  }
  const problemLabels = (Object.keys(problems) as ProjectField[]).map((field) => FIELD_LABELS[field]);
  const projectResult =
    projectError ||
    (editable && problemLabels.length
      ? `Check ${problemLabels.join(", ")}.`
      : request?.kind === "change_project"
        ? result
        : undefined);
  return (
    <>
      <form id="project-options" ref={projectForm} onSubmit={saveProject} />
      <section>
        <div className="section">
          <h2>Work</h2>
        </div>
        <div className="surface rows">
          <div className="row wrap setting">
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
              <form className="row wrap" onSubmit={saveAdmission} noValidate>
                <label className="stack" key={admission.mode}>
                  Automatic start
                  <select name="mode" defaultValue={admission.mode} disabled={!fresh || busy}>
                    <option value="auto">Automatic</option>
                    <option value="manual">Manual</option>
                  </select>
                </label>
                <label className="stack" key={admission.maxOpen}>
                  Concurrent tickets
                  <input
                    name="maxOpen"
                    type="number"
                    defaultValue={admission.maxOpen}
                    disabled={!fresh || busy}
                    aria-invalid={!!admissionError}
                    aria-describedby={admissionError ? "places-error" : undefined}
                  />
                  {admissionError && (
                    <span id="places-error" className="small red" role="alert">
                      {admissionError}
                    </span>
                  )}
                </label>
                <div className="row wrap">
                  <button type="submit" disabled={!fresh || busy || changeInProgress}>
                    Save start policy
                  </button>
                  {admissionResult && <Notice>{admissionResult}</Notice>}
                </div>
              </form>
            )}
          </div>
          <div className="row wrap setting">
            <div className="grow">
              <strong>Tracker teams</strong>
              <p className="small">Choose which teams supply new tickets after the project restarts.</p>
              <p className="small">Current teams are in the project file.</p>
            </div>
            {editable && (
              <SettingInput
                field="linearTeams"
                placeholder="Team names or keys, comma-separated"
                disabled={disableChange}
                problem={problems.linearTeams}
              />
            )}
          </div>
          <div className="row wrap setting">
            <div className="grow">
              <strong>Work type</strong>
              <p className="small">Choose the workflow for new tickets after the project restarts.</p>
              <p className="small">Current work type is in the project file.</p>
            </div>
            {editable && (
              <SettingInput
                field="workType"
                problem={problems.workType}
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
          {(["model", "effort"] as const).map((field) => {
            const label = FIELD_LABELS[field];
            return (
              <div className="row wrap setting" key={field}>
                <div className="grow">
                  <strong>{label}</strong>
                  <p className="small">
                    {field === "model"
                      ? "Choose the lead agent’s model for new tickets after the project restarts."
                      : "Choose the lead agent’s reasoning effort for new tickets after the project restarts."}
                  </p>
                  <p id={`${field}-help`} className="small">
                    {editable && `Type the ${field} ID. The factory doesn’t provide a list of choices. `}
                    {lead
                      ? editable
                        ? `Source: ${agentOrigin}.`
                        : `${lead[field]} · ${agentOrigin}`
                      : "The factory didn’t report the current value."}
                  </p>
                </div>
                {editable && (
                  <SettingInput
                    field={field}
                    problem={problems[field]}
                    aria-describedby={`${field}-help`}
                    value={agentDraft[field] ?? lead?.[field] ?? ""}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setAgentDraft((draft) => ({ ...draft, [field]: value }));
                    }}
                    disabled={disableChange}
                  />
                )}
              </div>
            );
          })}
        </div>
      </section>
      {editable ? (
        <div className="row wrap">
          <p className="small grow">Replacing teams requires the full list.</p>
          <button type="submit" className="primary" form="project-options" disabled={disableChange}>
            Save project settings
          </button>
          {projectResult && <Notice>{projectResult}</Notice>}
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
      {!editable && projectResult && <Notice>{projectResult}</Notice>}
      {!canSet && admissionResult && <Notice>{admissionResult}</Notice>}
      {history
        .filter((entry) => entry !== refused)
        .map((entry) => (
          <Notice key={entry.requestId ?? entry.since}>Change refused. {projectText(entry)}</Notice>
        ))}
    </>
  );
}
