import { reasonText } from "@acharapakha/factory-client/words";
import {
  type ChangeEvent,
  type ComponentProps,
  type FormEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { SettingsAction } from "../../../actions.ts";
import type { EnvironmentBuild, ReportedEnvironment } from "../../../environment.ts";
import type { ProjectRow } from "../../../projects.ts";
import type { Board } from "../../../reads.ts";
import { refusedChanges, rememberSettingsSave } from "../../project-settings-history.ts";
import { unready } from "../../project-words.ts";
import type { ProjectsStore, SettingsPress } from "../../projects-store.ts";
import { Icon } from "../ui/Icon.tsx";
import { Environment, type EnvironmentDraft, environmentValues, STEPS } from "./Environment.tsx";
import { settingsRefusal, settingsRefusalText, undatedChange } from "./facts.ts";
import { EarlierAttempt } from "./Status.tsx";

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
      return "The factory refused these settings. Check the fields and try again.";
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

function SaveStatus({ text, tone }: { text: string; tone: "saved" | "error" | "pending" }) {
  return (
    <div className={`saveStatus row ${tone === "saved" ? "green" : tone === "error" ? "red" : "muted"}`} role="status">
      {tone === "saved" && <Icon name="check" />}
      <span>
        {tone === "error" && <strong>Couldn’t save. </strong>}
        {text}
      </span>
    </div>
  );
}

interface Props {
  projectId: string;
  board: Board | undefined;
  rows: readonly ProjectRow[];
  row: ProjectRow | undefined;
  currentEnvironment: ReportedEnvironment | null | undefined;
  environmentBuild: EnvironmentBuild | undefined;
  environmentReadFailed: boolean;
  projects: ProjectsStore;
  request: SettingsPress | undefined;
  fresh: boolean;
  blocked: boolean;
  changing: boolean;
}

export function Options({
  projectId,
  board,
  rows,
  row,
  currentEnvironment: current,
  environmentBuild,
  environmentReadFailed,
  projects,
  request,
  fresh,
  blocked,
  changing,
}: Props) {
  const [admissionError, setAdmissionError] = useState("");
  const [projectError, setProjectError] = useState("");
  const [environmentError, setEnvironmentError] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ProjectField, string>>>({});
  const [submittedAgentFields, setSubmittedAgentFields] = useState<readonly ("model" | "effort")[]>([]);
  const [draft, setDraft] = useState<Partial<Record<ProjectField, string>>>({});
  const [environmentDraft, setEnvironmentDraft] = useState<EnvironmentDraft>({});
  const submitted = useRef<{ draft: typeof draft; environment?: EnvironmentDraft }>(undefined);
  const projectForm = useRef<HTMLFormElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const [last, remember] = useState<{
    admission: Board["admission"];
    operations: Board["operations"];
    leadAgent: Board["leadAgent"];
  }>();
  useLayoutEffect(() => {
    if (!board) return;
    const { admission, operations, leadAgent } = board;
    remember({ admission, operations, leadAgent });
  }, [board]);
  const shown = board ?? (request?.previous ? last : undefined);
  const admission = shown?.admission;
  const revision = row?.revision;
  const canSet = !!admission && shown?.operations?.includes("SetAdmission");
  const canChange = shown?.operations?.includes("ChangeProject");
  const matching =
    request?.kind === "change_project" ? rows.find((row) => row.requestId === request.commandId) : undefined;
  const latest =
    changing && request?.kind !== "change_project"
      ? undefined
      : settingsRefusal(rows, projectId, row, request?.kind === "change_project" ? request.commandId : undefined);
  const attempt = latest === "undated" ? undefined : latest;
  const refused = attempt?.earlier ? undefined : attempt?.row;
  const saved =
    request?.kind === "change_project" &&
    (request.outcome?.state === "done" || (matching && matching.projectId === projectId && !matching.changeOf));
  const outcome = request?.outcome;
  const pending = request && (!outcome || (outcome.state === "accepted" && !saved && matching?.state !== "refused"));
  const unknown =
    (outcome?.state === "unknown" && !matching) || (outcome?.state === "accepted" && request?.kind === "set_admission");
  const busy = pending || unknown;
  const editable = canChange && row?.state === "ready" && !!revision;
  const showFields = editable || changing;
  const values = environmentValues(current, showFields ? environmentDraft : {});
  const toolsChanged = values.tools !== (current?.tools ?? "");
  const warnAboutSetup = toolsChanged && !!values.tools.trim() && current !== undefined && !environmentReadFailed;
  const lead = shown?.leadAgent ?? (changing ? row?.setup : undefined);
  const agentOrigin = shown?.leadAgent?.origin?.replaceAll("_", " ") ?? "recorded project setup";
  const changeStatus = refused
    ? settingsRefusalText(refused)
    : saved
      ? (request.savedLabel ?? "Project settings saved.")
      : matching || (outcome?.state === "accepted" && request?.kind === "change_project")
        ? "The factory is checking the project settings."
        : undefined;

  const savedCommand = saved ? request?.commandId : undefined;
  const savedAdmission = request?.kind === "set_admission" && outcome?.state === "done" ? request.commandId : undefined;
  useLayoutEffect(() => {
    if (savedCommand && submitted.current) {
      submitted.current = undefined;
      setDraft({});
      setEnvironmentDraft({});
    } else if (savedAdmission && submitted.current) {
      const previous = submitted.current;
      submitted.current = undefined;
      setDraft((current) =>
        Object.fromEntries(
          (Object.keys(current) as ProjectField[])
            .filter((field) => current[field] !== previous.draft[field])
            .map((field) => [field, current[field]]),
        ),
      );
      setEnvironmentDraft((current) =>
        Object.fromEntries(
          Object.entries(current).filter(
            ([field, value]) => value !== previous.environment?.[field as keyof EnvironmentDraft],
          ),
        ),
      );
    }
  }, [savedCommand, savedAdmission]);

  function save(action: SettingsAction, savedLabel?: string) {
    if (busy || changing) return;
    setAdmissionError("");
    setProjectError("");
    setFieldErrors({});
    setEnvironmentError(false);
    let previous: ProjectRow | undefined;
    if (action.kind === "change_project") {
      const snapshot = projects.getSnapshot();
      const why = unready(snapshot, Date.now());
      if (why) return setProjectError(refusal(`list_${why}`));
      const { list } = snapshot;
      previous = list?.state === "listed" ? list.rows.find((row) => row.projectId === action.projectId) : undefined;
      if (previous?.state !== "ready" || previous.revision !== action.revision)
        return setProjectError(refusal("stale_revision"));
    }
    const earlier = refusedChanges(rows, projectId).flatMap(({ requestId }) => requestId ?? []);
    const onSaved = earlier.length ? () => rememberSettingsSave(projectId, earlier) : undefined;
    void projects.saveSettings(action, previous, savedLabel, onSaved);
    return true;
  }

  function saveAdmission(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSet || admissionDisabled) return;
    const fields = new FormData(event.currentTarget);
    const mode = fields.get("mode") === "auto" ? "auto" : "manual";
    const maxOpen = Number(fields.get("maxOpen"));
    if (!Number.isInteger(maxOpen) || maxOpen < 1 || maxOpen > 2_147_483_647) {
      setAdmissionError("Enter a whole number from 1 to 2,147,483,647.");
      event.currentTarget.querySelector<HTMLElement>("[name=maxOpen]")?.focus();
      return;
    }
    event.currentTarget.querySelector<HTMLElement>("button[type=submit]")?.focus({ preventScroll: true });
    save({ kind: "set_admission", projectId, mode, maxOpen });
  }

  function saveProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disableChange || !editable || !revision) return;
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
    let replacement: string | undefined;
    if (Object.keys(environmentDraft).length) {
      if (current === undefined || environmentReadFailed) {
        setProjectError("The current environment could not be read. Wait for a fresh project answer before saving.");
        saveButton.current?.focus({ preventScroll: true });
        return;
      }
      const { source, tools } = values;
      if (source && !values[source].trim()) {
        const field = event.currentTarget.elements.namedItem(source);
        flushSync(() => {
          setProjectError("");
          setEnvironmentError(true);
        });
        if (field instanceof HTMLElement) {
          field.focus({ preventScroll: true });
          field.scrollIntoView({ block: "center" });
        }
        return;
      }
      // Preserve stored instructions on their original source, including older non-Dockerfile settings.
      const keepInstructions = source === "dockerfile" || source === environmentValues(current, {}).source;
      let instructions = keepInstructions ? values.instructions : "";
      const approvedSetup = toolsChanged ? undefined : current?.approvedSetup;
      if (approvedSetup) {
        if (instructions && !approvedSetup.startsWith("\n")) instructions += "\n";
        instructions += approvedSetup;
      }
      const commands = Object.fromEntries(STEPS.flatMap((step) => (values[step].trim() ? [[step, values[step]]] : [])));
      // An explicit commands map prevents the engine’s tools-only merge when the form replaces the environment.
      const includeCommands = Object.keys(commands).length > 0 || (!source && !instructions.trim() && tools.trim());
      replacement = JSON.stringify({
        run: current?.run ?? "container",
        ...(source && { [source]: values[source] }),
        ...(tools.trim() && { tools }),
        ...(instructions.trim() && { instructions }),
        ...(includeCommands && { commands }),
      });
      if (new TextEncoder().encode(JSON.stringify(replacement)).length > 112 * 1024) {
        setProjectError("The environment is too large to send from the board. Shorten it or edit the project file.");
        saveButton.current?.focus({ preventScroll: true });
        return;
      }
    }
    if (Object.keys(errors).length || (!teams && !model && !effort && !workType && !replacement)) {
      setFieldErrors(errors);
      const first = Object.keys(errors)[0];
      setProjectError(first ? "" : "Empty fields keep their current settings. Enter a new value to save.");
      const field = first && event.currentTarget.elements.namedItem(first);
      if (field instanceof HTMLElement) field.focus();
      else saveButton.current?.focus({ preventScroll: true });
      return;
    }
    saveButton.current?.focus({ preventScroll: true });
    const savedLabel = replacement
      ? `${teams || model || effort || workType ? "Project and environment" : "Environment"} settings saved.`
      : undefined;
    const sending = save(
      {
        kind: "change_project",
        projectId,
        revision,
        ...(teams && { linearTeams }),
        ...(model && { model }),
        ...(effort && { effort }),
        ...(workType && { workType }),
        ...(replacement && { environment: replacement }),
      },
      savedLabel,
    );
    if (sending) {
      submitted.current = { draft, ...(replacement && { environment: environmentDraft }) };
      setSubmittedAgentFields((["model", "effort"] as const).filter((field) => ids[field]));
    }
  }

  function approveSetup() {
    const proposal = current?.proposedInstructions;
    if (!proposal || !revision || !editable || disableChange || environmentReadFailed) return;
    const environment = JSON.stringify({ approveSetup: proposal });
    if (new TextEncoder().encode(JSON.stringify(environment)).length > 112 * 1024) {
      setProjectError("The proposed setup is too large to approve from the board. Approve it in the factory terminal.");
      return;
    }
    if (save({ kind: "change_project", projectId, revision, environment }, "Setup approved.")) {
      submitted.current = undefined;
    }
  }

  const admissionDisabled = !fresh || busy || changing;
  const disableChange = admissionDisabled || blocked;
  const projectRequest = request?.kind === "change_project";
  const result =
    outcome?.state === "refused"
      ? ((projectRequest ? changeStatus : undefined) ?? refusal(outcome.code, outcome.reason))
      : unknown
        ? "The factory has not confirmed the result. Reload and check the factory before sending another change."
        : request && !outcome
          ? request.kind === "set_admission"
            ? "Saving start policy…"
            : "Sending project settings…"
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
        problems.linearTeams = settingsRefusalText(refused);
        break;
      case "provider_unavailable":
      case "custom_profiles":
        for (const field of submittedAgentFields) problems[field] = settingsRefusalText(refused);
        break;
    }
  }
  const firstRefusedField = refused && Object.keys(problems)[0];
  useEffect(() => {
    if (!firstRefusedField || disableChange) return;
    const field = projectForm.current?.elements.namedItem(firstRefusedField);
    if (field instanceof HTMLElement) field.focus();
  }, [disableChange, firstRefusedField]);

  function draftInput(field: ProjectField, initial = "") {
    return {
      value: draft[field] ?? initial,
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        const { value } = event.currentTarget;
        setDraft((draft) => ({ ...draft, [field]: value }));
      },
    };
  }

  const problemLabels = (Object.keys(problems) as ProjectField[]).map((field) => FIELD_LABELS[field]);
  const projectResult =
    projectError ||
    (environmentError
      ? undefined
      : editable && problemLabels.length
        ? `Check ${problemLabels.join(", ")}.`
        : projectRequest
          ? attempt?.earlier && attempt.row.requestId === request.commandId
            ? undefined
            : result
          : refused
            ? changeStatus
            : latest === "undated"
              ? undatedChange
              : undefined);
  const admissionTone =
    admissionError || outcome?.state === "refused" ? "error" : outcome?.state === "done" ? "saved" : "pending";
  const projectTone =
    projectError || problemLabels.length || refused || (projectRequest && outcome?.state === "refused")
      ? "error"
      : saved
        ? "saved"
        : "pending";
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
              {!canSet && !changing && (
                <p className="small">
                  Change the start policy with <code>admission</code> in the factory terminal.
                </p>
              )}
            </div>
            {(canSet || changing) && (
              <form className="row wrap" onSubmit={saveAdmission} noValidate>
                <label className="stack" key={admission?.mode}>
                  Automatic start
                  <select name="mode" defaultValue={admission?.mode ?? ""} disabled={admissionDisabled}>
                    {!admission && <option value="">Unknown</option>}
                    <option value="auto">Automatic</option>
                    <option value="manual">Manual</option>
                  </select>
                </label>
                <label className="stack" key={admission?.maxOpen}>
                  Concurrent tickets
                  <input
                    name="maxOpen"
                    type="number"
                    defaultValue={admission?.maxOpen}
                    disabled={admissionDisabled}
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
                  <button type="submit" aria-disabled={admissionDisabled}>
                    Save start policy
                  </button>
                  {admissionResult && <SaveStatus text={admissionResult} tone={admissionTone} />}
                </div>
              </form>
            )}
          </div>
          <div className="row wrap setting">
            <div className="grow">
              <strong>Tracker teams</strong>
              <p className="small">Choose which teams supply new tickets after the project restarts.</p>
              <p className="small">Use comma-separated names or keys. Current teams are in the project file.</p>
            </div>
            {showFields && (
              <SettingInput
                field="linearTeams"
                {...draftInput("linearTeams")}
                placeholder="Docs, Web"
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
            {showFields && (
              <SettingInput
                field="workType"
                {...draftInput("workType")}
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
                      ? showFields
                        ? `Source: ${agentOrigin}.`
                        : `${lead[field]} · ${agentOrigin}`
                      : "The factory didn’t report the current value."}
                  </p>
                </div>
                {showFields && (
                  <SettingInput
                    field={field}
                    problem={problems[field]}
                    aria-describedby={`${field}-help`}
                    {...draftInput(field, lead?.[field])}
                    disabled={disableChange}
                  />
                )}
              </div>
            );
          })}
        </div>
      </section>
      <Environment
        current={current}
        build={environmentBuild}
        values={values}
        disabled={!editable || disableChange || environmentReadFailed}
        canChange={!!canChange}
        readFailed={environmentReadFailed}
        invalidSource={environmentError}
        approveSetup={approveSetup}
        change={(field, value) => {
          if (field === "source" || field === values.source) setEnvironmentError(false);
          setEnvironmentDraft((draft) => ({ ...draft, [field]: value }));
        }}
      />
      {editable && warnAboutSetup && (
        <p id="setup-save-warning" className="small" role="status">
          Tickets will wait until you approve the new setup.
        </p>
      )}
      {editable ? (
        <div className="row wrap">
          <p className="small grow">
            Empty Work and Agents fields keep their current settings. Replacing teams requires the full list.
          </p>
          <button
            type="submit"
            className="primary"
            form="project-options"
            aria-disabled={disableChange}
            aria-describedby={warnAboutSetup ? "setup-save-warning" : undefined}
            ref={saveButton}
          >
            Save project settings
          </button>
          {projectResult && <SaveStatus text={projectResult} tone={projectTone} />}
        </div>
      ) : (
        <p className="small">
          {changing ? (
            "The factory is applying a project change."
          ) : (
            <>
              Change project settings with <code>project change</code> in the factory terminal.
            </>
          )}
        </p>
      )}
      {!editable && projectResult && <SaveStatus text={projectResult} tone={projectTone} />}
      {attempt?.earlier && <EarlierAttempt row={attempt.row} />}
      {!canSet && !changing && admissionResult && <SaveStatus text={admissionResult} tone={admissionTone} />}
    </>
  );
}
