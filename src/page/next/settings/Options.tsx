import { reasonText } from "@acharapakha/factory-client/words";
import {
  type ChangeEvent,
  type ComponentProps,
  type FormEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { ModelSelection, SettingsAction } from "../../../actions.ts";
import type { EnvironmentBuild, ReportedEnvironment } from "../../../environment.ts";
import type { ProjectRow } from "../../../projects.ts";
import type { Board } from "../../../reads.ts";
import { refusedChanges, rememberSettingsSave } from "../../project-settings-history.ts";
import { unready } from "../../project-words.ts";
import type { ProjectsStore, SettingsPress } from "../../projects-store.ts";
import { clock } from "../../view.ts";
import { guardSettingsNavigation } from "../opened.ts";
import { Dialog } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import { Environment, type EnvironmentDraft, environmentValues, STEPS } from "./Environment.tsx";
import { settingsRefusal, settingsRefusalText, undatedChange } from "./facts.ts";
import { Models, selectedModels } from "./Models.tsx";
import { EarlierAttempt } from "./Status.tsx";

function protectSettings(sections: string) {
  const confirmLeave = () => confirm(`Leave without saving? Your edits to ${sections} will be lost.`);
  const clear = guardSettingsNavigation(confirmLeave);
  const href = location.href;
  const state = history.state;
  const unloading = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue = "";
  };
  const returning = (event: PopStateEvent) => {
    if (!event.isTrusted || location.href === href || confirmLeave()) return;
    history.pushState(state, "", href);
    event.stopImmediatePropagation();
  };
  addEventListener("beforeunload", unloading);
  addEventListener("popstate", returning, true);
  return () => {
    clear();
    removeEventListener("beforeunload", unloading);
    removeEventListener("popstate", returning, true);
  };
}

const FIELD_LABELS = { linearTeams: "Tracker teams", workType: "Work type" };
type ProjectField = keyof typeof FIELD_LABELS;
const IDS = ["workType"] as const;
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
    case "provider_unavailable":
      return "At least one requested provider has no usable models on this factory.";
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
  loading: boolean;
  trackerFacts: ReactNode;
  startFacts: ReactNode;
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
  loading,
  trackerFacts,
  startFacts,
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
  const [picked, setPicked] = useState<ModelSelection>();
  const [lastCatalog, setLastCatalog] = useState<ProjectRow["modelChoices"]>();
  const [attemptSection, setSection] = useState<"models" | "environment" | "tracker">();
  const section = attemptSection ?? request?.section;
  const submittedSection = useRef<typeof section>(undefined);
  const [open, setOpen] = useState(false);
  const [startsDraft, setStartsDraft] = useState<{ mode: string; maxOpen: string }>();
  const [draft, setDraft] = useState<Partial<Record<ProjectField, string>>>({});
  const [environmentDraft, setEnvironmentDraft] = useState<EnvironmentDraft>({});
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
  const startsDirty =
    !!startsDraft && (startsDraft.mode !== admission?.mode || startsDraft.maxOpen !== String(admission?.maxOpen));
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
  const values = environmentValues(current, environmentDraft);
  const toolsChanged = values.tools !== (current?.tools ?? "");
  const warnAboutSetup = toolsChanged && !!values.tools.trim() && current !== undefined && !environmentReadFailed;
  const lead = shown?.leadAgent ?? (changing ? row?.setup : undefined);
  const changeStatus = refused
    ? settingsRefusalText(refused)
    : saved
      ? (request.savedLabel ?? "Project settings saved.")
      : matching || (outcome?.state === "accepted" && request?.kind === "change_project")
        ? "The factory is checking the project settings."
        : undefined;

  const catalog = row?.modelChoices;
  const waiting = !!row?.modelPoolWaiting;
  useLayoutEffect(() => {
    if (catalog) setLastCatalog(catalog);
  }, [catalog]);
  const baseline = selectedModels(catalog ?? lastCatalog, waiting);
  const selection = picked ?? baseline;
  const modelsDirty = picked !== undefined && JSON.stringify(picked) !== JSON.stringify(baseline);
  const trackerDirty = Object.keys(draft).length > 0;
  const environmentDirty = Object.keys(environmentDraft).length > 0;
  const count = admission?.activeItemIds.length;
  const held = count !== 0;
  const dirtySections = [
    modelsDirty && "Models and effort",
    startsDirty && "Ticket starts",
    environmentDirty && "Environment",
    trackerDirty && "Tracker and work",
  ]
    .filter(Boolean)
    .join(", ");
  useLayoutEffect(() => (dirtySections ? protectSettings(dirtySections) : undefined), [dirtySections]);

  const savedCommand = saved ? request?.commandId : undefined;
  const savedAdmission = request?.kind === "set_admission" && outcome?.state === "done" ? request.commandId : undefined;
  useLayoutEffect(() => {
    if (savedCommand) {
      if (submittedSection.current === "models") setPicked(undefined);
      if (submittedSection.current === "environment") setEnvironmentDraft({});
      if (submittedSection.current === "tracker") setDraft({});
      submittedSection.current = undefined;
    }
    if (savedAdmission) setStartsDraft(undefined);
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
    if (action.kind === "change_project") {
      submittedSection.current =
        action.modelSelection !== undefined ? "models" : action.environment ? "environment" : "tracker";
    }
    void projects.saveSettings(action, previous, savedLabel, onSaved);
    return true;
  }

  function saveAdmission(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSet || admissionDisabled || !startsDirty) return;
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

  function changeStarts(event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) {
    const form = event.currentTarget.form;
    if (!form) return;
    const values = new FormData(form);
    const mode = String(values.get("mode") ?? "");
    const maxOpen = String(values.get("maxOpen") ?? "");
    setStartsDraft(mode === admission?.mode && maxOpen === String(admission?.maxOpen) ? undefined : { mode, maxOpen });
  }

  function saveModels(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disableChange || !editable || !revision || !modelsDirty || !catalog) return;
    setSection("models");
    if (
      selection.some(
        ({ provider, model, effort }) =>
          !catalog.models.some(
            (choice) =>
              choice.provider === provider &&
              choice.id === model &&
              !choice.unavailable &&
              choice.efforts.includes(effort),
          ),
      )
    ) {
      setProjectError("Remove or replace models or effort levels the factory can no longer use.");
      return;
    }
    save(
      { kind: "change_project", projectId, revision, modelSelection: selection.length ? selection : null },
      "Model selection saved.",
    );
  }

  function saveProject(event: FormEvent<HTMLFormElement>, target: "tracker" | "environment") {
    event.preventDefault();
    if (disableChange || held || !editable || !revision) return;
    setSection(target);
    const teams = target === "tracker" ? draft.linearTeams?.trim() : undefined;
    const linearTeams = teams ? teams.split(",").map((team) => team.trim()) : undefined;
    const workType = target === "tracker" ? draft.workType?.trim() : undefined;
    const ids = { workType };
    const errors: Partial<Record<ProjectField, string>> = {};
    for (const field of IDS) {
      if (ids[field] && !SETTING_ID.test(ids[field])) {
        errors[field] =
          "Use 1 to 128 characters. Start with a letter or digit and use only letters, digits, or . _ : ~ -";
      }
    }
    if (
      linearTeams &&
      (linearTeams.length > 20 || linearTeams.some((team) => !team) || new Set(linearTeams).size !== linearTeams.length)
    ) {
      errors.linearTeams = "Enter up to 20 distinct team names or keys, separated by commas.";
    }
    let replacement: string | undefined;
    if (target === "environment" && environmentDirty) {
      if (current === undefined || environmentReadFailed) {
        setProjectError("The current environment could not be read. Wait for a fresh project answer before saving.");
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
        return;
      }
    }
    if (Object.keys(errors).length || (!teams && !workType && !replacement)) {
      setFieldErrors(errors);
      const first = Object.keys(errors)[0];
      setProjectError(first ? "" : "Empty fields keep their current settings. Enter a new value to save.");
      const field = first && event.currentTarget.elements.namedItem(first);
      if (field instanceof HTMLElement) field.focus();
      return;
    }
    save(
      {
        kind: "change_project",
        projectId,
        revision,
        ...(linearTeams && { linearTeams }),
        ...(workType && { workType }),
        ...(replacement && { environment: replacement }),
      },
      replacement ? "Environment settings saved." : undefined,
    );
  }

  function approveSetup() {
    const proposal = current?.proposedInstructions;
    if (!proposal || !revision || !editable || disableChange || held || environmentDirty || environmentReadFailed)
      return;
    const environment = JSON.stringify({ approveSetup: proposal });
    if (new TextEncoder().encode(JSON.stringify(environment)).length > 112 * 1024) {
      setProjectError("The proposed setup is too large to approve from the board. Approve it in the factory terminal.");
      return;
    }
    setSection("environment");
    save({ kind: "change_project", projectId, revision, environment }, "Setup approved.");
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
            : saved && waiting && section === "models"
              ? "Saved · The factory restarts the project when tickets finish."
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
    }
  }

  function draftInput(field: ProjectField, initial = "") {
    return {
      value: draft[field] ?? initial,
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        const { value } = event.currentTarget;
        setDraft((draft) => ({ ...draft, [field]: value }));
      },
    };
  }

  const refusedField = refused && problems.linearTeams ? "linearTeams" : undefined;
  useLayoutEffect(() => {
    if (refusedField && !disableChange) document.getElementById(refusedField)?.focus();
  }, [refusedField, disableChange]);
  const modelProblem =
    refused?.problem &&
    (refused.problem.missingRoles || ["provider_unavailable", "custom_profiles"].includes(refused.problem.code));
  const modelError =
    (section === "models" && projectError) ||
    ((section === "models" && outcome?.state === "refused" && projectRequest) || modelProblem
      ? [
          result,
          refused?.problem?.missingRoles?.length && `Choose a model for ${refused.problem.missingRoles.join(", ")}.`,
        ]
          .filter(Boolean)
          .join(" ")
      : undefined);
  const modelStatus = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (modelError) modelStatus.current?.focus();
  }, [modelError]);

  function footer(title: string, timing: string, message: ReactNode, disabled: boolean, discard?: () => void) {
    return (
      <footer className="settingsFooter">
        <p className="small">{timing}</p>
        <div className="settingsSave">
          <div className="settingsMessage" role="status">
            {message}
          </div>
          {discard && (
            <button type="button" disabled={!!busy} onClick={discard}>
              Discard
            </button>
          )}
          <button type="submit" className="primary" aria-label={title} aria-disabled={disabled}>
            Save
          </button>
        </div>
      </footer>
    );
  }

  const heldMessage =
    held &&
    (count ? (
      <span>
        Finish open tickets before saving.{" "}
        <button type="button" onClick={() => setOpen(true)}>
          View {count} open {count === 1 ? "ticket" : "tickets"}
        </button>
      </span>
    ) : (
      <span>Open ticket count unknown.</span>
    ));
  const status = (target: typeof section, dirty: boolean) => (
    <>
      {target !== "models" && heldMessage}
      {section === target &&
        (target !== "models" || !modelError) &&
        (projectError ||
          (projectRequest &&
            result &&
            (outcome?.state === "refused" || refused ? (
              <span>
                <strong>Couldn’t save. </strong>
                {result}
              </span>
            ) : (
              <span>{result}</span>
            ))) ||
          undefined)}
      {dirty && <span>Unsaved changes</span>}
    </>
  );
  const cannotChange = !editable || disableChange;
  if (loading)
    return (
      <div className="settingsLoading stack" role="status" aria-label="Loading project settings">
        {[
          ["models", "Models and effort"],
          ["ticket-starts", "Ticket starts"],
          ["project-options", "Environment"],
          ["tracker-work", "Tracker and work"],
        ].map(([id, title]) => (
          <section className="surface settingsCard" id={id} key={id} aria-hidden="true">
            <h2>{title}</h2>
            <div className="setting settingGrid">
              <Skeleton />
              <Skeleton shape="control" />
            </div>
            <div className="setting settingGrid">
              <Skeleton />
              <Skeleton shape="control" />
            </div>
            <footer className="settingsFooter">
              <p className="small">
                <Skeleton />
              </p>
              <div className="settingsSave">
                <div className="settingsMessage" />
                <Skeleton shape="control" />
              </div>
            </footer>
          </section>
        ))}
      </div>
    );
  return (
    <>
      <form className="surface settingsCard" id="models" onSubmit={saveModels}>
        <h2>Models and effort</h2>
        <div className="settingStatus small" id="model-list-status" role="status" tabIndex={-1} ref={modelStatus}>
          {modelError ||
            (!catalog
              ? "Models couldn’t be read. The current model settings are kept."
              : catalog.checkedAt
                ? `Checked at ${clock(catalog.checkedAt)}`
                : "Model check time unknown.")}
        </div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: keep the scroll region keyboard-accessible when its controls are disabled */}
        <section className="settingsModelContent" aria-label="Model choices" tabIndex={0}>
          <Models
            catalog={catalog}
            selection={selection}
            current={waiting ? selectedModels(catalog, false) : undefined}
            legacy={lead}
            disabled={cannotChange || !catalog}
            problem={modelError}
            change={(next) => {
              if (section === "models") setProjectError("");
              setPicked(next);
            }}
          />
        </section>
        {footer(
          "Save models and effort",
          count
            ? "On save, the factory restarts the project when open tickets finish."
            : "On save, the factory restarts the project for the next ticket.",
          status("models", modelsDirty),
          cannotChange || !catalog || !modelsDirty,
          modelsDirty ? () => setPicked(undefined) : undefined,
        )}
      </form>
      <form className="surface settingsCard" id="ticket-starts" onSubmit={saveAdmission} noValidate>
        <h2>Ticket starts</h2>
        <label className="setting settingGrid">
          <strong>Automatic start</strong>
          <span className="settingsField">
            <select
              name="mode"
              aria-label="Automatic start"
              value={startsDraft?.mode ?? admission?.mode ?? ""}
              onChange={changeStarts}
              disabled={!canSet || admissionDisabled}
            >
              {!admission && <option value="">Unknown</option>}
              <option value="auto">Automatic</option>
              <option value="manual">Manual</option>
            </select>
            <span className="small">Ready tickets start when a place opens in Automatic mode.</span>
          </span>
        </label>
        <label className="setting settingGrid">
          <strong>Concurrent tickets</strong>
          <span className="settingsField">
            <input
              name="maxOpen"
              aria-label="Concurrent tickets"
              type="number"
              value={startsDraft?.maxOpen ?? admission?.maxOpen ?? ""}
              onChange={changeStarts}
              disabled={!canSet || admissionDisabled}
              aria-invalid={!!admissionError}
              aria-describedby={admissionError ? "places-error" : undefined}
            />
            <span className="small">Includes tickets waiting for review.</span>
            {admissionError && (
              <span id="places-error" className="small red" role="alert">
                {admissionError}
              </span>
            )}
          </span>
        </label>
        {startFacts}
        {footer(
          "Save start policy",
          "Applies the next time a ticket starts. The factory applies it on save.",
          admissionResult || (startsDirty && "Unsaved changes"),
          !canSet || admissionDisabled || !startsDirty,
          startsDirty
            ? () => {
                setStartsDraft(undefined);
                setAdmissionError("");
              }
            : undefined,
        )}
      </form>
      <form
        className="surface settingsCard"
        id="project-options"
        onSubmit={(event) => saveProject(event, "environment")}
      >
        <h2>Environment</h2>
        <Environment
          current={current}
          build={environmentBuild}
          values={values}
          disabled={cannotChange || environmentReadFailed}
          canChange={!!canChange}
          readFailed={environmentReadFailed}
          invalidSource={environmentError}
          approveSetup={approveSetup}
          approvalBlocked={held || environmentDirty}
          change={(field, value) => {
            if (field === "source" || field === values.source) setEnvironmentError(false);
            setEnvironmentDraft((draft) => ({ ...draft, [field]: value }));
          }}
        />
        {footer(
          "Save environment",
          "For the next ticket. The factory restarts the project automatically.",
          <>
            {status("environment", environmentDirty)}
            {warnAboutSetup && <span>New tickets wait for your approval.</span>}
          </>,
          cannotChange || held || current === undefined || environmentReadFailed || !environmentDirty,
          environmentDirty
            ? () => {
                setEnvironmentDraft({});
                setEnvironmentError(false);
              }
            : undefined,
        )}
      </form>
      <form className="surface settingsCard" id="tracker-work" onSubmit={(event) => saveProject(event, "tracker")}>
        <h2>Tracker and work</h2>
        {(["linearTeams", "workType"] as const).map((field) => {
          const value =
            field === "linearTeams"
              ? (row?.settings?.teams?.current.map(({ id, name }) => name ?? id).join(", ") ??
                row?.settings?.allowedTeamIds.current.value.join(", "))
              : row?.settings?.workType.current.value;
          return (
            <div className="setting settingGrid" key={field}>
              <label htmlFor={field}>
                <strong>{FIELD_LABELS[field]}</strong>
              </label>
              <div className="settingsField">
                <SettingInput
                  field={field}
                  id={field}
                  {...draftInput(field, value)}
                  problem={problems[field]}
                  aria-describedby={`${field}-help`}
                  disabled={cannotChange}
                />
                <p className="small" id={`${field}-help`}>
                  {field === "linearTeams"
                    ? "Enter the full list of teams that supply tickets, separated by commas."
                    : "Choose the workflow for new tickets using its work type ID."}{" "}
                  {!value && "Current value unknown."}
                </p>
              </div>
            </div>
          );
        })}
        {trackerFacts}
        {footer(
          "Save project settings",
          "For new tickets. The factory restarts the project automatically.",
          status("tracker", trackerDirty),
          cannotChange || held || !trackerDirty,
          trackerDirty
            ? () => {
                setDraft({});
                setFieldErrors({});
              }
            : undefined,
        )}
      </form>
      {open && (
        <Dialog title="Open tickets" close={() => setOpen(false)}>
          <ul>
            {admission?.activeItemIds.map((id) => {
              const item = board?.items.find(({ status }) => status.itemId === id);
              return (
                <li key={id}>
                  <a href={`#ticket/${encodeURIComponent(id)}/0`} target="_blank" rel="noopener">
                    {item?.ticket.title || item?.ticket.key || id}
                  </a>
                  {item && <span> · {item.status.status.replaceAll("_", " ")}</span>}
                </li>
              );
            })}
          </ul>
          <p>Finish these tickets before saving. Open a ticket in a new tab to keep editing here.</p>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              document.getElementById("ticket-starts")?.scrollIntoView();
            }}
          >
            Ticket starts
          </button>
        </Dialog>
      )}
      {attempt?.earlier && <EarlierAttempt row={attempt.row} />}
      {!section && (refused || latest === "undated") && (
        <SaveStatus tone="error" text={refused ? settingsRefusalText(refused) : undatedChange} />
      )}
    </>
  );
}
