import { reasonText } from "@acharapakha/factory-client/words";
import {
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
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
import { Environment, type EnvironmentDraft, environmentValues, STEPS } from "./Environment.tsx";
import { policy, settingsRefusal, settingsRefusalText, undatedChange, workTypeName, workTypes } from "./facts.ts";
import { Choice, FoldTitle, jump, Line, usePhone } from "./Line.tsx";
import { Models, selectedModels } from "./Models.tsx";
import { rememberRows } from "./rows.ts";
import { CardsLoading, TIMING } from "./SettingsLoading.tsx";
import { EarlierAttempt } from "./Status.tsx";

function currentSource(source: string) {
  if (source === "file") return "Current value from the project file.";
  if (source === "change") return "Current value from a saved project change.";
  return "The factory didn’t report where the current value came from.";
}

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

interface TrackerDraft {
  readonly teams?: readonly string[];
  readonly workType?: string;
}
/** Ctrl or Cmd + Enter presses the card's own Save, so a locked Save stays locked. */
function saveByKey(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.repeat) return;
  event.preventDefault();
  event.currentTarget.querySelector<HTMLElement>("button[type=submit]")?.click();
}
const teamId = (index: number) => (index ? `linearTeams-${index}` : "linearTeams");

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
  board: Board | undefined;
  rows: readonly ProjectRow[];
  row: ProjectRow | undefined;
  currentEnvironment: ReportedEnvironment | null | undefined;
  environmentBuild: EnvironmentBuild | undefined;
  environmentReadFailed: boolean;
  environmentPending?: boolean;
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
  board,
  rows,
  row,
  currentEnvironment: current,
  environmentBuild,
  environmentReadFailed,
  environmentPending = false,
  projects,
  request,
  fresh,
  blocked,
  changing,
}: Props) {
  const [admissionError, setAdmissionError] = useState("");
  const [projectError, setProjectError] = useState("");
  const [environmentError, setEnvironmentError] = useState(false);
  const [teamError, setTeamError] = useState<{ index: number; text: string }>();
  const phone = usePhone();
  const [unfolded, setUnfolded] = useState<{ starts?: boolean; tracker?: boolean }>({});
  const [picked, setPicked] = useState<ModelSelection>();
  const [lastCatalog, setLastCatalog] = useState<ProjectRow["modelChoices"]>();
  const [attemptSection, setSection] = useState<"models" | "environment" | "tracker">();
  const section = attemptSection ?? request?.section;
  const submittedSection = useRef<typeof section>(undefined);
  const [open, setOpen] = useState(false);
  const [startsDraft, setStartsDraft] = useState<{ mode: string; maxOpen: string }>();
  const [draft, setDraft] = useState<TrackerDraft>({});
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

  function save(action: SettingsAction, form: HTMLFormElement | null, savedLabel?: string) {
    if (busy || changing) return;
    setAdmissionError("");
    setProjectError("");
    setTeamError(undefined);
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
    // The fields are locked until the answer. Save keeps the keyboard in this card.
    form?.querySelector<HTMLElement>("button[type=submit]")?.focus({ preventScroll: true });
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
    save({ kind: "set_admission", projectId, mode, maxOpen }, event.currentTarget);
  }

  function changeStarts(event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) {
    const form = event.currentTarget.form;
    if (!form) return;
    const values = new FormData(form);
    const mode = String(values.get("mode") ?? "");
    const maxOpen = String(values.get("maxOpen") ?? "");
    // Keep what was typed even when it matches the policy before the next poll.
    setStartsDraft({ mode, maxOpen });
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
      event.currentTarget,
      "Model selection saved.",
    );
  }

  function saveProject(event: FormEvent<HTMLFormElement>, target: "tracker" | "environment") {
    event.preventDefault();
    if (disableChange || held || !editable || !revision || (target === "environment" && environmentPending)) return;
    setSection(target);
    const linearTeams = target === "tracker" ? draft.teams?.map((team) => team.trim()) : undefined;
    const workType = target === "tracker" ? draft.workType : undefined;
    if (linearTeams) {
      const empty = linearTeams.indexOf("");
      const index = empty < 0 ? linearTeams.findIndex((team, at) => linearTeams.indexOf(team) < at) : empty;
      if (index >= 0) {
        setProjectError("");
        setTeamError({
          index,
          text: empty < 0 ? "This team is already in the list." : "Enter a team name or remove this line.",
        });
        document.getElementById(teamId(index))?.focus();
        return;
      }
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
    if (!linearTeams && !workType && !replacement) return;
    save(
      {
        kind: "change_project",
        projectId,
        revision,
        ...(linearTeams && { linearTeams }),
        ...(workType && { workType }),
        ...(replacement && { environment: replacement }),
      },
      event.currentTarget,
      replacement ? "Environment settings saved." : undefined,
    );
  }

  function approveSetup(proposal: string) {
    if (
      !revision ||
      !editable ||
      disableChange ||
      held ||
      environmentDirty ||
      environmentReadFailed ||
      environmentPending
    )
      return;
    const environment = JSON.stringify({ approveSetup: proposal });
    if (new TextEncoder().encode(JSON.stringify(environment)).length > 112 * 1024) {
      setProjectError("The proposed setup is too large to approve from the board. Approve it in the factory terminal.");
      return;
    }
    setSection("environment");
    const form = document.querySelector<HTMLFormElement>("#project-options");
    save({ kind: "change_project", projectId, revision, environment }, form, "Setup approved.");
    // The question gives the keyboard back to its button, which is locked or gone by then.
    requestAnimationFrame(() =>
      form?.querySelector<HTMLElement>("button[type=submit]")?.focus({ preventScroll: true }),
    );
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
    ? "Check Open ticket limit."
    : request?.kind === "set_admission"
      ? result
      : undefined;
  const settings = row?.settings;
  const reportedTeams = settings?.teams?.current.map(({ id, name }) => name ?? id);
  const currentTeams = reportedTeams ?? settings?.allowedTeamIds.current.value ?? [""];
  const teams = draft.teams ?? currentTeams;
  // The factory has no list of the tracker's teams. These are the ones that it named for this project.
  const knownTeams = [
    ...new Set([
      ...(reportedTeams ?? []),
      ...(row?.settings?.teams?.next ?? []).map(({ id, name }) => name ?? id),
      ...(row?.linearTeam ? [row.linearTeam] : []),
    ]),
  ].filter((team) => !teams.includes(team));
  /** Values of the project file that differ from those in use. */
  const inFile = [
    (settings?.teams?.next?.map(({ id, name }) => name ?? id) ?? settings?.allowedTeamIds.next)?.join(", "),
    settings?.workType.next && workTypeName(settings.workType.next),
  ]
    .filter(Boolean)
    .join(" · ");
  function setTeams(next: readonly string[]) {
    const { teams: _, ...rest } = draft;
    setTeamError(undefined);
    setDraft(JSON.stringify(next) === JSON.stringify(currentTeams) ? rest : { ...rest, teams: next });
  }
  const currentWork = row?.settings?.workType.current.value ?? "";
  const work = draft.workType ?? currentWork;
  function setWork(next: string) {
    const { workType: _, ...rest } = draft;
    setDraft(next === currentWork ? rest : { ...rest, workType: next });
  }
  const refusedTeam =
    !projectError &&
    !teamError &&
    refused?.problem &&
    ["team_not_found", "team_ambiguous", "team_in_use"].includes(refused.problem.code);
  const named = teams.findIndex((team) => team.trim() === refused?.problem?.subject);
  const added = teams.findIndex((team) => !currentTeams.includes(team));
  const teamProblem =
    teamError ?? (refusedTeam && { index: Math.max(0, named < 0 ? added : named), text: settingsRefusalText(refused) });

  // A card with an answer of its own never hides it in its fold.
  const answered = {
    starts: !!admissionResult,
    tracker: !!refusedTeam || (section === "tracker" && !!projectRequest),
  };
  for (const card of ["starts", "tracker"] as const)
    if (answered[card] && unfolded[card] === undefined) setUnfolded({ ...unfolded, [card]: true });
  // An answer can arrive after its card was folded. A refusal opens the card again.
  const refusedNow = outcome?.state === "refused" || !!refused;
  // An earlier refusal of the other card stays where it is.
  const startsRequest = request?.kind === "set_admission";
  const refusedCard = startsRequest
    ? outcome?.state === "refused"
      ? "starts"
      : undefined
    : refusedTeam || (section === "tracker" && projectRequest && refusedNow)
      ? "tracker"
      : undefined;
  // A refused field takes the keyboard itself. Any other refusal is read in the card's footer.
  const readFooter = refusedCard === "starts" || !refusedTeam;
  useLayoutEffect(() => {
    if (!refusedCard) return;
    const card = document.getElementById(refusedCard === "starts" ? "ticket-starts" : "tracker-work");
    const folded = card?.querySelector('.settingsFold > [aria-expanded="false"]');
    setUnfolded((cards) => ({ ...cards, [refusedCard]: true }));
    if (folded && readFooter)
      requestAnimationFrame(() => card?.querySelector<HTMLElement>(".settingsMessage")?.focus());
  }, [refusedCard, readFooter]);
  const refusedField = refusedTeam ? teamId(teamProblem ? teamProblem.index : 0) : undefined;
  const startsOpen = !phone || !!unfolded.starts;
  const trackerOpen = !phone || !!unfolded.tracker;
  useLayoutEffect(() => {
    if (refusedField && !startsRequest && trackerOpen && !disableChange) document.getElementById(refusedField)?.focus();
  }, [refusedField, startsRequest, trackerOpen, disableChange]);
  // A card that was saved here shows its own refusal. After a reload, the reason tells which card it was.
  const modelProblem =
    (!section || section === "models") &&
    refused?.problem &&
    (refused.problem.missingRoles || ["provider_unavailable", "custom_profiles"].includes(refused.problem.code));
  const ownModelError = section === "models" ? projectError : "";
  const modelRefused =
    !ownModelError && ((section === "models" && outcome?.state === "refused" && projectRequest) || !!modelProblem);
  const modelError =
    ownModelError ||
    (modelRefused &&
      [
        startsRequest ? changeStatus : result,
        refused?.problem?.missingRoles?.length && `Choose a model for ${refused.problem.missingRoles.join(", ")}.`,
      ]
        .filter(Boolean)
        .join(" "));
  const modelStatus = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (modelError) modelStatus.current?.focus();
  }, [modelError]);

  const heldReason = held ? (count ? "Finish open tickets before saving." : "Open ticket count unknown.") : undefined;
  function footer(title: string, message: ReactNode, disabled: boolean, discard?: () => void, tickets?: boolean) {
    return (
      <footer className="settingsFooter">
        <div className="settingsSave">
          <div className="settingsMessage small" role="status" tabIndex={-1}>
            {message}
          </div>
          {tickets && !!count && (
            <button type="button" className="plain settingsTickets" onClick={() => setOpen(true)}>
              View {count} open {count === 1 ? "ticket" : "tickets"}
            </button>
          )}
          {discard && (
            <button type="button" className="plain" disabled={!!busy} onClick={discard}>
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
  const failed = (text: ReactNode) => (
    <span className="red">
      <strong>Couldn’t save. </strong>
      {text}
    </span>
  );
  const unsaved = (text = "Unsaved changes") => <span className="orange">{text}</span>;
  const answer = (text: ReactNode, good: boolean) => <span className={good ? "green" : undefined}>{text}</span>;
  /** One line at a time: what went wrong, what was saved, what waits, or when a change applies. */
  function status(target: NonNullable<typeof section>, dirty: boolean, timing: string) {
    if (section === target) {
      if (projectError) return <span className="red">{projectError}</span>;
      if (projectRequest && result) {
        if (outcome?.state === "refused" || refused) return failed(refusedTeam ? "Check the teams." : result);
        if (!saved || !dirty) return answer(result, !!saved);
      }
    }
    if (heldReason && target !== "models")
      return dirty ? unsaved(count ? "Unsaved · Finish open tickets to save." : `Unsaved · ${heldReason}`) : heldReason;
    if (!dirty) return timing;
    return unsaved(target === "environment" && warnAboutSetup ? "Unsaved · Approval needed" : undefined);
  }
  const cannotChange = !editable || disableChange;
  const rowsKnown = !loading && !!row;
  const modelRows = baseline.length;
  const teamRows = currentTeams.length;
  const openRow = count ? 1 : 0;
  const addRow = catalog ? 1 : 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the list and waiting models change what is measured
  useEffect(() => {
    if (!rowsKnown) return;
    const last = document.getElementById("models-first")?.previousElementSibling;
    const top = last?.parentElement?.firstElementChild?.getBoundingClientRect().top;
    const above = last && top !== undefined ? last.getBoundingClientRect().bottom - top : 0;
    rememberRows({ models: modelRows, teams: teamRows, open: openRow, above, add: addRow });
  }, [rowsKnown, catalog, modelRows, teamRows, openRow, addRow, waiting]);
  if (loading) return <CardsLoading />;
  return (
    <>
      <form className="surface settingsCard" id="models" onKeyDown={saveByKey} onSubmit={saveModels}>
        <h2 tabIndex={-1}>
          Models and effort
          {catalog?.checkedAt && <span className="small">Checked at {clock(catalog.checkedAt)}</span>}
        </h2>
        <div className="settingsFields">
          <Models
            catalog={catalog}
            selection={selection}
            current={waiting ? selectedModels(catalog, false) : undefined}
            legacy={lead}
            disabled={cannotChange || !catalog}
            change={(next) => {
              if (section === "models") setProjectError("");
              setPicked(next);
            }}
          />
        </div>
        {footer(
          "Save models and effort",
          modelError ? (
            <div className="red" tabIndex={-1} ref={modelStatus}>
              {modelRefused && <strong>Couldn’t save. </strong>}
              <span>{modelError}</span>
            </div>
          ) : (
            status("models", modelsDirty, count ? TIMING.modelsHeld : TIMING.models)
          ),
          cannotChange || !catalog || !modelsDirty,
          modelsDirty
            ? () => {
                if (section === "models") setProjectError("");
                setPicked(undefined);
              }
            : undefined,
        )}
      </form>
      <form
        className="surface settingsCard"
        id="ticket-starts"
        onKeyDown={saveByKey}
        onSubmit={saveAdmission}
        noValidate
      >
        {phone ? (
          <FoldTitle
            title="Ticket starts"
            summary={
              startsDirty
                ? "Unsaved changes"
                : admission
                  ? `${policy(admission)} · Limit ${admission.maxOpen}`
                  : "Unknown"
            }
            open={startsOpen}
            controls="ticket-starts-fields"
            toggle={() => setUnfolded({ ...unfolded, starts: !startsOpen })}
          />
        ) : (
          <h2 tabIndex={-1}>Ticket starts</h2>
        )}
        <div id="ticket-starts-fields" hidden={!startsOpen}>
          <div className="settingsFields">
            <Line label="Start mode" htmlFor="start-mode">
              <Choice
                id="start-mode"
                name="mode"
                aria-describedby="start-mode-help"
                value={startsDraft?.mode ?? admission?.mode ?? ""}
                onChange={changeStarts}
                disabled={!canSet || admissionDisabled}
              >
                {!admission && <option value="">Unknown</option>}
                <option value="auto">Automatic</option>
                <option value="manual">Manual</option>
              </Choice>
              <p className="small" id="start-mode-help">
                {(startsDraft?.mode ?? admission?.mode) === "manual"
                  ? "You start each ready ticket on the board."
                  : "Ready tickets start when a place opens."}
              </p>
            </Line>
            <Line label="Open ticket limit" htmlFor="open-limit">
              <input
                id="open-limit"
                name="maxOpen"
                type="number"
                value={startsDraft?.maxOpen ?? admission?.maxOpen ?? ""}
                onChange={changeStarts}
                disabled={!canSet || admissionDisabled}
                aria-invalid={!!admissionError}
                aria-describedby={admissionError ? "places-error" : "open-limit-help"}
              />
              {admissionError && (
                <span id="places-error" className="small red" role="alert">
                  {admissionError}
                </span>
              )}
              <p className="small" id="open-limit-help">
                {current?.run === "machine"
                  ? "Only one ticket can run directly on this Mac."
                  : "Includes tickets waiting for review."}
              </p>
            </Line>
          </div>
          {footer(
            "Save start policy",
            admissionError || (request?.kind === "set_admission" && outcome?.state === "refused") ? (
              <span className="red">{admissionResult}</span>
            ) : startsDirty && (outcome?.state === "done" || !admissionResult) ? (
              unsaved()
            ) : admissionResult ? (
              answer(admissionResult, outcome?.state === "done")
            ) : (
              TIMING.starts
            ),
            !canSet || admissionDisabled || !startsDirty,
            startsDirty
              ? () => {
                  setStartsDraft(undefined);
                  setAdmissionError("");
                }
              : undefined,
          )}
        </div>
      </form>
      <form
        className="surface settingsCard"
        id="project-options"
        onKeyDown={saveByKey}
        onSubmit={(event) => saveProject(event, "environment")}
      >
        <h2 tabIndex={-1}>Environment</h2>
        <div className="settingsFields">
          <Environment
            name={row?.name ?? "this project"}
            current={current}
            build={environmentBuild}
            values={values}
            disabled={cannotChange || environmentReadFailed}
            canChange={!!canChange}
            readFailed={environmentReadFailed}
            invalidSource={environmentError}
            approveSetup={approveSetup}
            approvalBlocked={
              environmentDirty
                ? "Discard your edits to approve the saved request."
                : count
                  ? "Finish open tickets before approving."
                  : held
                    ? "Open ticket count unknown."
                    : environmentPending
                      ? "Environment controls wait for a fresh answer from the factory."
                      : undefined
            }
            change={(field, value) => {
              if (field === "source" || field === values.source) setEnvironmentError(false);
              setEnvironmentDraft((draft) => ({ ...draft, [field]: value }));
            }}
          />
        </div>
        {footer(
          "Save environment",
          status("environment", environmentDirty, TIMING.project),
          cannotChange ||
            held ||
            current === undefined ||
            environmentReadFailed ||
            environmentPending ||
            !environmentDirty,
          environmentDirty
            ? () => {
                setEnvironmentDraft({});
                setEnvironmentError(false);
              }
            : undefined,
          true,
        )}
      </form>
      <form
        className="surface settingsCard"
        id="tracker-work"
        onKeyDown={saveByKey}
        onSubmit={(event) => saveProject(event, "tracker")}
      >
        {phone ? (
          <FoldTitle
            title="Tracker and work"
            summary={
              trackerDirty
                ? "Unsaved changes"
                : row?.settings
                  ? `${currentTeams.join(", ")} · ${workTypeName(currentWork)}`
                  : "Unknown"
            }
            open={trackerOpen}
            controls="tracker-work-fields"
            toggle={() => setUnfolded({ ...unfolded, tracker: !trackerOpen })}
          />
        ) : (
          <h2 tabIndex={-1}>Tracker and work</h2>
        )}
        <div id="tracker-work-fields" hidden={!trackerOpen}>
          <div className="settingsFields">
            {trackerFacts}
            {inFile && (
              <Line label="In the project file">
                <div className="settingValue">{inFile}</div>
                <p className="small">Not in use yet. Stop the project, then start it again to use it.</p>
                <div>
                  <button type="button" onClick={() => jump(`entry-${projectId}`)}>
                    Project controls
                  </button>
                </div>
              </Line>
            )}
            {teams.map((team, index) => {
              const id = teamId(index);
              const problem = teamProblem && teamProblem.index === index ? teamProblem.text : undefined;
              const note = index
                ? undefined
                : settings
                  ? [currentSource(settings.allowedTeamIds.current.source), settings.teams?.notice]
                      .filter(Boolean)
                      .join(" ")
                  : "Current teams unknown. Enter every team that supplies tickets.";
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: an edited name keeps its line
                <Line key={index} label={index ? `Team ${index + 1}` : "Tracker teams"} htmlFor={id}>
                  <div className="teamFields">
                    <input
                      id={id}
                      value={team}
                      list="known-teams"
                      autoComplete="off"
                      disabled={cannotChange}
                      aria-invalid={!!problem}
                      aria-describedby={problem ? "linearTeams-error" : note && "linearTeams-help"}
                      onChange={(event) => {
                        const { value } = event.currentTarget;
                        setTeams(teams.map((old, position) => (position === index ? value : old)));
                      }}
                    />
                    {teams.length > 1 && (
                      <button
                        type="button"
                        className="plain square"
                        aria-label={`Remove ${team || "empty team"}`}
                        title={`Remove ${team || "empty team"}`}
                        disabled={cannotChange}
                        onClick={() => {
                          flushSync(() => setTeams(teams.filter((_, position) => position !== index)));
                          document.getElementById("add-team")?.focus();
                        }}
                      >
                        <Icon name="close" size={17} />
                      </button>
                    )}
                  </div>
                  {problem && (
                    <span className="small red" id="linearTeams-error" role="alert">
                      {problem}
                    </span>
                  )}
                  {note && (
                    <p className="small" id="linearTeams-help">
                      {note}
                    </p>
                  )}
                </Line>
              );
            })}
            <datalist id="known-teams">
              {knownTeams.map((team) => (
                <option key={team} value={team} />
              ))}
            </datalist>
            <Line>
              <span className="settingAdd">
                <Icon name="plus" />
                <button
                  type="button"
                  id="add-team"
                  disabled={cannotChange || teams.length >= 20}
                  onClick={() => {
                    flushSync(() => setTeams([...teams, ""]));
                    document.getElementById(teamId(teams.length))?.focus();
                  }}
                >
                  Add team
                </button>
              </span>
            </Line>
            <Line label="Work type" htmlFor="workType">
              <Choice
                id="workType"
                value={work}
                disabled={cannotChange}
                aria-describedby="workType-help"
                onChange={(event) => setWork(event.currentTarget.value)}
              >
                {!currentWork && (
                  <option value="" disabled>
                    Unknown
                  </option>
                )}
                {workTypes(currentWork, row?.settings?.workType.next, work).map((type) => (
                  <option key={type} value={type}>
                    {workTypeName(type)}
                  </option>
                ))}
              </Choice>
              <p className="small" id="workType-help">
                {settings
                  ? currentSource(settings.workType.current.source)
                  : "Choose whether a second agent reviews changes."}
              </p>
            </Line>
          </div>
          {footer(
            "Save project settings",
            teamError ? <span className="red">Check the teams.</span> : status("tracker", trackerDirty, TIMING.project),
            cannotChange || held || !trackerDirty,
            trackerDirty
              ? () => {
                  setDraft({});
                  setTeamError(undefined);
                }
              : undefined,
            true,
          )}
        </div>
      </form>
      {open && (
        <Dialog title="Open tickets" close={() => setOpen(false)}>
          <div className="stack">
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
            <p>
              To prevent new starts, set Start mode to Manual and save in Ticket starts. When these tickets finish,
              return to save your edits. They stay in this tab, and a ticket opens in a new one.
            </p>
            <div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  jump("ticket-starts");
                }}
              >
                Ticket starts
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {attempt?.earlier && <EarlierAttempt row={attempt.row} />}
      {!section && (refused || latest === "undated") && (
        <SaveStatus tone="error" text={refused ? settingsRefusalText(refused) : undatedChange} />
      )}
    </>
  );
}
